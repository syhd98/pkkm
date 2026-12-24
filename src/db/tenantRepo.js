import { hashPassword } from "../lib/auth.js";
import { isValidSlug, validatePasswordStrength } from "../lib/http.js";
import { TEMPLATE_VERSION } from "../../public/js/shared/templateIndex.js";

const ALLOWED_STATUSES = new Set(["active", "suspended"]);
const ALLOWED_MODES = new Set(["tahunan", "4_tahunan"]);
const ALLOWED_ACTOR_KINDS = new Set(["super_admin", "tenant_user"]);
const ALLOWED_LOGO_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_LOGO_BYTES = 512 * 1024;

const LOGO_COLUMNS = Object.freeze({
  school_logo: Object.freeze({
    tenantCol: "current_school_logo_asset_id",
    periodCol: "school_logo_asset_id",
  }),
  pkkm_logo: Object.freeze({
    tenantCol: "current_pkkm_logo_asset_id",
    periodCol: "pkkm_logo_asset_id",
  }),
});

const PERIOD_PATCH_FIELDS = new Set([
  "label",
  "year_label",
  "academic_year",
  "pkkm_mode",
  "city_date_default",
  "madrasah_name_snapshot",
  "level_snapshot",
  "npsn_snapshot",
  "nsm_snapshot",
  "headmaster_name_snapshot",
  "headmaster_nip_snapshot",
  "accreditation_badge_snapshot",
  "address_footer_snapshot",
  "school_logo_asset_id",
  "pkkm_logo_asset_id",
  "sort_order",
  "is_locked",
]);

const SAFE_USER_COLUMNS =
  "id, tenant_id, username, display_name, role, default_nama_penilai, default_nip, session_version, is_active, created_at, updated_at";

export class RepoError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "RepoError";
    this.code = code;
    this.status = status;
  }
}

function requireNonEmptyString(val, fieldName, code = "INVALID_INPUT") {
  if (typeof val !== "string" || !val.trim()) {
    throw new RepoError(code, `${fieldName} wajib diisi.`, 400);
  }
  return val.trim();
}

function normalizeOptionalString(val) {
  return typeof val === "string" ? val.trim() : "";
}

function normalizeBytes(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  throw new RepoError("INVALID_INPUT", "Data berkas logo harus berupa bytes.", 400);
}

function toUint8Array(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) return new Uint8Array(data);
  return new Uint8Array(0);
}

function sanitizeUser(row) {
  if (!row) return null;
  const { password_salt: _salt, password_hash: _hash, ...safe } = row;
  return safe;
}

function normalizeMode(mode) {
  const value = mode ?? "tahunan";
  if (!ALLOWED_MODES.has(value)) {
    throw new RepoError("INVALID_INPUT", "Mode PKKM harus 'tahunan' atau '4_tahunan'.", 400);
  }
  return value;
}

function normalizeBinaryFlag(val, fieldName) {
  if (val === true || val === 1) return 1;
  if (val === false || val === 0) return 0;
  throw new RepoError("INVALID_INPUT", `${fieldName} harus bernilai 0, 1, atau boolean.`, 400);
}

export async function getTenantBySlug(db, slug) {
  const clean = typeof slug === "string" ? slug.trim().toLowerCase() : "";
  if (!clean) return null;
  const row = await db.prepare("SELECT * FROM tenants WHERE slug = ?").bind(clean).first();
  return row ?? null;
}

export async function getTenantById(db, tenantId) {
  if (typeof tenantId !== "string" || !tenantId) return null;
  const row = await db.prepare("SELECT * FROM tenants WHERE id = ?").bind(tenantId).first();
  return row ?? null;
}

export function isSubscriptionExpired(tenant, nowIso = new Date().toISOString()) {
  const until = tenant?.subscription_until;
  if (typeof until !== "string" || !until.trim()) return false;
  const untilMs = Date.parse(until);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(untilMs) || !Number.isFinite(nowMs)) return false;
  return untilMs < nowMs;
}

/**
 * Atomically creates a tenant, its initial active assessment period with full identity snapshots,
 * its initial admin user, and an optional assessor user in a single D1 batch.
 */
