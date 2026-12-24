import { jsonResponse, readJsonBody } from "../lib/http.js";
import {
  RepoError,
  getActivePeriod,
  getPeriod,
  getUserById,
  insertAuditLog,
  isSubscriptionExpired,
  listUsers,
} from "../db/tenantRepo.js";
import {
  authenticateTenantUser,
  requireActiveSubscription,
  requireTenantAdmin,
  resolveTenant,
  sanitizeUser,
} from "./tenantAuth.js";
import {
  computeCombinedSummary,
  computeSummary,
  validateImportPayload,
} from "../../public/js/shared/scoring.js";
import { ANNUAL_CODES, FOUR_YEAR_CODES } from "../../public/js/shared/templateIndex.js";

const MAX_NOTE_LENGTH = 4000;
const MAX_META_LENGTH = 200;

const UNLOCKED_PERIOD_SQL =
  "EXISTS (SELECT 1 FROM assessment_periods WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0)";

function allowedCodesForMode(pkkmMode) {
  return pkkmMode === "4_tahunan" ? FOUR_YEAR_CODES : ANNUAL_CODES;
}

function validateIndicatorCode(code, pkkmMode) {
  if (typeof code !== "string" || !code.trim()) {
    throw new RepoError("INVALID_INDICATOR_CODE", "Kode indikator wajib diisi.", 400);
  }
  const clean = code.trim();
  const allowed = allowedCodesForMode(pkkmMode);
  if (!allowed.has(clean)) {
    if (pkkmMode === "tahunan" && FOUR_YEAR_CODES.has(clean)) {
      throw new RepoError(
        "INVALID_INDICATOR_CODE",
        `Kode indikator Bagian 5 (${clean}) hanya berlaku pada mode 4 tahunan.`,
        400
      );
    }
    throw new RepoError("INVALID_INDICATOR_CODE", `Kode indikator tidak dikenal: ${clean}.`, 400);
  }
  return clean;
}

function normalizeOptionalTarget(rawTarget) {
  if (rawTarget === undefined || rawTarget === null) return "";
  return typeof rawTarget === "string" ? rawTarget.trim() : String(rawTarget);
}

function normalizeOptionalPeriodId(rawPeriodId) {
  if (rawPeriodId === undefined || rawPeriodId === null) return "";
  return typeof rawPeriodId === "string" ? rawPeriodId.trim() : String(rawPeriodId);
}

function normalizeMetaField(value, fieldLabel) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new RepoError("INVALID_INPUT", `${fieldLabel} harus berupa teks.`, 400);
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_META_LENGTH) {
    throw new RepoError(
      "INVALID_INPUT",
      `${fieldLabel} maksimal ${MAX_META_LENGTH} karakter.`,
      400
    );
  }
  return trimmed;
}

