import { jsonResponse, readJsonBody } from "../lib/http.js";
import {
  RepoError,
  createPeriod,
  getPeriod,
  insertAuditLog,
  listPeriods,
  setActivePeriod,
  setPeriodLocked,
  softDeletePeriod,
  updatePeriod,
} from "../db/tenantRepo.js";
import { PART_BY_CODE } from "../../public/js/shared/templateIndex.js";
import {
  authenticateTenantUser,
  requireActiveSubscription,
  requireTenantAdmin,
  resolveTenant,
} from "./tenantAuth.js";

const PERIOD_KEY_ALIASES = Object.freeze({
  yearLabel: "year_label",
  academicYear: "academic_year",
  pkkmMode: "pkkm_mode",
  cityDateDefault: "city_date_default",
  madrasahNameSnapshot: "madrasah_name_snapshot",
  levelSnapshot: "level_snapshot",
  npsnSnapshot: "npsn_snapshot",
  nsmSnapshot: "nsm_snapshot",
  headmasterNameSnapshot: "headmaster_name_snapshot",
  headmasterNipSnapshot: "headmaster_nip_snapshot",
  accreditationBadgeSnapshot: "accreditation_badge_snapshot",
  addressFooterSnapshot: "address_footer_snapshot",
  schoolLogoAssetId: "school_logo_asset_id",
  pkkmLogoAssetId: "pkkm_logo_asset_id",
  sortOrder: "sort_order",
  isLocked: "is_locked",
});

async function readOptionalJsonBody(request) {
  const declared = request.headers.get("Content-Length");
  if (!request.body || declared === "0") {
    return {};
  }
  try {
    return await readJsonBody(request);
  } catch (err) {
    if (err?.code === "BAD_JSON" && err.message === "Body JSON kosong.") {
      return {};
    }
    throw err;
  }
}

export async function handleListPeriods(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  await authenticateTenantUser(request, env, tenant);
  const periods = await listPeriods(env.DB, tenant.id);
  return jsonResponse({ periods });
}

export async function handleCreatePeriod(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const period = await createPeriod(env.DB, tenant.id, {
    label: body.label,
    yearLabel: body.yearLabel ?? body.year_label,
    academicYear: body.academicYear ?? body.academic_year,
    pkkmMode: body.pkkmMode ?? body.pkkm_mode ?? "tahunan",
    cityDateDefault: body.cityDateDefault ?? body.city_date_default,
    templateVersion: body.templateVersion ?? body.template_version,
    sortOrder: body.sortOrder ?? body.sort_order,
    isActive: body.isActive ?? body.is_active,
  });

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: period.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "period.create",
    targetType: "period",
    targetId: period.id,
    details: { label: period.label, year_label: period.year_label, pkkm_mode: period.pkkm_mode },
  });

  return jsonResponse({ ok: true, period }, 201);
}

export async function handlePatchPeriod(request, env, slug, periodId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const patch = {};
  for (const [key, value] of Object.entries(body)) {
    const mapped = Object.hasOwn(PERIOD_KEY_ALIASES, key) ? PERIOD_KEY_ALIASES[key] : key;
    patch[mapped] = value;
  }

  const updated = await updatePeriod(env.DB, tenant.id, periodId, patch);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: updated.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "period.update",
    targetType: "period",
    targetId: updated.id,
    details: { label: updated.label, pkkm_mode: updated.pkkm_mode, is_locked: updated.is_locked },
  });

  return jsonResponse({ ok: true, period: updated });
}

export async function handleActivatePeriod(request, env, slug, periodId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const period = await setActivePeriod(env.DB, tenant.id, periodId);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: period.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "period.activate",
    targetType: "period",
    targetId: period.id,
    details: { label: period.label },
  });

  return jsonResponse({ ok: true, period });
}

