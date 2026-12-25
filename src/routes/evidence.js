import { jsonResponse, readJsonBody } from "../lib/http.js";
import { RATE_LIMIT_WINDOW_MS } from "../lib/rateLimit.js";
import {
  RepoError,
  countDriveFileRefs,
  getActivePeriod,
  getPeriod,
} from "../db/tenantRepo.js";
import {
  authenticateTenantUser,
  requireActiveSubscription,
  requireTenantAdmin,
  resolveTenant,
} from "./tenantAuth.js";
import {
  GDriveError,
  ensureIndicatorFolder,
  ensurePeriodFolder,
  ensureTenantRootFolder,
  findFileByUploadSessionId,
  getDriveFileMetadata,
  getTenantAccessToken,
  initResumableUpload,
  proxyUploadChunk,
  renameDriveFile,
  setAnyoneReaderPermission,
  trashDriveFile,
} from "../services/gdrive.js";
import {
  ANNUAL_CODES,
  FOUR_YEAR_CODES,
  INDICATOR_TAG_BY_CODE,
  SLOT_KEYS_BY_CODE,
} from "../../public/js/shared/templateIndex.js";
import { formatEvidenceDisplayName } from "../../public/js/shared/scoring.js";

const MAX_EVIDENCE_BYTES = 50 * 1024 * 1024;
const MAX_CHUNK_BYTES = 4 * 1024 * 1024;
const UPLOAD_SESSION_TTL_MS = 60 * 60 * 1000;
const SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DISPLAY_NAME_LEN = 200;
const MAX_FILENAME_LEN = 255;
const CLEANUP_BATCH_LIMIT = 100;

const DRIVE_FILE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const CONTENT_RANGE_RE = /^bytes\s+(\d+-\d+|\*)\/(\d+|\*)$/i;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/g;

const MIME_TO_EXT = new Map([
  ["application/pdf", "PDF"],
  ["image/jpeg", "IMG"],
  ["image/png", "IMG"],
  ["image/webp", "IMG"],
  ["application/msword", "DOCX"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "DOCX"],
  ["application/vnd.ms-excel", "XLSX"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "XLSX"],
  ["application/vnd.ms-powerpoint", "PPTX"],
  ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "PPTX"],
]);

const EVIDENCE_BASE_COLUMNS =
  "id, tenant_id, period_id, indicator_code, slot_key, display_name, original_filename, mime_type, ext, file_size_bytes, drive_file_id, drive_folder_id, copied_from_evidence_id, sort_order, created_at, updated_at";

const EVIDENCE_ADMIN_COLUMNS = `${EVIDENCE_BASE_COLUMNS}, owner_gdrive_email, uploaded_by_user_id`;

function normalizeMime(rawMime) {
  if (typeof rawMime !== "string") return "";
  return rawMime.trim().toLowerCase().split(";")[0].trim();
}

function sanitizeFilename(rawFilename) {
  if (typeof rawFilename !== "string") {
    throw new RepoError("INVALID_INPUT", "Nama file wajib diisi.", 400);
  }
  const stripped = rawFilename.replace(CONTROL_CHARS_RE, "").trim();
  const base = stripped.split(/[\\/]/).pop()?.trim() || "";
  if (!base) {
    throw new RepoError("INVALID_INPUT", "Nama file tidak valid.", 400);
  }
  if (base.length > MAX_FILENAME_LEN) {
    throw new RepoError(
      "INVALID_INPUT",
      `Nama file maksimal ${MAX_FILENAME_LEN} karakter.`,
      400
    );
  }
  return base;
}

function normalizeDisplayName(rawDisplayName, fallback) {
  const candidate =
    typeof rawDisplayName === "string" && rawDisplayName.trim()
      ? rawDisplayName.replace(CONTROL_CHARS_RE, "").trim()
      : String(fallback ?? "").replace(CONTROL_CHARS_RE, "").trim();
  if (!candidate) {
    throw new RepoError("INVALID_INPUT", "Nama tampilan bukti wajib diisi.", 400);
  }
  if (candidate.length > MAX_DISPLAY_NAME_LEN) {
    throw new RepoError(
      "INVALID_INPUT",
      `Nama tampilan maksimal ${MAX_DISPLAY_NAME_LEN} karakter.`,
      400
    );
  }
  return candidate;
}