async function resolvePeriodOrThrow(db, tenantId, periodId) {
  const period = periodId
    ? await getPeriod(db, tenantId, periodId)
    : await getActivePeriod(db, tenantId);
  if (!period) {
    throw new RepoError("PERIOD_NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  return period;
}

async function resolveWritableContext(request, env, slug, rawPeriodId, rawTarget) {
  const tenant = await resolveTenant(request, env, slug);
  const user = await authenticateTenantUser(request, env, tenant);

  const target = normalizeOptionalTarget(rawTarget);
  if (target && target !== user.id) {
    throw new RepoError("FORBIDDEN", "Tidak dapat mengubah penilaian milik pengguna lain.", 403);
  }

  requireActiveSubscription(tenant);

  const periodId = normalizeOptionalPeriodId(rawPeriodId);
  const period = await resolvePeriodOrThrow(env.DB, tenant.id, periodId);
  if (period.is_locked === 1) {
    throw new RepoError(
      "PERIOD_LOCKED",
      "Periode terkunci dan penilaian tidak dapat diubah.",
      423
    );
  }

  return { tenant, user, period };
}

async function assertPeriodStillUnlocked(db, tenantId, periodId) {
  const fresh = await getPeriod(db, tenantId, periodId);
  if (!fresh) {
    throw new RepoError("PERIOD_NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  if (fresh.is_locked === 1) {
    throw new RepoError(
      "PERIOD_LOCKED",
      "Periode terkunci dan penilaian tidak dapat diubah.",
      423
    );
  }
}

function makeEnsureAssessorStmt(db, tenantId, periodId, user, period, now) {
  return db
    .prepare(
      `INSERT INTO period_assessors (
        tenant_id, period_id, user_id, nama_penilai, nip, tempat_tanggal, updated_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE ${UNLOCKED_PERIOD_SQL}
      ON CONFLICT (tenant_id, period_id, user_id) DO NOTHING`
    )
    .bind(
      tenantId,
      periodId,
      user.id,
      user.default_nama_penilai ?? "",
      user.default_nip ?? "",
      period.city_date_default ?? "",
      now,
      tenantId,
      periodId
    );
}

async function loadAssessorMeta(db, tenantId, periodId, userId) {
  const row = await db
    .prepare(
      `SELECT tenant_id, period_id, user_id, nama_penilai, nip, tempat_tanggal, updated_at
       FROM period_assessors
       WHERE tenant_id = ? AND period_id = ? AND user_id = ?`
    )
    .bind(tenantId, periodId, userId)
    .first();
  return row ?? null;
}

function fallbackAssessorMeta(tenantId, period, targetUser) {
  return {
    tenant_id: tenantId,
    period_id: period.id,
    user_id: targetUser.id,
    nama_penilai: targetUser.default_nama_penilai ?? "",
    nip: targetUser.default_nip ?? "",
    tempat_tanggal: period.city_date_default ?? "",
    updated_at: null,
  };
}

async function loadFilteredScoresAndNotes(db, tenantId, periodId, userId, pkkmMode) {
  const allowed = allowedCodesForMode(pkkmMode);
  const [scoresRes, notesRes] = await Promise.all([
    db
      .prepare(
        `SELECT code, score
         FROM indicator_scores
         WHERE tenant_id = ? AND period_id = ? AND user_id = ?
         ORDER BY code ASC`
      )
      .bind(tenantId, periodId, userId)
      .all(),
    db
      .prepare(
        `SELECT code, note
         FROM indicator_notes
         WHERE tenant_id = ? AND period_id = ? AND user_id = ?
         ORDER BY code ASC`
      )
      .bind(tenantId, periodId, userId)
      .all(),
  ]);

  const scores = {};
  for (const row of scoresRes.results ?? []) {
    if (allowed.has(row.code)) {
      scores[row.code] = row.score;
    }
  }
  const notes = {};
  for (const row of notesRes.results ?? []) {
    if (allowed.has(row.code)) {
      notes[row.code] = row.note;
    }
  }
  return { scores, notes };
}

async function loadFilteredScoresOnly(db, tenantId, periodId, userId, pkkmMode) {
  const allowed = allowedCodesForMode(pkkmMode);
  const scoresRes = await db
    .prepare(
      `SELECT code, score
       FROM indicator_scores
       WHERE tenant_id = ? AND period_id = ? AND user_id = ?
       ORDER BY code ASC`
    )
    .bind(tenantId, periodId, userId)
    .all();

  const scores = {};
  for (const row of scoresRes.results ?? []) {
    if (allowed.has(row.code)) {
      scores[row.code] = row.score;
    }
  }
  return scores;
}

export async function handleGetAssessment(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  // Scores and notes are NEVER public — even when public_preview === 1.
  const user = await authenticateTenantUser(request, env, tenant);

  const url = new URL(request.url);
  const periodId = normalizeOptionalPeriodId(url.searchParams.get("periodId"));
  const target = normalizeOptionalTarget(url.searchParams.get("target"));

  const period = await resolvePeriodOrThrow(env.DB, tenant.id, periodId);

  let targetUser = user;
  if (target && target !== user.id) {
    if (user.role !== "admin") {
      throw new RepoError("FORBIDDEN", "Akses penilaian pengguna lain hanya untuk Admin.", 403);
    }
    const found = await getUserById(env.DB, tenant.id, target);
    if (!found) {
      throw new RepoError("USER_NOT_FOUND", "Akun penilai tidak ditemukan.", 404);
    }
    targetUser = found;
  }

  const subscriptionExpired = isSubscriptionExpired(tenant);
  const readOnly =
    targetUser.id !== user.id || period.is_locked === 1 || subscriptionExpired;

  const [metaRow, { scores, notes }] = await Promise.all([
    loadAssessorMeta(env.DB, tenant.id, period.id, targetUser.id),
    loadFilteredScoresAndNotes(env.DB, tenant.id, period.id, targetUser.id, period.pkkm_mode),
  ]);

  const summary = computeSummary(scores, period.pkkm_mode);

  return jsonResponse({
    period,
    targetUser: sanitizeUser(targetUser),
    readOnly,
    subscriptionExpired,
    assessorMeta: metaRow ?? fallbackAssessorMeta(tenant.id, period, targetUser),
    scores,
    notes,
    summary,
  });
}

export async function handleGetCombinedAssessment(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  // Allowed during Grace Mode (read-only/export).
  await requireTenantAdmin(request, env, tenant);

  const url = new URL(request.url);
  const periodId = normalizeOptionalPeriodId(url.searchParams.get("periodId"));
  const period = await resolvePeriodOrThrow(env.DB, tenant.id, periodId);
  const allowed = allowedCodesForMode(period.pkkm_mode);

  const [users, assessorsRes, scoresRes] = await Promise.all([
    listUsers(env.DB, tenant.id),
    env.DB.prepare(
      `SELECT user_id, nama_penilai, nip, tempat_tanggal, updated_at
       FROM period_assessors
       WHERE tenant_id = ? AND period_id = ?`
    )
      .bind(tenant.id, period.id)
      .all(),
    env.DB.prepare(
      `SELECT user_id, code, score
       FROM indicator_scores
       WHERE tenant_id = ? AND period_id = ?`
    )
      .bind(tenant.id, period.id)
      .all(),
  ]);

  const userById = new Map(users.map((u) => [u.id, u]));
  const metaByUser = new Map();
  const participantIds = new Set();

  for (const row of assessorsRes.results ?? []) {
    metaByUser.set(row.user_id, row);
    participantIds.add(row.user_id);
  }

  const scoresByUser = new Map();
  for (const row of scoresRes.results ?? []) {
    participantIds.add(row.user_id);
    if (!allowed.has(row.code)) continue;
    let map = scoresByUser.get(row.user_id);
    if (!map) {
      map = {};
      scoresByUser.set(row.user_id, map);
    }
    map[row.code] = row.score;
  }

  const entries = [];
  for (const userId of participantIds) {
    const userRow = userById.get(userId);
    const meta = metaByUser.get(userId);
    entries.push({
      userId,
      displayName: userRow?.display_name || meta?.nama_penilai || userRow?.username || userId,
      scores: scoresByUser.get(userId) ?? {},
    });
  }

  entries.sort((a, b) => a.displayName.localeCompare(b.displayName, "id"));

  const combined = computeCombinedSummary(entries, period.pkkm_mode);
  const attachMeta = (item) => {
    const userRow = userById.get(item.userId);
    const meta = metaByUser.get(item.userId);
    return {
      ...item,
      namaPenilai: meta?.nama_penilai ?? userRow?.default_nama_penilai ?? "",
      nip: meta?.nip ?? userRow?.default_nip ?? "",
      tempatTanggal: meta?.tempat_tanggal ?? period.city_date_default ?? "",
    };
  };

  const totalIndicators = allowed.size;
  return jsonResponse({
    period,
    pkkmMode: period.pkkm_mode,
    totalIndicators,
    maxTotal: totalIndicators * 4,
    completeAssessors: combined.completeAssessors.map(attachMeta),
    incompleteAssessors: combined.incompleteAssessors.map(attachMeta),
    canExportCombined: combined.canExportCombined,
    averageNilaiAkhir: combined.averageNilaiAkhir,
    predikat: combined.predikat,
  });
}

export async function handlePutScore(request, env, slug) {
  const body = await readJsonBody(request);
  const { tenant, user, period } = await resolveWritableContext(
    request,
    env,
    slug,
    body.periodId ?? body.period_id,
    body.target
  );

  const code = validateIndicatorCode(body.code, period.pkkm_mode);
  const score = body.score;
  if (score !== null && (!Number.isInteger(score) || score < 1 || score > 4)) {
    throw new RepoError("INVALID_SCORE", "Skor harus bilangan bulat 1 sampai 4 atau null.", 400);
  }

  const now = new Date().toISOString();
  const ensureStmt = makeEnsureAssessorStmt(env.DB, tenant.id, period.id, user, period, now);

  const writeStmt =
    score === null
      ? env.DB
          .prepare(
            `DELETE FROM indicator_scores
             WHERE tenant_id = ? AND period_id = ? AND user_id = ? AND code = ?
               AND ${UNLOCKED_PERIOD_SQL}`
          )
          .bind(tenant.id, period.id, user.id, code, tenant.id, period.id)
      : env.DB
          .prepare(
            `INSERT INTO indicator_scores (tenant_id, period_id, user_id, code, score, updated_at)
             SELECT ?, ?, ?, ?, ?, ?
             WHERE ${UNLOCKED_PERIOD_SQL}
             ON CONFLICT (tenant_id, period_id, user_id, code)
             DO UPDATE SET score = excluded.score, updated_at = excluded.updated_at`
          )
          .bind(tenant.id, period.id, user.id, code, score, now, tenant.id, period.id);

  const batchResults = await env.DB.batch([ensureStmt, writeStmt]);
  if (score !== null && (batchResults[1]?.meta?.changes ?? 0) === 0) {
    await assertPeriodStillUnlocked(env.DB, tenant.id, period.id);
  } else if (score === null) {
    await assertPeriodStillUnlocked(env.DB, tenant.id, period.id);
  }

  const [metaRow, filteredScores] = await Promise.all([
    loadAssessorMeta(env.DB, tenant.id, period.id, user.id),
    loadFilteredScoresOnly(env.DB, tenant.id, period.id, user.id, period.pkkm_mode),
  ]);

  return jsonResponse({
    ok: true,
    code,
    score,
    assessorMeta: metaRow ?? fallbackAssessorMeta(tenant.id, period, user),
    summary: computeSummary(filteredScores, period.pkkm_mode),
  });
}

export async function handlePutNote(request, env, slug) {
  const body = await readJsonBody(request);
  const { tenant, user, period } = await resolveWritableContext(
    request,
    env,
    slug,
    body.periodId ?? body.period_id,
    body.target
  );

  const code = validateIndicatorCode(body.code, period.pkkm_mode);
  const rawNote = body.note === null ? "" : body.note;
  if (typeof rawNote !== "string") {
    throw new RepoError("INVALID_INPUT", "Catatan harus berupa teks.", 400);
  }
  if (rawNote.length > MAX_NOTE_LENGTH) {
    throw new RepoError(
      "NOTE_TOO_LONG",
      `Catatan maksimal ${MAX_NOTE_LENGTH} karakter.`,
      400
    );
  }

  const isEmpty = rawNote.trim().length === 0;
  const now = new Date().toISOString();
  const ensureStmt = makeEnsureAssessorStmt(env.DB, tenant.id, period.id, user, period, now);

  const writeStmt = isEmpty
    ? env.DB
        .prepare(
          `DELETE FROM indicator_notes
           WHERE tenant_id = ? AND period_id = ? AND user_id = ? AND code = ?
             AND ${UNLOCKED_PERIOD_SQL}`
        )
        .bind(tenant.id, period.id, user.id, code, tenant.id, period.id)
    : env.DB
        .prepare(
          `INSERT INTO indicator_notes (tenant_id, period_id, user_id, code, note, updated_at)
           SELECT ?, ?, ?, ?, ?, ?
           WHERE ${UNLOCKED_PERIOD_SQL}
           ON CONFLICT (tenant_id, period_id, user_id, code)
           DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at`
        )
        .bind(tenant.id, period.id, user.id, code, rawNote, now, tenant.id, period.id);

  const batchResults = await env.DB.batch([ensureStmt, writeStmt]);
  if (isEmpty || (batchResults[1]?.meta?.changes ?? 0) === 0) {
    await assertPeriodStillUnlocked(env.DB, tenant.id, period.id);
  }

  const metaRow = await loadAssessorMeta(env.DB, tenant.id, period.id, user.id);

  return jsonResponse({
    ok: true,
    code,
    note: isEmpty ? "" : rawNote,
    assessorMeta: metaRow ?? fallbackAssessorMeta(tenant.id, period, user),
  });
}

export async function handlePutAssessorMeta(request, env, slug) {
  const body = await readJsonBody(request);
  const { tenant, user, period } = await resolveWritableContext(
    request,
    env,
    slug,
    body.periodId ?? body.period_id,
    body.target
  );

  const namaPenilai = normalizeMetaField(
    body.namaPenilai !== undefined ? body.namaPenilai : body.nama_penilai,
    "Nama penilai"
  );
  const nip = normalizeMetaField(
    body.nip !== undefined ? body.nip : body.nipPenilai,
    "NIP penilai"
  );
  const tempatTanggal = normalizeMetaField(
    body.tempatTanggal !== undefined ? body.tempatTanggal : body.tempat_tanggal,
    "Tempat & tanggal"
  );

  const now = new Date().toISOString();
  const ensureStmt = makeEnsureAssessorStmt(env.DB, tenant.id, period.id, user, period, now);
  const stmts = [ensureStmt];

  const sets = [];
  const binds = [];
  if (namaPenilai !== undefined) {
    sets.push("nama_penilai = ?");
    binds.push(namaPenilai);
  }
  if (nip !== undefined) {
    sets.push("nip = ?");
    binds.push(nip);
  }
  if (tempatTanggal !== undefined) {
    sets.push("tempat_tanggal = ?");
    binds.push(tempatTanggal);
  }
  if (sets.length > 0) {
    sets.push("updated_at = ?");
    binds.push(now, tenant.id, period.id, user.id, tenant.id, period.id);
    stmts.push(
      env.DB
        .prepare(
          `UPDATE period_assessors
           SET ${sets.join(", ")}
           WHERE tenant_id = ? AND period_id = ? AND user_id = ?
             AND ${UNLOCKED_PERIOD_SQL}`
        )
        .bind(...binds)
    );
  }

  const batchResults = await env.DB.batch(stmts);
  if ((batchResults[batchResults.length - 1]?.meta?.changes ?? 0) === 0) {
    await assertPeriodStillUnlocked(env.DB, tenant.id, period.id);
  }

  const metaRow = await loadAssessorMeta(env.DB, tenant.id, period.id, user.id);
  return jsonResponse({
    ok: true,
    assessorMeta: metaRow ?? fallbackAssessorMeta(tenant.id, period, user),
  });
}

export async function handleImportAssessment(request, env, slug) {
  const body = await readJsonBody(request);
  const { tenant, user, period } = await resolveWritableContext(
    request,
    env,
    slug,
    body.periodId ?? body.period_id,
    body.target
  );

  const payload =
    body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
      ? body.payload
      : body;

  const validated = validateImportPayload(payload, period.pkkm_mode);
  if (!validated.ok) {
    throw new RepoError("INVALID_IMPORT", validated.error, 400);
  }

  const now = new Date().toISOString();
  const stmts = [makeEnsureAssessorStmt(env.DB, tenant.id, period.id, user, period, now)];

  const metaSets = [];
  const metaBinds = [];
  const namaPenilai = normalizeMetaField(validated.assessor.namaPenilai, "Nama penilai");
  const nipPenilai = normalizeMetaField(validated.assessor.nipPenilai, "NIP penilai");
  const tempatTanggal = normalizeMetaField(validated.assessor.tempatTanggal, "Tempat & tanggal");
  if (namaPenilai) {
    metaSets.push("nama_penilai = ?");
    metaBinds.push(namaPenilai);
  }
  if (nipPenilai) {
    metaSets.push("nip = ?");
    metaBinds.push(nipPenilai);
  }
  if (tempatTanggal) {
    metaSets.push("tempat_tanggal = ?");
    metaBinds.push(tempatTanggal);
  }
  if (metaSets.length > 0) {
    metaSets.push("updated_at = ?");
    metaBinds.push(now, tenant.id, period.id, user.id, tenant.id, period.id);
    stmts.push(
      env.DB
        .prepare(
          `UPDATE period_assessors
           SET ${metaSets.join(", ")}
           WHERE tenant_id = ? AND period_id = ? AND user_id = ?
             AND ${UNLOCKED_PERIOD_SQL}`
        )
        .bind(...metaBinds)
    );
  }

  const scoreEntries = Object.entries(validated.scores);
  for (const [code, score] of scoreEntries) {
    stmts.push(
      env.DB
        .prepare(
          `INSERT INTO indicator_scores (tenant_id, period_id, user_id, code, score, updated_at)
           SELECT ?, ?, ?, ?, ?, ?
           WHERE ${UNLOCKED_PERIOD_SQL}
           ON CONFLICT (tenant_id, period_id, user_id, code)
           DO UPDATE SET score = excluded.score, updated_at = excluded.updated_at`
        )
        .bind(tenant.id, period.id, user.id, code, score, now, tenant.id, period.id)
    );
  }

  const noteEntries = Object.entries(validated.notes);
  for (const [code, note] of noteEntries) {
    if (note.trim().length === 0) {
      stmts.push(
        env.DB
          .prepare(
            `DELETE FROM indicator_notes
             WHERE tenant_id = ? AND period_id = ? AND user_id = ? AND code = ?
               AND ${UNLOCKED_PERIOD_SQL}`
          )
          .bind(tenant.id, period.id, user.id, code, tenant.id, period.id)
      );
    } else {
      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO indicator_notes (tenant_id, period_id, user_id, code, note, updated_at)
             SELECT ?, ?, ?, ?, ?, ?
             WHERE ${UNLOCKED_PERIOD_SQL}
             ON CONFLICT (tenant_id, period_id, user_id, code)
             DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at`
          )
          .bind(tenant.id, period.id, user.id, code, note, now, tenant.id, period.id)
      );
    }
  }

  const auditId = crypto.randomUUID();
  stmts.push(
    env.DB
      .prepare(
        `INSERT INTO audit_logs (
          id, tenant_id, period_id, actor_kind, actor_id, actor_label,
          action, target_type, target_id, details_json, created_at
        )
        SELECT ?, ?, ?, 'tenant_user', ?, ?, 'assessment.import', 'period', ?, ?, ?
        WHERE ${UNLOCKED_PERIOD_SQL}`
      )
      .bind(
        auditId,
        tenant.id,
        period.id,
        user.id,
        user.display_name || user.username,
        period.id,
        JSON.stringify({
          version: payload.version,
          scoresCount: scoreEntries.length,
          notesCount: noteEntries.length,
        }),
        now,
        tenant.id,
        period.id
      )
  );

  const batchResults = await env.DB.batch(stmts);
  if ((batchResults[batchResults.length - 1]?.meta?.changes ?? 0) === 0) {
    await assertPeriodStillUnlocked(env.DB, tenant.id, period.id);
  }

  const [metaRow, filteredScores] = await Promise.all([
    loadAssessorMeta(env.DB, tenant.id, period.id, user.id),
    loadFilteredScoresOnly(env.DB, tenant.id, period.id, user.id, period.pkkm_mode),
  ]);

  return jsonResponse({
    ok: true,
    importedScores: scoreEntries.length,
    importedNotes: noteEntries.length,
    assessorMeta: metaRow ?? fallbackAssessorMeta(tenant.id, period, user),
    summary: computeSummary(filteredScores, period.pkkm_mode),
  });
}

export async function handleResetAssessment(request, env, slug) {
  const body = await readJsonBody(request);
  const { tenant, user, period } = await resolveWritableContext(
    request,
    env,
    slug,
    body.periodId ?? body.period_id,
    body.target
  );

  const now = new Date().toISOString();
  const auditId = crypto.randomUUID();

  const batchResults = await env.DB.batch([
    env.DB
      .prepare(
        `DELETE FROM indicator_scores
         WHERE tenant_id = ? AND period_id = ? AND user_id = ?
           AND ${UNLOCKED_PERIOD_SQL}`
      )
      .bind(tenant.id, period.id, user.id, tenant.id, period.id),
    env.DB
      .prepare(
        `DELETE FROM indicator_notes
         WHERE tenant_id = ? AND period_id = ? AND user_id = ?
           AND ${UNLOCKED_PERIOD_SQL}`
      )
      .bind(tenant.id, period.id, user.id, tenant.id, period.id),
    env.DB
      .prepare(
        `INSERT INTO audit_logs (
          id, tenant_id, period_id, actor_kind, actor_id, actor_label,
          action, target_type, target_id, details_json, created_at
        )
        SELECT ?, ?, ?, 'tenant_user', ?, ?, 'assessment.reset', 'period', ?, '{}', ?
        WHERE ${UNLOCKED_PERIOD_SQL}`
      )
      .bind(
        auditId,
        tenant.id,
        period.id,
        user.id,
        user.display_name || user.username,
        period.id,
        now,
        tenant.id,
        period.id
      ),
  ]);

  if ((batchResults[2]?.meta?.changes ?? 0) === 0) {
    await assertPeriodStillUnlocked(env.DB, tenant.id, period.id);
  }

  return jsonResponse({
    ok: true,
    summary: computeSummary({}, period.pkkm_mode),
  });
}