export async function createTenantWithInitialPeriodAndAdmin(db, input) {
  if (!input || typeof input !== "object") {
    throw new RepoError("INVALID_INPUT", "Data pembuatan tenant tidak valid.", 400);
  }

  const slug = typeof input.slug === "string" ? input.slug.trim().toLowerCase() : "";
  if (!isValidSlug(slug)) {
    throw new RepoError("INVALID_SLUG", "Slug madrasah tidak valid atau dicadangkan.", 400);
  }

  const name = requireNonEmptyString(input.name, "Nama madrasah");
  const status = input.status ?? "active";
  if (!ALLOWED_STATUSES.has(status)) {
    throw new RepoError("INVALID_INPUT", "Status tenant tidak valid.", 400);
  }

  if (!input.period || typeof input.period !== "object") {
    throw new RepoError("INVALID_INPUT", "Data periode awal wajib diisi.", 400);
  }
  const periodLabel = requireNonEmptyString(input.period.label, "Label periode");
  const yearLabel = requireNonEmptyString(input.period.yearLabel, "Tahun periode");
  const pkkmMode = normalizeMode(input.period.pkkmMode);
  const academicYear = normalizeOptionalString(input.period.academicYear);
  const cityDateDefault = normalizeOptionalString(input.period.cityDateDefault);
  const templateVersion = normalizeOptionalString(input.period.templateVersion) || TEMPLATE_VERSION;

  if (!input.admin || typeof input.admin !== "object") {
    throw new RepoError("INVALID_INPUT", "Data akun admin awal wajib diisi.", 400);
  }
  const adminUsername = requireNonEmptyString(input.admin.username, "Username admin").toLowerCase();
  const adminDisplayName = requireNonEmptyString(input.admin.displayName, "Nama tampilan admin");
  const adminPwCheck = validatePasswordStrength(input.admin.password, "admin");
  if (!adminPwCheck.ok) {
    throw new RepoError("WEAK_PASSWORD", adminPwCheck.error, 400);
  }

  let assessorSpec = null;
  if (input.assessor) {
    const username = requireNonEmptyString(input.assessor.username, "Username asesor").toLowerCase();
    if (username === adminUsername) {
      throw new RepoError("INVALID_INPUT", "Username asesor tidak boleh sama dengan admin.", 400);
    }
    const displayName = requireNonEmptyString(input.assessor.displayName, "Nama tampilan asesor");
    const pwCheck = validatePasswordStrength(input.assessor.password, "assessor");
    if (!pwCheck.ok) {
      throw new RepoError("WEAK_PASSWORD", pwCheck.error, 400);
    }
    assessorSpec = {
      id: crypto.randomUUID(),
      username,
      displayName,
      password: input.assessor.password,
      defaultNamaPenilai: normalizeOptionalString(input.assessor.defaultNamaPenilai),
      defaultNip: normalizeOptionalString(input.assessor.defaultNip),
    };
  }

  const level = normalizeOptionalString(input.level);
  const npsn = normalizeOptionalString(input.npsn);
  const nsm = normalizeOptionalString(input.nsm);
  const headmasterName = normalizeOptionalString(input.headmasterName);
  const headmasterNip = normalizeOptionalString(input.headmasterNip);
  const accreditationBadge = normalizeOptionalString(input.accreditationBadge);
  const addressFooter = normalizeOptionalString(input.addressFooter);
  const publicPreview = input.publicPreview === true || input.publicPreview === 1 ? 1 : 0;
  const referenceLinksJson =
    typeof input.referenceLinksJson === "string" && input.referenceLinksJson.trim()
      ? input.referenceLinksJson
      : "[]";
  const subscriptionUntil =
    typeof input.subscriptionUntil === "string" && input.subscriptionUntil.trim()
      ? input.subscriptionUntil.trim()
      : null;

  const tenantId = input.id || crypto.randomUUID();
  const periodId = crypto.randomUUID();
  const adminId = crypto.randomUUID();
  const now = new Date().toISOString();

  const adminHashed = await hashPassword(input.admin.password);
  const assessorHashed = assessorSpec ? await hashPassword(assessorSpec.password) : null;

  const statements = [
    db
      .prepare(
        `INSERT INTO tenants (
          id, slug, name, level, npsn, nsm, headmaster_name, headmaster_nip,
          accreditation_badge, address_footer, public_preview, reference_links_json,
          status, subscription_until, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        tenantId,
        slug,
        name,
        level,
        npsn,
        nsm,
        headmasterName,
        headmasterNip,
        accreditationBadge,
        addressFooter,
        publicPreview,
        referenceLinksJson,
        status,
        subscriptionUntil,
        now,
        now
      ),
    db
      .prepare(
        `INSERT INTO assessment_periods (
          id, tenant_id, template_version, label, year_label, academic_year,
          pkkm_mode, city_date_default, madrasah_name_snapshot, level_snapshot,
          npsn_snapshot, nsm_snapshot, headmaster_name_snapshot, headmaster_nip_snapshot,
          accreditation_badge_snapshot, address_footer_snapshot,
          school_logo_asset_id, pkkm_logo_asset_id, is_active, is_locked, sort_order,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, 0, 0, ?, ?)`
      )
      .bind(
        periodId,
        tenantId,
        templateVersion,
        periodLabel,
        yearLabel,
        academicYear,
        pkkmMode,
        cityDateDefault,
        name,
        level,
        npsn,
        nsm,
        headmasterName,
        headmasterNip,
        accreditationBadge,
        addressFooter,
        now,
        now
      ),
    db
      .prepare(
        `INSERT INTO users (
          id, tenant_id, username, display_name, role,
          default_nama_penilai, default_nip, password_salt, password_hash,
          session_version, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'admin', ?, ?, ?, ?, 1, 1, ?, ?)`
      )
      .bind(
        adminId,
        tenantId,
        adminUsername,
        adminDisplayName,
        normalizeOptionalString(input.admin.defaultNamaPenilai),
        normalizeOptionalString(input.admin.defaultNip),
        adminHashed.salt,
        adminHashed.hash,
        now,
        now
      ),
  ];

  if (assessorSpec && assessorHashed) {
    statements.push(
      db
        .prepare(
          `INSERT INTO users (
            id, tenant_id, username, display_name, role,
            default_nama_penilai, default_nip, password_salt, password_hash,
            session_version, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'assessor', ?, ?, ?, ?, 1, 1, ?, ?)`
        )
        .bind(
          assessorSpec.id,
          tenantId,
          assessorSpec.username,
          assessorSpec.displayName,
          assessorSpec.defaultNamaPenilai,
          assessorSpec.defaultNip,
          assessorHashed.salt,
          assessorHashed.hash,
          now,
          now
        )
    );
  }

  try {
    await db.batch(statements);
  } catch (err) {
    if (String(err?.message ?? "").includes("tenants.slug")) {
      throw new RepoError("SLUG_EXISTS", "Slug madrasah sudah digunakan.", 409);
    }
    throw err;
  }

  const [tenant, period, adminRow, assessorRow] = await Promise.all([
    getTenantById(db, tenantId),
    getPeriod(db, tenantId, periodId),
    getUserById(db, tenantId, adminId),
    assessorSpec ? getUserById(db, tenantId, assessorSpec.id) : Promise.resolve(null),
  ]);

  return {
    tenant,
    period,
    admin: sanitizeUser(adminRow),
    assessor: sanitizeUser(assessorRow),
  };
}

/**
 * Permanently deletes a tenant and all associated records in one atomic D1 batch
 * following the exact FK dependency order in spec §5.2 (keeping ON DELETE RESTRICT intact).
 */
export async function deleteTenantPermanently(db, tenantId, superActor) {
  const tenant = await getTenantById(db, tenantId);
  if (!tenant) {
    throw new RepoError("NOT_FOUND", "Tenant tidak ditemukan.", 404);
  }

  const now = new Date().toISOString();
  const auditId = crypto.randomUUID();
  const actorId = String(superActor?.id ?? superActor?.sub ?? "system");
  const actorLabel = String(
    superActor?.displayName ?? superActor?.display_name ?? superActor?.username ?? "Super Admin"
  );
  const detailsJson = JSON.stringify({
    slug: tenant.slug,
    name: tenant.name,
    deletedTenantId: tenant.id,
  });

  const results = await db.batch([
    // 1. Ephemeral/auxiliary tables + tenant audit logs + global deletion audit row
    db.prepare("DELETE FROM upload_sessions WHERE tenant_id = ?").bind(tenant.id),
    db.prepare("DELETE FROM oauth_states WHERE tenant_id = ?").bind(tenant.id),
    db.prepare("DELETE FROM tenant_drive_folders WHERE tenant_id = ?").bind(tenant.id),
    db.prepare("DELETE FROM audit_logs WHERE tenant_id = ?").bind(tenant.id),
    db
      .prepare(
        `INSERT INTO audit_logs (
          id, tenant_id, period_id, actor_kind, actor_id, actor_label,
          action, target_type, target_id, details_json, created_at
        )
        SELECT ?, NULL, NULL, 'super_admin', ?, ?, 'tenant.delete_permanent', 'tenant', id, ?, ?
        FROM tenants
        WHERE id = ?`
      )
      .bind(auditId, actorId, actorLabel, detailsJson, now, tenant.id),
    // 2. Period & user child tables (ON DELETE RESTRICT)
    db.prepare("DELETE FROM evidence_files WHERE tenant_id = ?").bind(tenant.id),
    db.prepare("DELETE FROM indicator_scores WHERE tenant_id = ?").bind(tenant.id),
    db.prepare("DELETE FROM indicator_notes WHERE tenant_id = ?").bind(tenant.id),
    db.prepare("DELETE FROM period_assessors WHERE tenant_id = ?").bind(tenant.id),
    // 3. Periods (releasing logo FKs) & users
    db.prepare("DELETE FROM assessment_periods WHERE tenant_id = ?").bind(tenant.id),
    db.prepare("DELETE FROM users WHERE tenant_id = ?").bind(tenant.id),
    // 4. Null current logo pointers, delete assets, delete tenant
    db
      .prepare(
        `UPDATE tenants
         SET current_school_logo_asset_id = NULL,
             current_pkkm_logo_asset_id = NULL,
             updated_at = ?
         WHERE id = ?`
      )
      .bind(now, tenant.id),
    db.prepare("DELETE FROM tenant_assets WHERE tenant_id = ?").bind(tenant.id),
    db.prepare("DELETE FROM tenants WHERE id = ?").bind(tenant.id),
  ]);

  if ((results[results.length - 1]?.meta?.changes ?? 0) === 0) {
    throw new RepoError("NOT_FOUND", "Tenant tidak ditemukan.", 404);
  }

  return { deleted: true, tenantId: tenant.id, slug: tenant.slug, auditId };
}

/**
 * Inserts a new immutable versioned logo row, updates tenants.current_*_logo_asset_id,
 * and updates the active period's logo FK iff applyToActivePeriod is true and it is unlocked.
 */
export async function saveTenantLogo(
  db,
  tenantId,
  assetKey,
  mimeType,
  bytes,
  applyToActivePeriod = true
) {
  const cols = Object.hasOwn(LOGO_COLUMNS, assetKey) ? LOGO_COLUMNS[assetKey] : null;
  if (!cols) {
    throw new RepoError("INVALID_ASSET_KEY", "Jenis logo tidak valid.", 400);
  }
  if (!ALLOWED_LOGO_MIMES.has(mimeType)) {
    throw new RepoError("INVALID_MIME_TYPE", "Format logo harus PNG, JPEG, atau WEBP.", 400);
  }

  const dataBytes = normalizeBytes(bytes);
  if (dataBytes.byteLength === 0) {
    throw new RepoError("INVALID_INPUT", "Berkas logo kosong.", 400);
  }
  if (dataBytes.byteLength > MAX_LOGO_BYTES) {
    throw new RepoError("ASSET_TOO_LARGE", "Ukuran logo maksimal 512 KB.", 413);
  }

  const tenant = await getTenantById(db, tenantId);
  if (!tenant) {
    throw new RepoError("NOT_FOUND", "Tenant tidak ditemukan.", 404);
  }

  const assetId = crypto.randomUUID();
  const now = new Date().toISOString();

  const statements = [
    db
      .prepare(
        `INSERT INTO tenant_assets (id, tenant_id, asset_key, mime_type, data, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(assetId, tenantId, assetKey, mimeType, dataBytes, now),
    db
      .prepare(`UPDATE tenants SET ${cols.tenantCol} = ?, updated_at = ? WHERE id = ?`)
      .bind(assetId, now, tenantId),
  ];

  if (applyToActivePeriod) {
    statements.push(
      db
        .prepare(
          `UPDATE assessment_periods
           SET ${cols.periodCol} = ?, updated_at = ?
           WHERE tenant_id = ? AND is_active = 1 AND deleted_at IS NULL AND is_locked = 0`
        )
        .bind(assetId, now, tenantId)
    );
  }

  const results = await db.batch(statements);
  const appliedToActivePeriod = Boolean(
    applyToActivePeriod && (results[2]?.meta?.changes ?? 0) > 0
  );

  return {
    id: assetId,
    tenant_id: tenantId,
    asset_key: assetKey,
    mime_type: mimeType,
    created_at: now,
    appliedToActivePeriod,
  };
}

export async function getTenantAsset(db, tenantId, assetId) {
  if (!tenantId || !assetId) return null;
  const row = await db
    .prepare(
      `SELECT id, tenant_id, asset_key, mime_type, data, created_at
       FROM tenant_assets
       WHERE tenant_id = ? AND id = ?`
    )
    .bind(tenantId, assetId)
    .first();
  if (!row) return null;
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    asset_key: row.asset_key,
    mime_type: row.mime_type,
    data: toUint8Array(row.data),
    created_at: row.created_at,
  };
}

/**
 * Deletes tenant_assets rows that are unreferenced by ALL assessment_periods
 * (including locked and soft-deleted periods) AND by tenants.current_*_logo_asset_id.
 */
export async function cleanupUnusedTenantAssets(db, tenantId) {
  if (!tenantId) return { deletedCount: 0 };
  const result = await db
    .prepare(
      `DELETE FROM tenant_assets
       WHERE tenant_id = ?
         AND NOT EXISTS (
           SELECT 1 FROM assessment_periods p
           WHERE p.tenant_id = tenant_assets.tenant_id
             AND (
               p.school_logo_asset_id = tenant_assets.id
               OR p.pkkm_logo_asset_id = tenant_assets.id
             )
         )
         AND NOT EXISTS (
           SELECT 1 FROM tenants t
           WHERE t.id = tenant_assets.tenant_id
             AND (
               t.current_school_logo_asset_id = tenant_assets.id
               OR t.current_pkkm_logo_asset_id = tenant_assets.id
             )
         )`
    )
    .bind(tenantId)
    .run();
  return { deletedCount: result.meta?.changes ?? 0 };
}

export async function listPeriods(db, tenantId, options = {}) {
  if (!tenantId) return [];
  const query = options.includeDeleted
    ? "SELECT * FROM assessment_periods WHERE tenant_id = ? ORDER BY sort_order ASC, created_at ASC"
    : "SELECT * FROM assessment_periods WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC";
  const result = await db.prepare(query).bind(tenantId).all();
  return result.results ?? [];
}

export async function getPeriod(db, tenantId, periodId, options = {}) {
  if (!tenantId || !periodId) return null;
  const query = options.includeDeleted
    ? "SELECT * FROM assessment_periods WHERE tenant_id = ? AND id = ?"
    : "SELECT * FROM assessment_periods WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL";
  const row = await db.prepare(query).bind(tenantId, periodId).first();
  return row ?? null;
}

export async function getActivePeriod(db, tenantId) {
  if (!tenantId) return null;
  const row = await db
    .prepare(
      "SELECT * FROM assessment_periods WHERE tenant_id = ? AND is_active = 1 AND deleted_at IS NULL LIMIT 1"
    )
    .bind(tenantId)
    .first();
  return row ?? null;
}

/**
 * Creates a new assessment period snapshotting all madrasah identity fields and current logos from tenants.
 */
export async function createPeriod(db, tenantId, input) {
  const tenant = await getTenantById(db, tenantId);
  if (!tenant) {
    throw new RepoError("NOT_FOUND", "Tenant tidak ditemukan.", 404);
  }
  if (!input || typeof input !== "object") {
    throw new RepoError("INVALID_INPUT", "Data periode tidak valid.", 400);
  }

  const label = requireNonEmptyString(input.label, "Label periode");
  const yearLabel = requireNonEmptyString(input.yearLabel, "Tahun periode");
  const pkkmMode = normalizeMode(input.pkkmMode);
  const academicYear = normalizeOptionalString(input.academicYear);
  const cityDateDefault = normalizeOptionalString(input.cityDateDefault);
  const templateVersion = normalizeOptionalString(input.templateVersion) || TEMPLATE_VERSION;
  const sortOrder = Number.isInteger(input.sortOrder) ? input.sortOrder : 0;
  const makeActive = input.isActive === true || input.isActive === 1;

  const periodId = crypto.randomUUID();
  const now = new Date().toISOString();

  const insertStmt = db
    .prepare(
      `INSERT INTO assessment_periods (
        id, tenant_id, template_version, label, year_label, academic_year,
        pkkm_mode, city_date_default, madrasah_name_snapshot, level_snapshot,
        npsn_snapshot, nsm_snapshot, headmaster_name_snapshot, headmaster_nip_snapshot,
        accreditation_badge_snapshot, address_footer_snapshot,
        school_logo_asset_id, pkkm_logo_asset_id, is_active, is_locked, sort_order,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    )
    .bind(
      periodId,
      tenantId,
      templateVersion,
      label,
      yearLabel,
      academicYear,
      pkkmMode,
      cityDateDefault,
      tenant.name,
      tenant.level,
      tenant.npsn,
      tenant.nsm,
      tenant.headmaster_name,
      tenant.headmaster_nip,
      tenant.accreditation_badge,
      tenant.address_footer,
      tenant.current_school_logo_asset_id ?? null,
      tenant.current_pkkm_logo_asset_id ?? null,
      makeActive ? 1 : 0,
      sortOrder,
      now,
      now
    );

  if (makeActive) {
    await db.batch([
      db
        .prepare(
          "UPDATE assessment_periods SET is_active = 0, updated_at = ? WHERE tenant_id = ? AND is_active = 1 AND deleted_at IS NULL"
        )
        .bind(now, tenantId),
      insertStmt,
    ]);
  } else {
    await insertStmt.run();
  }

  return getPeriod(db, tenantId, periodId);
}

/**
 * Updates allowed fields on a non-deleted period.
 * Strictly blocks all edits when is_locked === 1 except an unlock-only patch ({ is_locked: 0 }).
 */
export async function updatePeriod(db, tenantId, periodId, patch) {
  if (!patch || typeof patch !== "object") {
    throw new RepoError("INVALID_INPUT", "Perubahan periode tidak valid.", 400);
  }

  const existing = await getPeriod(db, tenantId, periodId);
  if (!existing) {
    throw new RepoError("NOT_FOUND", "Periode tidak ditemukan.", 404);
  }

  const entries = [];
  for (const [key, rawValue] of Object.entries(patch)) {
    if (rawValue === undefined) continue;
    if (!PERIOD_PATCH_FIELDS.has(key)) {
      throw new RepoError("INVALID_INPUT", `Kolom '${key}' tidak diizinkan untuk diubah.`, 400);
    }

    let value = rawValue;
    if (key === "label" || key === "year_label" || key === "madrasah_name_snapshot") {
      value = requireNonEmptyString(rawValue, key);
    } else if (key === "pkkm_mode") {
      value = normalizeMode(rawValue);
    } else if (key === "is_locked") {
      value = normalizeBinaryFlag(rawValue, "is_locked");
    } else if (key === "sort_order") {
      if (!Number.isInteger(rawValue)) {
        throw new RepoError("INVALID_INPUT", "sort_order harus berupa bilangan bulat.", 400);
      }
      value = rawValue;
    } else if (key === "school_logo_asset_id" || key === "pkkm_logo_asset_id") {
      if (rawValue !== null && (typeof rawValue !== "string" || !rawValue.trim())) {
        throw new RepoError("INVALID_INPUT", `${key} tidak valid.`, 400);
      }
      value = rawValue === null ? null : rawValue.trim();
    } else {
      value = normalizeOptionalString(rawValue);
    }
    entries.push([key, value]);
  }

  if (entries.length === 0) return existing;

  const isUnlockOnly =
    entries.length === 1 && entries[0][0] === "is_locked" && entries[0][1] === 0;
  if (existing.is_locked === 1 && !isUnlockOnly) {
    throw new RepoError(
      "PERIOD_LOCKED",
      "Periode terkunci dan tidak dapat diubah sebelum dibuka kuncinya.",
      423
    );
  }

  const logoAssetKeys = {
    school_logo_asset_id: "school_logo",
    pkkm_logo_asset_id: "pkkm_logo",
  };
  for (const [col, val] of entries) {
    const expectedAssetKey = logoAssetKeys[col];
    if (!expectedAssetKey || val === null) continue;
    const asset = await db
      .prepare(
        "SELECT id FROM tenant_assets WHERE tenant_id = ? AND id = ? AND asset_key = ?"
      )
      .bind(tenantId, val, expectedAssetKey)
      .first();
    if (!asset) {
      throw new RepoError(
        "INVALID_ASSET_ID",
        `Aset logo (${expectedAssetKey}) tidak ditemukan atau tidak sesuai untuk madrasah ini.`,
        400
      );
    }
  }

  const now = new Date().toISOString();
  const assignments = entries.map(([col]) => `${col} = ?`).concat("updated_at = ?");
  const values = entries.map(([, val]) => val).concat(now, tenantId, periodId);
  const lockClause = isUnlockOnly ? "" : " AND is_locked = 0";

  const result = await db
    .prepare(
      `UPDATE assessment_periods
       SET ${assignments.join(", ")}
       WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL${lockClause}`
    )
    .bind(...values)
    .run();

  if ((result.meta?.changes ?? 0) === 0) {
    const fresh = await getPeriod(db, tenantId, periodId);
    if (!fresh) {
      throw new RepoError("NOT_FOUND", "Periode tidak ditemukan.", 404);
    }
    if (fresh.is_locked === 1) {
      throw new RepoError(
        "PERIOD_LOCKED",
        "Periode terkunci dan tidak dapat diubah sebelum dibuka kuncinya.",
        423
      );
    }
  }

  return getPeriod(db, tenantId, periodId);
}

/**
 * Idempotently locks or unlocks an assessment period.
 */
export async function setPeriodLocked(db, tenantId, periodId, locked) {
  const targetLocked = normalizeBinaryFlag(locked, "locked");
  const existing = await getPeriod(db, tenantId, periodId);
  if (!existing) {
    throw new RepoError("NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  if (existing.is_locked === targetLocked) return existing;
  return updatePeriod(db, tenantId, periodId, { is_locked: targetLocked });
}

/**
 * Atomically swaps the tenant's active period so idx_one_active_period never collides.
 */
export async function setActivePeriod(db, tenantId, periodId) {
  if (!tenantId || !periodId) {
    throw new RepoError("NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  const now = new Date().toISOString();
  const results = await db.batch([
    db
      .prepare(
        `UPDATE assessment_periods
         SET is_active = 0, updated_at = ?
         WHERE tenant_id = ?
           AND is_active = 1
           AND deleted_at IS NULL
           AND EXISTS (
             SELECT 1 FROM assessment_periods
             WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL
           )`
      )
      .bind(now, tenantId, tenantId, periodId),
    db
      .prepare(
        "UPDATE assessment_periods SET is_active = 1, updated_at = ? WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL"
      )
      .bind(now, tenantId, periodId),
  ]);
  if ((results[1]?.meta?.changes ?? 0) === 0) {
    throw new RepoError("NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  return getPeriod(db, tenantId, periodId);
}

export async function softDeletePeriod(db, tenantId, periodId) {
  const existing = await getPeriod(db, tenantId, periodId);
  if (!existing) {
    throw new RepoError("NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  if (existing.is_locked === 1) {
    throw new RepoError(
      "PERIOD_LOCKED",
      "Periode terkunci tidak dapat dihapus sebelum dibuka kuncinya.",
      423
    );
  }

  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `UPDATE assessment_periods
       SET deleted_at = ?, is_active = 0, updated_at = ?
       WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL AND is_locked = 0`
    )
    .bind(now, now, tenantId, periodId)
    .run();

  if ((result.meta?.changes ?? 0) === 0) {
    const fresh = await getPeriod(db, tenantId, periodId);
    if (!fresh) {
      throw new RepoError("NOT_FOUND", "Periode tidak ditemukan.", 404);
    }
    if (fresh.is_locked === 1) {
      throw new RepoError(
        "PERIOD_LOCKED",
        "Periode terkunci tidak dapat dihapus sebelum dibuka kuncinya.",
        423
      );
    }
  }

  return getPeriod(db, tenantId, periodId, { includeDeleted: true });
}

export async function restorePeriod(db, tenantId, periodId) {
  const existing = await getPeriod(db, tenantId, periodId, { includeDeleted: true });
  if (!existing) {
    throw new RepoError("NOT_FOUND", "Periode tidak ditemukan.", 404);
  }
  if (existing.deleted_at === null) {
    return existing;
  }
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE assessment_periods
       SET deleted_at = NULL, is_active = 0, updated_at = ?
       WHERE tenant_id = ? AND id = ? AND deleted_at IS NOT NULL`
    )
    .bind(now, tenantId, periodId)
    .run();
  return getPeriod(db, tenantId, periodId);
}

export async function listUsers(db, tenantId) {
  if (!tenantId) return [];
  const result = await db
    .prepare(`SELECT ${SAFE_USER_COLUMNS} FROM users WHERE tenant_id = ? ORDER BY created_at ASC`)
    .bind(tenantId)
    .all();
  return result.results ?? [];
}

export async function getUserById(db, tenantId, userId) {
  if (!tenantId || !userId) return null;
  const row = await db
    .prepare(`SELECT ${SAFE_USER_COLUMNS} FROM users WHERE tenant_id = ? AND id = ?`)
    .bind(tenantId, userId)
    .first();
  return row ?? null;
}

export async function listScores(db, tenantId, periodId, userId) {
  if (!tenantId || !periodId || !userId) return [];
  const result = await db
    .prepare(
      `SELECT tenant_id, period_id, user_id, code, score, updated_at
       FROM indicator_scores
       WHERE tenant_id = ? AND period_id = ? AND user_id = ?
       ORDER BY code ASC`
    )
    .bind(tenantId, periodId, userId)
    .all();
  return result.results ?? [];
}

/**
 * Auto-seeds period_assessors once on first write using INSERT ... ON CONFLICT DO NOTHING.
 * Subsequent changes to users.default_* or period.city_date_default never mutate the frozen row.
 */
export async function ensurePeriodAssessor(db, tenantId, periodId, userRow, periodRow) {
  if (!tenantId || !periodId || !userRow?.id) {
    throw new RepoError("INVALID_INPUT", "Data penilai atau periode tidak lengkap.", 400);
  }
  if (userRow.tenant_id && userRow.tenant_id !== tenantId) {
    throw new RepoError("NOT_FOUND", "Pengguna tidak ditemukan pada tenant ini.", 404);
  }
  if (periodRow?.tenant_id && periodRow.tenant_id !== tenantId) {
    throw new RepoError("NOT_FOUND", "Periode tidak ditemukan pada tenant ini.", 404);
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO period_assessors (
        tenant_id, period_id, user_id, nama_penilai, nip, tempat_tanggal, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id, period_id, user_id) DO NOTHING`
    )
    .bind(
      tenantId,
      periodId,
      userRow.id,
      userRow.default_nama_penilai ?? "",
      userRow.default_nip ?? "",
      periodRow?.city_date_default ?? "",
      now
    )
    .run();

  const row = await db
    .prepare(
      `SELECT tenant_id, period_id, user_id, nama_penilai, nip, tempat_tanggal, updated_at
       FROM period_assessors
       WHERE tenant_id = ? AND period_id = ? AND user_id = ?`
    )
    .bind(tenantId, periodId, userRow.id)
    .first();
  return row ?? null;
}

export async function countDriveFileRefs(db, tenantId, driveFileId) {
  if (!tenantId || !driveFileId) return 0;
  const row = await db
    .prepare("SELECT COUNT(*) AS cnt FROM evidence_files WHERE tenant_id = ? AND drive_file_id = ?")
    .bind(tenantId, driveFileId)
    .first();
  return Number(row?.cnt ?? 0);
}

export async function insertAuditLog(db, entry) {
  if (!entry || typeof entry !== "object") {
    throw new RepoError("INVALID_INPUT", "Entri audit log tidak valid.", 400);
  }
  if (!ALLOWED_ACTOR_KINDS.has(entry.actorKind)) {
    throw new RepoError("INVALID_INPUT", "actorKind audit log tidak valid.", 400);
  }
  const actorId = requireNonEmptyString(entry.actorId, "actorId");
  const action = requireNonEmptyString(entry.action, "action");
  const id = crypto.randomUUID();
  const tenantId = entry.tenantId ?? null;
  const periodId = entry.periodId ?? null;
  const actorLabel = String(entry.actorLabel ?? "");
  const targetType = String(entry.targetType ?? "");
  const targetId = String(entry.targetId ?? "");
  const detailsJson =
    typeof entry.details === "string" ? entry.details : JSON.stringify(entry.details ?? {});
  const createdAt = entry.createdAt ?? new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO audit_logs (
        id, tenant_id, period_id, actor_kind, actor_id, actor_label,
        action, target_type, target_id, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      tenantId,
      periodId,
      entry.actorKind,
      actorId,
      actorLabel,
      action,
      targetType,
      targetId,
      detailsJson,
      createdAt
    )
    .run();

  return {
    id,
    tenant_id: tenantId,
    period_id: periodId,
    actor_kind: entry.actorKind,
    actor_id: actorId,
    actor_label: actorLabel,
    action,
    target_type: targetType,
    target_id: targetId,
    details_json: detailsJson,
    created_at: createdAt,
  };
}