function sanitizeEvidenceRow(row, { includeAdminFields = false, includeUploader = false } = {}) {
  if (!row) return null;
  const out = {
    id: row.id,
    tenant_id: row.tenant_id,
    period_id: row.period_id,
    indicator_code: row.indicator_code,
    slot_key: row.slot_key,
    display_name: row.display_name,
    original_filename: row.original_filename,
    mime_type: row.mime_type,
    ext: row.ext,
    file_size_bytes: row.file_size_bytes,
    drive_file_id: row.drive_file_id,
    drive_folder_id: row.drive_folder_id,
    copied_from_evidence_id: row.copied_from_evidence_id ?? null,
    sort_order: row.sort_order,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (includeAdminFields) {
    out.owner_gdrive_email = row.owner_gdrive_email ?? "";
    out.uploaded_by_user_id = row.uploaded_by_user_id ?? null;
  } else if (includeUploader) {
    out.uploaded_by_user_id = row.uploaded_by_user_id ?? null;
  }
  return out;
}

function validateIndicatorAndSlot(indicatorCode, slotKey, pkkmMode) {
  const code = typeof indicatorCode === "string" ? indicatorCode.trim() : "";
  const slot = typeof slotKey === "string" ? slotKey.trim() : "";
  const allowedCodes = pkkmMode === "4_tahunan" ? FOUR_YEAR_CODES : ANNUAL_CODES;
  if (!code || !allowedCodes.has(code)) {
    throw new RepoError(
      "INVALID_INDICATOR_CODE",
      `Kode indikator '${code}' tidak valid untuk mode ${pkkmMode}.`,
      400
    );
  }
  const allowedSlots = SLOT_KEYS_BY_CODE.get(code);
  if (!slot || !allowedSlots?.has(slot)) {
    throw new RepoError(
      "INVALID_SLOT_KEY",
      `Slot bukti '${slot}' tidak valid untuk indikator ${code}.`,
      400
    );
  }
  return { code, slot };
}

function mapGDriveError(err) {
  if (err instanceof GDriveError) {
    return jsonResponse({ error: err.code, message: err.message }, err.status);
  }
  throw err;
}

function emailsMatch(a, b) {
  const left = String(a ?? "").trim().toLowerCase();
  const right = String(b ?? "").trim().toLowerCase();
  return Boolean(left && right && left === right);
}

async function readRawBytesWithLimit(request, maxBytes) {
  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new RepoError(
        "CHUNK_TOO_LARGE",
        `Ukuran potongan berkas melebihi batas maksimal ${maxBytes} byte.`,
        413
      );
    }
  }
  if (!request.body) {
    throw new RepoError("EMPTY_CHUNK", "Body potongan berkas kosong.", 400);
  }

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RepoError(
          "CHUNK_TOO_LARGE",
          `Ukuran potongan berkas melebihi batas maksimal ${maxBytes} byte.`,
          413
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) {
    throw new RepoError("EMPTY_CHUNK", "Body potongan berkas kosong.", 400);
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function ensureIndicatorFolderCached(db, accessToken, tenant, period, indicatorCode) {
  const now = new Date().toISOString();
  let rootFolderId = String(tenant.gdrive_root_folder_id ?? "").trim();
  if (!rootFolderId) {
    rootFolderId = await ensureTenantRootFolder(accessToken, tenant);
    await db
      .prepare("UPDATE tenants SET gdrive_root_folder_id = ?, updated_at = ? WHERE id = ?")
      .bind(rootFolderId, now, tenant.id)
      .run();
  }

  let periodFolderId = String(period.gdrive_folder_id ?? "").trim();
  if (!periodFolderId) {
    periodFolderId = await ensurePeriodFolder(accessToken, tenant, period, rootFolderId);
    await db
      .prepare(
        "UPDATE assessment_periods SET gdrive_folder_id = ?, updated_at = ? WHERE tenant_id = ? AND id = ?"
      )
      .bind(periodFolderId, now, tenant.id, period.id)
      .run();
  }

  const cached = await db
    .prepare(
      `SELECT drive_folder_id
       FROM tenant_drive_folders
       WHERE tenant_id = ? AND period_id = ? AND folder_key = ?`
    )
    .bind(tenant.id, period.id, indicatorCode)
    .first();
  if (cached?.drive_folder_id) {
    return cached.drive_folder_id;
  }

  const indicatorTag = INDICATOR_TAG_BY_CODE.get(indicatorCode) || "";
  const indicatorFolderId = await ensureIndicatorFolder(
    accessToken,
    tenant,
    period,
    indicatorCode,
    indicatorTag,
    periodFolderId
  );

  await db
    .prepare(
      `INSERT INTO tenant_drive_folders (tenant_id, period_id, folder_key, drive_folder_id, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id, period_id, folder_key) DO UPDATE SET
         drive_folder_id = excluded.drive_folder_id,
         updated_at = excluded.updated_at`
    )
    .bind(tenant.id, period.id, indicatorCode, indicatorFolderId, now)
    .run();

  return indicatorFolderId;
}

async function fetchEvidenceById(db, tenantId, evidenceId) {
  if (!evidenceId) return null;
  const row = await db
    .prepare(`SELECT ${EVIDENCE_ADMIN_COLUMNS} FROM evidence_files WHERE id = ? AND tenant_id = ?`)
    .bind(evidenceId, tenantId)
    .first();
  return row ?? null;
}

async function buildIdempotentFinalizeResponse(db, tenantId, session) {
  const row = await fetchEvidenceById(db, tenantId, session.result_evidence_id);
  return jsonResponse({
    ok: true,
    idempotent: true,
    evidence: sanitizeEvidenceRow(row, { includeAdminFields: true }),
  });
}

async function tryTrashIfUnreferenced(db, tenantId, accessToken, driveFileId) {
  const refCount = await countDriveFileRefs(db, tenantId, driveFileId);
  if (refCount > 0) {
    return { trashed: false, skippedReferenced: true, refCount };
  }
  try {
    const res = await trashDriveFile(accessToken, driveFileId);
    return { trashed: Boolean(res.trashed), status: res.status, skippedReferenced: false, refCount };
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "drive_trash_failed",
        tenantId,
        driveFileId,
        message: String(err?.message ?? err),
      })
    );
    return { trashed: false, skippedReferenced: false, refCount, error: true };
  }
}

function isSessionExpired(session, nowMs) {
  if (session.status === "expired") return true;
  const expiresMs = Date.parse(session.expires_at);
  return session.status === "pending" && (!Number.isFinite(expiresMs) || expiresMs <= nowMs);
}

/**
 * Handles Failure Handling per spec §5.5:
 * Always re-reads upload_sessions FIRST before expiring, locking, failing, or trashing.
 * Callers MUST ONLY invoke this after Step C has verified driveFileId belongs to session.
 */