export async function handleLockPeriod(request, env, slug, periodId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readOptionalJsonBody(request);
  const locked = body.locked === undefined ? true : body.locked;
  const period = await setPeriodLocked(env.DB, tenant.id, periodId, locked);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: period.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: period.is_locked === 1 ? "period.lock" : "period.unlock",
    targetType: "period",
    targetId: period.id,
    details: { label: period.label, is_locked: period.is_locked },
  });

  return jsonResponse({ ok: true, period });
}

export async function handleDeletePeriod(request, env, slug, periodId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const period = await softDeletePeriod(env.DB, tenant.id, periodId);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    periodId: period.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "period.delete",
    targetType: "period",
    targetId: period.id,
    details: { label: period.label },
  });

  return jsonResponse({ ok: true, period });
}

const VALID_PARTS = new Set(["1", "2", "3", "4", "5"]);

/**
 * Copies non-duplicate evidence metadata rows from a source period into a target unlocked period
 * within the same tenant, recording copied_from_evidence_id without duplicating Drive files.
 */
export async function handleCopyPeriodEvidence(request, env, slug, periodId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const sourcePeriodId = String(body.sourcePeriodId ?? body.source_period_id ?? "").trim();
  if (!sourcePeriodId) {
    throw new RepoError("INVALID_INPUT", "sourcePeriodId wajib diisi.", 400);
  }
  if (sourcePeriodId === periodId) {
    throw new RepoError("INVALID_INPUT", "Periode sumber dan tujuan tidak boleh sama.", 400);
  }

  let partsFilter = null;
  if (body.parts !== undefined && body.parts !== null) {
    if (!Array.isArray(body.parts)) {
      throw new RepoError("INVALID_INPUT", "Field 'parts' harus berupa array.", 400);
    }
    partsFilter = new Set();
    for (const rawPart of body.parts) {
      const partStr = String(rawPart).trim();
      if (!VALID_PARTS.has(partStr)) {
        throw new RepoError("INVALID_INPUT", `Bagian '${partStr}' tidak valid.`, 400);
      }
      partsFilter.add(partStr);
    }
  }

  const targetPeriod = await getPeriod(env.DB, tenant.id, periodId);
  if (!targetPeriod) {
    throw new RepoError("PERIOD_NOT_FOUND", "Periode tujuan tidak ditemukan.", 404);
  }
  if (targetPeriod.is_locked === 1) {
    throw new RepoError(
      "PERIOD_LOCKED",
      "Periode tujuan terkunci dan tidak dapat menerima salinan bukti.",
      423
    );
  }

  const sourcePeriod = await getPeriod(env.DB, tenant.id, sourcePeriodId);
  if (!sourcePeriod) {
    throw new RepoError("SOURCE_PERIOD_NOT_FOUND", "Periode sumber tidak ditemukan.", 404);
  }

  const [sourceRes, existingTargetRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, indicator_code, slot_key, display_name, original_filename,
              mime_type, ext, file_size_bytes, drive_file_id, drive_folder_id,
              owner_gdrive_email, sort_order
       FROM evidence_files
       WHERE tenant_id = ? AND period_id = ?
       ORDER BY indicator_code ASC, slot_key ASC, sort_order ASC, created_at ASC`
    )
      .bind(tenant.id, sourcePeriod.id)
      .all(),
    env.DB.prepare(
      `SELECT indicator_code, slot_key, drive_file_id, sort_order
       FROM evidence_files
       WHERE tenant_id = ? AND period_id = ?`
    )
      .bind(tenant.id, targetPeriod.id)
      .all(),
  ]);

  const existingKeys = new Set();
  const nextSortBySlot = new Map();
  for (const row of existingTargetRes.results ?? []) {
    existingKeys.add(`${row.indicator_code}\0${row.slot_key}\0${row.drive_file_id}`);
    const slotId = `${row.indicator_code}\0${row.slot_key}`;
    const prev = nextSortBySlot.get(slotId) ?? -1;
    if (Number(row.sort_order) > prev) {
      nextSortBySlot.set(slotId, Number(row.sort_order));
    }
  }

  const toCopy = [];
  let skippedCount = 0;
  for (const src of sourceRes.results ?? []) {
    if (partsFilter !== null) {
      const part = PART_BY_CODE.get(src.indicator_code);
      if (!part || !partsFilter.has(part)) {
        continue;
      }
    }
    const dedupKey = `${src.indicator_code}\0${src.slot_key}\0${src.drive_file_id}`;
    if (existingKeys.has(dedupKey)) {
      skippedCount += 1;
      continue;
    }
    existingKeys.add(dedupKey);
    const slotId = `${src.indicator_code}\0${src.slot_key}`;
    const sortOrder = (nextSortBySlot.get(slotId) ?? -1) + 1;
    nextSortBySlot.set(slotId, sortOrder);
    toCopy.push({ src, sortOrder });
  }

  const nowIso = new Date().toISOString();
  const statements = toCopy.map(({ src, sortOrder }) =>
    env.DB.prepare(
      `INSERT INTO evidence_files (
        id, tenant_id, period_id, indicator_code, slot_key, display_name,
        original_filename, mime_type, ext, file_size_bytes, drive_file_id,
        drive_folder_id, owner_gdrive_email, copied_from_evidence_id,
        sort_order, uploaded_by_user_id, created_at, updated_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM assessment_periods
        WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0
      )
      AND NOT EXISTS (
        SELECT 1 FROM evidence_files
        WHERE tenant_id = ? AND period_id = ? AND indicator_code = ? AND slot_key = ? AND drive_file_id = ?
      )`
    ).bind(
      crypto.randomUUID(),
      tenant.id,
      targetPeriod.id,
      src.indicator_code,
      src.slot_key,
      src.display_name,
      src.original_filename,
      src.mime_type,
      src.ext,
      src.file_size_bytes,
      src.drive_file_id,
      src.drive_folder_id,
      src.owner_gdrive_email,
      src.id,
      sortOrder,
      admin.id,
      nowIso,
      nowIso,
      tenant.id,
      targetPeriod.id,
      tenant.id,
      targetPeriod.id,
      src.indicator_code,
      src.slot_key,
      src.drive_file_id
    )
  );

  const auditDetailsJson = JSON.stringify({
    sourcePeriodId: sourcePeriod.id,
    targetPeriodId: targetPeriod.id,
    copiedCount: toCopy.length,
    skippedCount,
    ...(partsFilter !== null ? { parts: [...partsFilter] } : {}),
  });
  statements.push(
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, tenant_id, period_id, actor_kind, actor_id, actor_label,
        action, target_type, target_id, details_json, created_at
      )
      SELECT ?, ?, ?, 'tenant_user', ?, ?, 'evidence.copy_period', 'period', ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM assessment_periods
        WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0
      )`
    ).bind(
      crypto.randomUUID(),
      tenant.id,
      targetPeriod.id,
      admin.id,
      admin.display_name || admin.username,
      targetPeriod.id,
      auditDetailsJson,
      nowIso,
      tenant.id,
      targetPeriod.id
    )
  );

  const results = await env.DB.batch(statements);
  if ((results[results.length - 1]?.meta?.changes ?? 0) === 0) {
    const freshTarget = await getPeriod(env.DB, tenant.id, targetPeriod.id);
    if (!freshTarget) {
      throw new RepoError("PERIOD_NOT_FOUND", "Periode tujuan tidak ditemukan.", 404);
    }
    if (freshTarget.is_locked === 1) {
      throw new RepoError(
        "PERIOD_LOCKED",
        "Periode tujuan terkunci dan tidak dapat menerima salinan bukti.",
        423
      );
    }
  }

  let copiedCount = 0;
  for (let i = 0; i < toCopy.length; i += 1) {
    copiedCount += results[i]?.meta?.changes ?? 0;
  }
  const raceSkipped = toCopy.length - copiedCount;

  return jsonResponse({
    ok: true,
    sourcePeriodId: sourcePeriod.id,
    targetPeriodId: targetPeriod.id,
    copiedCount,
    skippedCount: skippedCount + raceSkipped,
  });
}