async function handleFinalizeFailure({
  db,
  tenant,
  admin,
  session,
  accessToken,
  driveFileId,
}) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const freshSession = await db
    .prepare("SELECT * FROM upload_sessions WHERE id = ? AND tenant_id = ? AND user_id = ?")
    .bind(session.id, tenant.id, admin.id)
    .first();

  if (!freshSession) {
    return jsonResponse(
      { error: "SESSION_NOT_FOUND", message: "Sesi upload tidak ditemukan." },
      404
    );
  }
  if (freshSession.status === "completed") {
    return buildIdempotentFinalizeResponse(db, tenant.id, freshSession);
  }
  if (isSessionExpired(freshSession, nowMs)) {
    return jsonResponse(
      { error: "SESSION_EXPIRED", message: "Sesi upload telah kedaluwarsa. Silakan unggah ulang." },
      410
    );
  }

  const freshPeriod = await getPeriod(db, tenant.id, freshSession.period_id);
  if (!freshPeriod || freshPeriod.is_locked === 1) {
    return jsonResponse(
      {
        error: "PERIOD_LOCKED",
        message: "Periode terkunci atau sudah dihapus. Buka kunci untuk melanjutkan.",
      },
      423
    );
  }

  if (freshSession.purpose === "replace") {
    const target = await db
      .prepare(
        "SELECT id, drive_file_id FROM evidence_files WHERE id = ? AND tenant_id = ? AND period_id = ?"
      )
      .bind(freshSession.target_evidence_id, tenant.id, freshSession.period_id)
      .first();

    if (!target || target.drive_file_id !== freshSession.expected_old_drive_file_id) {
      const markRes = await db
        .prepare(
          `UPDATE upload_sessions
           SET status = 'failed'
           WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?`
        )
        .bind(freshSession.id, tenant.id, admin.id, nowIso)
        .run();

      if ((markRes.meta?.changes ?? 0) === 0) {
        const recheck = await db
          .prepare("SELECT * FROM upload_sessions WHERE id = ? AND tenant_id = ? AND user_id = ?")
          .bind(freshSession.id, tenant.id, admin.id)
          .first();
        if (recheck?.status === "completed") {
          return buildIdempotentFinalizeResponse(db, tenant.id, recheck);
        }
        if (recheck && isSessionExpired(recheck, nowMs)) {
          return jsonResponse(
            { error: "SESSION_EXPIRED", message: "Sesi upload telah kedaluwarsa." },
            410
          );
        }
      }

      await tryTrashIfUnreferenced(db, tenant.id, accessToken, driveFileId);

      if (!target) {
        return jsonResponse(
          {
            error: "TARGET_DELETED",
            message: "Bukti yang hendak diganti telah dihapus. Silakan unggah sebagai bukti baru.",
          },
          409
        );
      }
      return jsonResponse(
        {
          error: "TARGET_CHANGED",
          message: "Bukti ini telah diperbarui oleh proses lain. Muat ulang lalu ulangi penggantian.",
        },
        409
      );
    }
  }

  return jsonResponse(
    {
      error: "FINALIZE_CONFLICT",
      message: "Tidak dapat menyelesaikan unggahan karena konflik status. Silakan coba lagi.",
    },
    409
  );
}

/**
 * Lists evidence files for a tenant period.
 * Unauthenticated requests require public_preview = 1 and are restricted to the single active non-deleted period.
 */
export async function handleListEvidence(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const url = new URL(request.url);
  const requestedPeriodId = (url.searchParams.get("periodId") || "").trim();

  let user = null;
  if (typeof env?.SESSION_SECRET === "string" && env.SESSION_SECRET.length > 0) {
    try {
      user = await authenticateTenantUser(request, env, tenant);
    } catch {
      user = null;
    }
  }

  let period = null;
  if (!user) {
    if (tenant.public_preview !== 1) {
      throw new RepoError("UNAUTHORIZED", "Silakan login terlebih dahulu.", 401);
    }
    const activePeriod = await getActivePeriod(env.DB, tenant.id);
    if (!requestedPeriodId) {
      if (!activePeriod) {
        throw new RepoError("PERIOD_NOT_FOUND", "Periode aktif tidak ditemukan.", 404);
      }
      period = activePeriod;
    } else if (activePeriod && requestedPeriodId === activePeriod.id) {
      period = activePeriod;
    } else {
      const target = await getPeriod(env.DB, tenant.id, requestedPeriodId);
      if (!target) {
        throw new RepoError("PERIOD_NOT_FOUND", "Periode tidak ditemukan.", 404);
      }
      throw new RepoError(
        "UNAUTHORIZED",
        "Pratinjau publik hanya tersedia untuk periode aktif.",
        401
      );
    }
  } else {
    period = requestedPeriodId
      ? await getPeriod(env.DB, tenant.id, requestedPeriodId)
      : await getActivePeriod(env.DB, tenant.id);
    if (!period) {
      throw new RepoError("PERIOD_NOT_FOUND", "Periode tidak ditemukan.", 404);
    }
  }

  const isAdmin = user?.role === "admin";
  const columns = isAdmin
    ? EVIDENCE_ADMIN_COLUMNS
    : user
      ? `${EVIDENCE_BASE_COLUMNS}, uploaded_by_user_id`
      : EVIDENCE_BASE_COLUMNS;

  const res = await env.DB.prepare(
    `SELECT ${columns}
     FROM evidence_files
     WHERE tenant_id = ? AND period_id = ?
     ORDER BY indicator_code ASC, slot_key ASC, sort_order ASC, created_at ASC`
  )
    .bind(tenant.id, period.id)
    .all();

  const evidence = (res.results ?? []).map((row) =>
    sanitizeEvidenceRow(row, { includeAdminFields: isAdmin, includeUploader: Boolean(user) })
  );

  return jsonResponse({
    periodId: period.id,
    period: {
      id: period.id,
      label: period.label,
      year_label: period.year_label,
      pkkm_mode: period.pkkm_mode,
      is_active: period.is_active,
      is_locked: period.is_locked,
    },
    evidence,
  });
}

/**
 * Creates a server-controlled upload_sessions row and initiates a Google Drive resumable upload.
 */
export async function handleInitUpload(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const periodId = String(body.periodId ?? body.period_id ?? "").trim();
  const purpose = String(body.purpose ?? "").trim();
  const rawTargetId = String(body.targetEvidenceId ?? body.target_evidence_id ?? "").trim();
  const rawIndicatorCode = body.indicatorCode ?? body.indicator_code;
  const rawSlotKey = body.slotKey ?? body.slot_key;
  const rawDisplayName = body.displayName ?? body.display_name;
  const filename = sanitizeFilename(body.filename);
  const mimeType = normalizeMime(body.mimeType ?? body.mime_type);
  const fileSize = body.fileSize ?? body.file_size;

  if (!periodId) {
    throw new RepoError("INVALID_INPUT", "periodId wajib diisi.", 400);
  }
  if (purpose !== "create" && purpose !== "replace") {
    throw new RepoError("INVALID_INPUT", "purpose harus 'create' atau 'replace'.", 400);
  }
  if (!MIME_TO_EXT.has(mimeType)) {
    throw new RepoError("INVALID_MIME_TYPE", "Jenis berkas tidak didukung.", 400);
  }
  if (!Number.isInteger(fileSize) || fileSize <= 0) {
    throw new RepoError("INVALID_FILE_SIZE", "Ukuran berkas harus bilangan bulat > 0 byte.", 400);
  }
  if (fileSize > MAX_EVIDENCE_BYTES) {
    throw new RepoError("FILE_TOO_LARGE", "Ukuran berkas maksimal 50 MB.", 413);
  }

  const period = await getPeriod(env.DB, tenant.id, periodId);
  if (!period) {
    throw new RepoError("PERIOD_NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  if (period.is_locked === 1) {
    throw new RepoError(
      "PERIOD_LOCKED",
      "Periode terkunci dan berkas tidak dapat diunggah.",
      423
    );
  }

  let indicatorCode;
  let slotKey;
  let targetEvidenceId = null;
  let expectedOldDriveFileId = null;
  let displayName;

  if (purpose === "replace") {
    if (!rawTargetId) {
      throw new RepoError("INVALID_INPUT", "targetEvidenceId wajib diisi untuk replace.", 400);
    }
    const target = await env.DB.prepare(
      `SELECT id, indicator_code, slot_key, display_name, drive_file_id
       FROM evidence_files
       WHERE id = ? AND tenant_id = ? AND period_id = ?`
    )
      .bind(rawTargetId, tenant.id, period.id)
      .first();
    if (!target) {
      throw new RepoError("EVIDENCE_NOT_FOUND", "Bukti yang hendak diganti tidak ditemukan.", 404);
    }
    if (rawIndicatorCode !== undefined && String(rawIndicatorCode).trim() !== target.indicator_code) {
      throw new RepoError("INVALID_INPUT", "indicatorCode tidak cocok dengan bukti target.", 400);
    }
    if (rawSlotKey !== undefined && String(rawSlotKey).trim() !== target.slot_key) {
      throw new RepoError("INVALID_INPUT", "slotKey tidak cocok dengan bukti target.", 400);
    }
    targetEvidenceId = target.id;
    expectedOldDriveFileId = target.drive_file_id;
    indicatorCode = target.indicator_code;
    slotKey = target.slot_key;
    displayName = normalizeDisplayName(rawDisplayName, target.display_name);
  } else {
    const validated = validateIndicatorAndSlot(rawIndicatorCode, rawSlotKey, period.pkkm_mode);
    indicatorCode = validated.code;
    slotKey = validated.slot;
    const autoName = formatEvidenceDisplayName(filename) || filename;
    displayName = normalizeDisplayName(rawDisplayName, autoName);
  }

  let accessToken;
  let driveFolderId;
  let uploadUrl;
  const uploadSessionId = crypto.randomUUID();
  const rawOrigin = (request.headers.get("Origin") || "").trim();
  const origin = rawOrigin ? new URL(rawOrigin).origin : undefined;

  try {
    accessToken = await getTenantAccessToken(env.DB, env, tenant);
    driveFolderId = await ensureIndicatorFolderCached(
      env.DB,
      accessToken,
      tenant,
      period,
      indicatorCode
    );
    uploadUrl = await initResumableUpload({
      accessToken,
      folderId: driveFolderId,
      filename,
      mimeType,
      fileSize,
      origin,
      appProperties: {
        uploadSessionId,
        tenantId: tenant.id,
        periodId: period.id,
      },
    });
  } catch (err) {
    return mapGDriveError(err);
  }

  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + UPLOAD_SESSION_TTL_MS).toISOString();

  await env.DB.prepare(
    `INSERT INTO upload_sessions (
      id, tenant_id, period_id, user_id, purpose, target_evidence_id,
      expected_old_drive_file_id, result_evidence_id, indicator_code, slot_key,
      display_name, original_filename, mime_type, expected_size_bytes,
      drive_folder_id, drive_upload_url, status, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  )
    .bind(
      uploadSessionId,
      tenant.id,
      period.id,
      admin.id,
      purpose,
      targetEvidenceId,
      expectedOldDriveFileId,
      indicatorCode,
      slotKey,
      displayName,
      filename,
      mimeType,
      fileSize,
      driveFolderId,
      uploadUrl,
      expiresAt,
      createdAt
    )
    .run();

  return jsonResponse({ uploadSessionId, uploadUrl, expiresAt, displayName }, 201);
}

/**
 * SSRF-safe chunk upload proxy: reads drive_upload_url strictly from upload_sessions,
 * ignoring any client-supplied uploadUrl query param, header, or body field.
 */
export async function handleUploadChunk(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const url = new URL(request.url);
  const uploadSessionId = (
    url.searchParams.get("uploadSessionId") ||
    request.headers.get("X-Upload-Session-Id") ||
    ""
  ).trim();
  if (!uploadSessionId) {
    throw new RepoError("INVALID_INPUT", "uploadSessionId wajib diisi.", 400);
  }

  const contentRange = (request.headers.get("Content-Range") || "").trim();
  if (!CONTENT_RANGE_RE.test(contentRange)) {
    throw new RepoError("INVALID_CONTENT_RANGE", "Header Content-Range tidak valid.", 400);
  }

  const session = await env.DB.prepare(
    "SELECT * FROM upload_sessions WHERE id = ? AND tenant_id = ? AND user_id = ?"
  )
    .bind(uploadSessionId, tenant.id, admin.id)
    .first();
  if (!session) {
    throw new RepoError("SESSION_NOT_FOUND", "Sesi upload tidak ditemukan.", 404);
  }

  const nowMs = Date.now();
  if (isSessionExpired(session, nowMs)) {
    return jsonResponse(
      { error: "SESSION_EXPIRED", message: "Sesi upload telah kedaluwarsa. Silakan unggah ulang." },
      410
    );
  }
  if (session.status !== "pending") {
    return jsonResponse(
      { error: "SESSION_NOT_PENDING", message: "Sesi upload sudah tidak aktif." },
      409
    );
  }

  const period = await getPeriod(env.DB, tenant.id, session.period_id);
  if (!period || period.is_locked === 1) {
    return jsonResponse(
      { error: "PERIOD_LOCKED", message: "Periode terkunci atau sudah dihapus." },
      423
    );
  }

  const chunkBytes = await readRawBytesWithLimit(request, MAX_CHUNK_BYTES);

  try {
    const result = await proxyUploadChunk({
      uploadUrl: session.drive_upload_url,
      contentRange,
      chunkBytes,
      mimeType: session.mime_type,
    });
    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    return mapGDriveError(err);
  }
}

/**
 * Implements exact Steps A–F from spec §5.5 for idempotent, atomic, SSRF/IDOR-safe finalize.
 */
export async function handleFinalizeUpload(request, env, slug) {
  // Step A: Re-verify auth, tenant status, and active subscription.
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const uploadSessionId = String(body.uploadSessionId ?? body.upload_session_id ?? "").trim();
  const driveFileId = String(body.driveFileId ?? body.drive_file_id ?? "").trim();

  if (!uploadSessionId || !driveFileId) {
    throw new RepoError("INVALID_INPUT", "uploadSessionId dan driveFileId wajib diisi.", 400);
  }
  if (!DRIVE_FILE_ID_RE.test(driveFileId)) {
    throw new RepoError("INVALID_INPUT", "driveFileId tidak valid.", 400);
  }

  // Step B: Load session scoped to (id, tenant_id, user_id); early idempotent shortcut & expiry check.
  const session = await env.DB.prepare(
    "SELECT * FROM upload_sessions WHERE id = ? AND tenant_id = ? AND user_id = ?"
  )
    .bind(uploadSessionId, tenant.id, admin.id)
    .first();
  if (!session) {
    throw new RepoError("SESSION_NOT_FOUND", "Sesi upload tidak ditemukan.", 404);
  }
  if (session.status === "completed") {
    return buildIdempotentFinalizeResponse(env.DB, tenant.id, session);
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (isSessionExpired(session, nowMs)) {
    return jsonResponse(
      { error: "SESSION_EXPIRED", message: "Sesi upload telah kedaluwarsa. Silakan unggah ulang." },
      410
    );
  }
  if (session.status !== "pending") {
    return jsonResponse(
      { error: "SESSION_NOT_PENDING", message: "Sesi upload sudah tidak aktif." },
      409
    );
  }

  // Complete Step A period guard for pending sessions (leaves session pending without trashing).
  const period = await getPeriod(env.DB, tenant.id, session.period_id);
  if (!period || period.is_locked === 1) {
    return jsonResponse(
      { error: "PERIOD_LOCKED", message: "Periode terkunci atau sudah dihapus." },
      423
    );
  }

  // Step C: Verify file metadata in Google Drive FIRST before ANY Trash call.
  let accessToken;
  let meta;
  try {
    accessToken = await getTenantAccessToken(env.DB, env, tenant);
    meta = await getDriveFileMetadata(accessToken, driveFileId);
  } catch (err) {
    return mapGDriveError(err);
  }

  const metaSize = Number(meta.size);
  const metaMime = normalizeMime(meta.mimeType);
  const props = meta.appProperties || {};
  const isVerifiedOwner =
    props.uploadSessionId === session.id &&
    props.tenantId === tenant.id &&
    props.periodId === session.period_id &&
    Array.isArray(meta.parents) &&
    meta.parents.includes(session.drive_folder_id) &&
    meta.trashed === false;

  if (!isVerifiedOwner) {
    return jsonResponse(
      {
        error: "EVIDENCE_VERIFICATION_FAILED",
        message: "Metadata berkas Google Drive tidak cocok dengan sesi unggahan.",
      },
      403
    );
  }
  if (!Number.isInteger(metaSize) || metaSize <= 0 || metaSize > MAX_EVIDENCE_BYTES) {
    return jsonResponse(
      {
        error: "INVALID_FILE_SIZE",
        message: "Ukuran berkas Google Drive berada di luar batas yang diizinkan.",
      },
      400
    );
  }
  if (!MIME_TO_EXT.has(metaMime) || metaMime !== session.mime_type) {
    return jsonResponse(
      {
        error: "INVALID_MIME_TYPE",
        message: "Jenis berkas Google Drive tidak cocok dengan sesi unggahan.",
      },
      400
    );
  }

  // Step C (replace target check): safe to route to Failure Handling now that driveFileId is verified.
  if (session.purpose === "replace") {
    const target = await env.DB.prepare(
      `SELECT id, drive_file_id
       FROM evidence_files
       WHERE id = ? AND tenant_id = ? AND period_id = ?`
    )
      .bind(session.target_evidence_id, tenant.id, session.period_id)
      .first();
    if (!target || target.drive_file_id !== session.expected_old_drive_file_id) {
      return handleFinalizeFailure({
        db: env.DB,
        tenant,
        admin,
        session,
        accessToken,
        driveFileId,
      });
    }
  }

  // Step D: Grant anyone-reader permission only AFTER Steps A–C succeed.
  let permResult;
  try {
    permResult = await setAnyoneReaderPermission(accessToken, driveFileId);
  } catch (err) {
    return mapGDriveError(err);
  }
  if (!permResult.ok) {
    if (permResult.restrictedDomain) {
      return jsonResponse(
        {
          error: "GDRIVE_RESTRICTED_DOMAIN",
          restrictedDomain: true,
          message:
            "Akun Google Workspace membatasi berbagi tautan publik ('siapa saja yang memiliki link').",
        },
        403
      );
    }
    const status = permResult.status >= 400 && permResult.status < 600 ? permResult.status : 502;
    return jsonResponse(
      {
        error: "GDRIVE_PERMISSION_ERROR",
        message: "Gagal mengatur izin pratinjau berkas di Google Drive.",
      },
      status
    );
  }

  // Step E: Single atomic, idempotent, retry-safe D1 batch in exact order:
  //   1) conditional evidence write
  //   2) conditional audit_logs insert (while session is still pending)
  //   3) conditional upload_sessions flip to 'completed' with result_evidence_id
  // Capture a fresh timestamp after external Drive calls so mid-finalize expiry fails closed.
  const commitNowMs = Date.now();
  const commitNowIso = new Date(commitNowMs).toISOString();
  const evidenceId =
    session.purpose === "create" ? crypto.randomUUID() : session.target_evidence_id;
  const ext = MIME_TO_EXT.get(session.mime_type) || "OTHER";
  const ownerEmail = String(tenant.gdrive_email ?? "");
  const actorLabel = admin.display_name || admin.username;
  const auditAction = session.purpose === "create" ? "evidence.create" : "evidence.replace";
  const auditDetailsJson = JSON.stringify({
    uploadSessionId: session.id,
    indicatorCode: session.indicator_code,
    slotKey: session.slot_key,
    displayName: session.display_name,
    driveFileId,
    ...(session.purpose === "replace"
      ? { oldDriveFileId: session.expected_old_drive_file_id }
      : {}),
  });

  const evidenceStmt =
    session.purpose === "create"
      ? env.DB.prepare(
          `INSERT INTO evidence_files (
            id, tenant_id, period_id, indicator_code, slot_key, display_name,
            original_filename, mime_type, ext, file_size_bytes, drive_file_id,
            drive_folder_id, owner_gdrive_email, copied_from_evidence_id,
            sort_order, uploaded_by_user_id, created_at, updated_at
          )
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL,
                 COALESCE((
                   SELECT MAX(sort_order) + 1
                   FROM evidence_files
                   WHERE tenant_id = ? AND period_id = ? AND indicator_code = ? AND slot_key = ?
                 ), 0),
                 ?, ?, ?
          WHERE EXISTS (
            SELECT 1 FROM upload_sessions
            WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?
          )
          AND EXISTS (
            SELECT 1 FROM assessment_periods
            WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0
          )`
        ).bind(
          evidenceId,
          tenant.id,
          session.period_id,
          session.indicator_code,
          session.slot_key,
          session.display_name,
          session.original_filename,
          session.mime_type,
          ext,
          metaSize,
          driveFileId,
          session.drive_folder_id,
          ownerEmail,
          tenant.id,
          session.period_id,
          session.indicator_code,
          session.slot_key,
          admin.id,
          commitNowIso,
          commitNowIso,
          session.id,
          tenant.id,
          admin.id,
          commitNowIso,
          tenant.id,
          session.period_id
        )
      : env.DB.prepare(
          `UPDATE evidence_files
           SET display_name = ?,
               original_filename = ?,
               mime_type = ?,
               ext = ?,
               file_size_bytes = ?,
               drive_file_id = ?,
               drive_folder_id = ?,
               owner_gdrive_email = ?,
               uploaded_by_user_id = ?,
               updated_at = ?
           WHERE id = ?
             AND tenant_id = ?
             AND period_id = ?
             AND drive_file_id = ?
             AND EXISTS (
               SELECT 1 FROM upload_sessions
               WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?
             )
             AND EXISTS (
               SELECT 1 FROM assessment_periods
               WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0
             )`
        ).bind(
          session.display_name,
          session.original_filename,
          session.mime_type,
          ext,
          metaSize,
          driveFileId,
          session.drive_folder_id,
          ownerEmail,
          admin.id,
          commitNowIso,
          session.target_evidence_id,
          tenant.id,
          session.period_id,
          session.expected_old_drive_file_id,
          session.id,
          tenant.id,
          admin.id,
          commitNowIso,
          tenant.id,
          session.period_id
        );

  const auditStmt = env.DB.prepare(
    `INSERT INTO audit_logs (
      id, tenant_id, period_id, actor_kind, actor_id, actor_label,
      action, target_type, target_id, details_json, created_at
    )
    SELECT ?, ?, ?, 'tenant_user', ?, ?, ?, 'evidence', ?, ?, ?
    WHERE EXISTS (
      SELECT 1 FROM upload_sessions
      WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?
    )
    AND EXISTS (
      SELECT 1 FROM evidence_files
      WHERE id = ? AND tenant_id = ? AND period_id = ? AND drive_file_id = ?
    )`
  ).bind(
    crypto.randomUUID(),
    tenant.id,
    session.period_id,
    admin.id,
    actorLabel,
    auditAction,
    evidenceId,
    auditDetailsJson,
    commitNowIso,
    session.id,
    tenant.id,
    admin.id,
    commitNowIso,
    evidenceId,
    tenant.id,
    session.period_id,
    driveFileId
  );

  const completeSessionStmt = env.DB.prepare(
    `UPDATE upload_sessions
     SET status = 'completed',
         result_evidence_id = ?
     WHERE id = ?
       AND tenant_id = ?
       AND user_id = ?
       AND status = 'pending'
       AND expires_at > ?
       AND EXISTS (
         SELECT 1 FROM evidence_files
         WHERE id = ? AND tenant_id = ? AND period_id = ? AND drive_file_id = ?
       )`
  ).bind(
    evidenceId,
    session.id,
    tenant.id,
    admin.id,
    commitNowIso,
    evidenceId,
    tenant.id,
    session.period_id,
    driveFileId
  );

  const batchResults = await env.DB.batch([evidenceStmt, auditStmt, completeSessionStmt]);
  if ((batchResults[0]?.meta?.changes ?? 0) === 0) {
    return handleFinalizeFailure({
      db: env.DB,
      tenant,
      admin,
      session,
      accessToken,
      driveFileId,
    });
  }

  // Step F: Post-commit ref-count Trash for non-idempotent replace success only.
  let oldFileTrashed = false;
  if (
    session.purpose === "replace" &&
    session.expected_old_drive_file_id &&
    session.expected_old_drive_file_id !== driveFileId
  ) {
    const trashOutcome = await tryTrashIfUnreferenced(
      env.DB,
      tenant.id,
      accessToken,
      session.expected_old_drive_file_id
    );
    oldFileTrashed = trashOutcome.trashed;
  }

  const savedRow = await fetchEvidenceById(env.DB, tenant.id, evidenceId);
  return jsonResponse({
    ok: true,
    idempotent: false,
    evidence: sanitizeEvidenceRow(savedRow, { includeAdminFields: true }),
    ...(session.purpose === "replace" ? { oldFileTrashed } : {}),
  });
}

/**
 * Renames an evidence file's display_name in D1 and best-effort in Drive when owned by current Google email.
 */
export async function handleRenameEvidence(request, env, slug, evidenceId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const rawDisplayName = body.displayName ?? body.display_name;
  const displayName = normalizeDisplayName(rawDisplayName, "");

  const existing = await fetchEvidenceById(env.DB, tenant.id, evidenceId);
  if (!existing) {
    throw new RepoError("EVIDENCE_NOT_FOUND", "Bukti tidak ditemukan.", 404);
  }

  const period = await getPeriod(env.DB, tenant.id, existing.period_id);
  if (!period) {
    throw new RepoError("PERIOD_NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  if (period.is_locked === 1) {
    throw new RepoError(
      "PERIOD_LOCKED",
      "Periode terkunci dan nama bukti tidak dapat diubah.",
      423
    );
  }

  const nowIso = new Date().toISOString();
  const auditDetailsJson = JSON.stringify({
    oldDisplayName: existing.display_name,
    newDisplayName: displayName,
    driveFileId: existing.drive_file_id,
  });

  const batchResults = await env.DB.batch([
    env.DB.prepare(
      `UPDATE evidence_files
       SET display_name = ?, updated_at = ?
       WHERE id = ?
         AND tenant_id = ?
         AND period_id = ?
         AND EXISTS (
           SELECT 1 FROM assessment_periods
           WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0
         )`
    ).bind(displayName, nowIso, existing.id, tenant.id, existing.period_id, tenant.id, existing.period_id),
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, tenant_id, period_id, actor_kind, actor_id, actor_label,
        action, target_type, target_id, details_json, created_at
      )
      SELECT ?, ?, ?, 'tenant_user', ?, ?, 'evidence.rename', 'evidence', ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM assessment_periods
        WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0
      )
      AND EXISTS (
        SELECT 1 FROM evidence_files
        WHERE id = ? AND tenant_id = ? AND updated_at = ?
      )`
    ).bind(
      crypto.randomUUID(),
      tenant.id,
      existing.period_id,
      admin.id,
      admin.display_name || admin.username,
      existing.id,
      auditDetailsJson,
      nowIso,
      tenant.id,
      existing.period_id,
      existing.id,
      tenant.id,
      nowIso
    ),
  ]);

  if ((batchResults[0]?.meta?.changes ?? 0) === 0) {
    const freshPeriod = await getPeriod(env.DB, tenant.id, existing.period_id);
    if (!freshPeriod) {
      throw new RepoError("PERIOD_NOT_FOUND", "Periode tidak ditemukan.", 404);
    }
    if (freshPeriod.is_locked === 1) {
      throw new RepoError(
        "PERIOD_LOCKED",
        "Periode terkunci dan nama bukti tidak dapat diubah.",
        423
      );
    }
    throw new RepoError("EVIDENCE_NOT_FOUND", "Bukti tidak ditemukan.", 404);
  }

  let driveRenamed = false;
  let driveNote = "";
  const isDriveConnected =
    tenant.gdrive_status === "connected" && Boolean(tenant.gdrive_refresh_token_enc);
  const canRenameInDrive =
    isDriveConnected &&
    (!existing.owner_gdrive_email ||
      emailsMatch(existing.owner_gdrive_email, tenant.gdrive_email));

  if (canRenameInDrive) {
    try {
      const accessToken = await getTenantAccessToken(env.DB, env, tenant);
      await renameDriveFile(accessToken, existing.drive_file_id, displayName);
      driveRenamed = true;
    } catch (err) {
      driveNote =
        err instanceof GDriveError
          ? err.message
          : "Nama diperbarui di portal, namun gagal diperbarui di Google Drive.";
    }
  } else if (isDriveConnected && existing.owner_gdrive_email) {
    driveNote =
      "Nama diperbarui di portal; berkas berada pada akun Google sebelumnya sehingga nama di Drive tidak diubah.";
  }

  const updated = await fetchEvidenceById(env.DB, tenant.id, existing.id);
  return jsonResponse({
    ok: true,
    evidence: sanitizeEvidenceRow(updated, { includeAdminFields: true }),
    driveRenamed,
    ...(driveNote ? { driveNote } : {}),
  });
}

/**
 * Deletes an evidence row from D1 and moves its Drive file to Trash ONLY when tenant ref-count === 0.
 */
export async function handleDeleteEvidence(request, env, slug, evidenceId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const existing = await fetchEvidenceById(env.DB, tenant.id, evidenceId);
  if (!existing) {
    throw new RepoError("EVIDENCE_NOT_FOUND", "Bukti tidak ditemukan.", 404);
  }

  const period = await getPeriod(env.DB, tenant.id, existing.period_id);
  if (!period) {
    throw new RepoError("PERIOD_NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  if (period.is_locked === 1) {
    throw new RepoError("PERIOD_LOCKED", "Periode terkunci dan bukti tidak dapat dihapus.", 423);
  }

  const nowIso = new Date().toISOString();
  const auditDetailsJson = JSON.stringify({
    indicatorCode: existing.indicator_code,
    slotKey: existing.slot_key,
    displayName: existing.display_name,
    driveFileId: existing.drive_file_id,
  });

  // Audit BEFORE delete so EXISTS(evidence_files) holds iff row exists and period is unlocked.
  const batchResults = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, tenant_id, period_id, actor_kind, actor_id, actor_label,
        action, target_type, target_id, details_json, created_at
      )
      SELECT ?, ?, ?, 'tenant_user', ?, ?, 'evidence.delete', 'evidence', ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM evidence_files
        WHERE id = ? AND tenant_id = ? AND period_id = ?
      )
      AND EXISTS (
        SELECT 1 FROM assessment_periods
        WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0
      )`
    ).bind(
      crypto.randomUUID(),
      tenant.id,
      existing.period_id,
      admin.id,
      admin.display_name || admin.username,
      existing.id,
      auditDetailsJson,
      nowIso,
      existing.id,
      tenant.id,
      existing.period_id,
      tenant.id,
      existing.period_id
    ),
    env.DB.prepare(
      `DELETE FROM evidence_files
       WHERE id = ?
         AND tenant_id = ?
         AND period_id = ?
         AND EXISTS (
           SELECT 1 FROM assessment_periods
           WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0
         )`
    ).bind(existing.id, tenant.id, existing.period_id, tenant.id, existing.period_id),
  ]);

  if ((batchResults[1]?.meta?.changes ?? 0) === 0) {
    const freshPeriod = await getPeriod(env.DB, tenant.id, existing.period_id);
    if (!freshPeriod) {
      throw new RepoError("PERIOD_NOT_FOUND", "Periode tidak ditemukan.", 404);
    }
    if (freshPeriod.is_locked === 1) {
      throw new RepoError(
        "PERIOD_LOCKED",
        "Periode terkunci dan bukti tidak dapat dihapus.",
        423
      );
    }
    throw new RepoError("EVIDENCE_NOT_FOUND", "Bukti tidak ditemukan.", 404);
  }

  const remainingRefs = await countDriveFileRefs(env.DB, tenant.id, existing.drive_file_id);
  let driveTrashed = false;
  let driveNote = "";

  if (remainingRefs > 0) {
    driveNote =
      "Berkas masih dirujuk oleh periode lain sehingga tidak dipindahkan ke Sampah Google Drive.";
  } else if (tenant.gdrive_status !== "connected" || !tenant.gdrive_refresh_token_enc) {
    driveNote =
      "Bukti dilepas dari portal; Google Drive tidak terhubung sehingga berkas tetap berada di Drive.";
  } else if (
    existing.owner_gdrive_email &&
    !emailsMatch(existing.owner_gdrive_email, tenant.gdrive_email)
  ) {
    driveNote =
      "Bukti dilepas dari portal; berkas berada pada akun Google sebelumnya sehingga tetap berada di Drive.";
  } else {
    try {
      const accessToken = await getTenantAccessToken(env.DB, env, tenant);
      const trashRes = await trashDriveFile(accessToken, existing.drive_file_id);
      if (trashRes.trashed) {
        driveTrashed = true;
      } else if (trashRes.status === 404 || trashRes.status === 403) {
        driveNote =
          "Bukti dilepas dari portal; berkas tidak ditemukan atau akses ditolak di Google Drive.";
      } else {
        driveNote =
          "Bukti dilepas dari portal; gagal memindahkan berkas ke Sampah Google Drive.";
      }
    } catch {
      driveNote = "Bukti dilepas dari portal; gagal menghubungi Google Drive.";
    }
  }

  return jsonResponse({
    ok: true,
    deletedId: existing.id,
    remainingRefs,
    driveTrashed,
    ...(driveNote ? { driveNote } : {}),
  });
}

/**
 * Hourly scheduled maintenance:
 * 1) Reclaims orphaned Drive files for expired pending upload_sessions BEFORE flipping status = 'expired'
 *    so transient Drive 5xx/network errors stay pending and retry on the next tick.
 * 2) Purges finished/expired/failed upload_sessions older than 7 days, expired oauth_states,
 *    and stale login_rate_limits rows.
 */
export async function runScheduledCleanup(env, nowIso = new Date().toISOString()) {
  const nowMs = Date.parse(nowIso);
  const sevenDaysAgoIso = new Date(nowMs - SESSION_RETENTION_MS).toISOString();
  const staleRateWindowMs = nowMs - RATE_LIMIT_WINDOW_MS;

  const expiredRes = await env.DB.prepare(
    `SELECT us.id, us.tenant_id, us.expires_at,
            t.gdrive_status, t.gdrive_email, t.gdrive_refresh_token_enc
     FROM upload_sessions us
     JOIN tenants t ON t.id = us.tenant_id
     WHERE us.status = 'pending' AND us.expires_at <= ?
     ORDER BY us.expires_at ASC
     LIMIT ?`
  )
    .bind(nowIso, CLEANUP_BATCH_LIMIT)
    .all();

  const tokenCache = new Map();
  let expiredCount = 0;
  let retriedCount = 0;
  let trashedCount = 0;

  for (const row of expiredRes.results ?? []) {
    let shouldMarkExpired = false;
    const isConnected =
      row.gdrive_status === "connected" && Boolean(row.gdrive_refresh_token_enc);

    if (!isConnected) {
      shouldMarkExpired = true;
    } else {
      try {
        let tokenEntry = tokenCache.get(row.tenant_id);
        if (!tokenEntry) {
          try {
            const accessToken = await getTenantAccessToken(env.DB, env, {
              id: row.tenant_id,
              gdrive_refresh_token_enc: row.gdrive_refresh_token_enc,
            });
            tokenEntry = { accessToken, terminal: false };
          } catch (tokenErr) {
            if (
              tokenErr instanceof GDriveError &&
              (tokenErr.code === "GDRIVE_INVALID_GRANT" ||
                tokenErr.code === "GDRIVE_NOT_CONNECTED")
            ) {
              tokenEntry = { accessToken: null, terminal: true };
            } else {
              throw tokenErr;
            }
          }
          tokenCache.set(row.tenant_id, tokenEntry);
        }

        if (tokenEntry.terminal || !tokenEntry.accessToken) {
          shouldMarkExpired = true;
        } else {
          const orphan = await findFileByUploadSessionId(
            tokenEntry.accessToken,
            row.id,
            row.tenant_id
          );
          if (!orphan) {
            shouldMarkExpired = true;
          } else {
            const refCount = await countDriveFileRefs(env.DB, row.tenant_id, orphan.id);
            if (refCount > 0) {
              shouldMarkExpired = true;
            } else {
              const trashRes = await trashDriveFile(tokenEntry.accessToken, orphan.id);
              if (trashRes.trashed || trashRes.status === 404) {
                if (trashRes.trashed) trashedCount += 1;
                shouldMarkExpired = true;
              } else if (trashRes.status === 403) {
                console.error(
                  JSON.stringify({
                    event: "scheduled_session_cleanup_forbidden",
                    tenantId: row.tenant_id,
                    sessionId: row.id,
                    driveFileId: orphan.id,
                    status: 403,
                  })
                );
                shouldMarkExpired = true;
              }
            }
          }
        }
      } catch (err) {
        console.error(
          JSON.stringify({
            event: "scheduled_session_cleanup_retry",
            tenantId: row.tenant_id,
            sessionId: row.id,
            message: String(err?.message ?? err),
          })
        );
        shouldMarkExpired = false;
      }
    }

    if (shouldMarkExpired) {
      const upd = await env.DB.prepare(
        "UPDATE upload_sessions SET status = 'expired' WHERE id = ? AND status = 'pending' AND expires_at <= ?"
      )
        .bind(row.id, nowIso)
        .run();
      if ((upd.meta?.changes ?? 0) > 0) {
        expiredCount += 1;
      }
    } else {
      retriedCount += 1;
    }
  }

  const purgeResults = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM upload_sessions
       WHERE status IN ('completed', 'expired', 'failed')
         AND expires_at < ?`
    ).bind(sevenDaysAgoIso),
    env.DB.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").bind(nowIso),
    env.DB.prepare(
      "DELETE FROM login_rate_limits WHERE locked_until < ? AND window_started_at < ?"
    ).bind(nowMs, staleRateWindowMs),
  ]);

  return {
    expiredCount,
    retriedCount,
    trashedCount,
    purgedSessions: purgeResults[0]?.meta?.changes ?? 0,
    purgedOauthStates: purgeResults[1]?.meta?.changes ?? 0,
    purgedRateLimits: purgeResults[2]?.meta?.changes ?? 0,
  };
}
