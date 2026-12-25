import {
  buildCookie,
  clearCookie,
  hashPassword,
  parseCookies,
  signToken,
  tenantCookieName,
  verifyPassword,
  verifyToken,
} from "../lib/auth.js";
import { sha256Hex } from "../lib/crypto.js";
import { isValidHttpUrl, jsonResponse, readJsonBody, validatePasswordStrength } from "../lib/http.js";
import {
  checkLoginAllowed,
  clearLoginFailures,
  recordLoginFailure,
} from "../lib/rateLimit.js";
import {
  RepoError,
  getActivePeriod,
  getTenantBySlug,
  getUserById,
  insertAuditLog,
  isSubscriptionExpired,
  listPeriods,
  listUsers,
} from "../db/tenantRepo.js";

export const SESSION_TTL_SEC = 60 * 60 * 24 * 7; // 7 days
export const DUMMY_SALT_HEX = "00".repeat(16);
export const DUMMY_HASH_HEX = "00".repeat(32);
const MAX_REFERENCE_LINKS = 50;
const MAX_REFERENCE_LABEL_LEN = 200;

export function requireSessionSecret(env) {
  const secret = env?.SESSION_SECRET;
  if (typeof secret !== "string" || secret.length === 0) {
    throw new RepoError("SERVER_MISCONFIGURED", "SESSION_SECRET belum dikonfigurasi.", 500);
  }
  return secret;
}

export function isHttpsRequest(request) {
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

export async function getClientIpHash(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  const forwarded = request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim();
  const ip = (cfIp && cfIp.trim()) || forwarded || "127.0.0.1";
  return sha256Hex(ip);
}

export function sleepMs(ms) {
  const bounded = Math.min(Math.max(0, Math.floor(ms)), 1500);
  if (bounded <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, bounded));
}

export function sanitizeUser(row) {
  if (!row) return null;
  const { password_salt: _salt, password_hash: _hash, ...safe } = row;
  return safe;
}

export function parseReferenceLinks(referenceLinksJson) {
  if (typeof referenceLinksJson !== "string" || !referenceLinksJson.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(referenceLinksJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Validates reference links provided as an array or JSON string and returns a normalized JSON string.
 * Accepts string URLs or `{ label | title, url }` objects; rejects non-http(s) URLs with 400.
 */
export function validateReferenceLinksInput(rawValue) {
  let list = rawValue;
  if (typeof rawValue === "string") {
    try {
      list = JSON.parse(rawValue);
    } catch {
      throw new RepoError("INVALID_URL", "Format reference_links_json tidak valid.", 400);
    }
  }
  if (!Array.isArray(list)) {
    throw new RepoError("INVALID_URL", "Tautan referensi harus berupa array.", 400);
  }
  if (list.length > MAX_REFERENCE_LINKS) {
    throw new RepoError(
      "INVALID_URL",
      `Maksimal ${MAX_REFERENCE_LINKS} tautan referensi diperbolehkan.`,
      400
    );
  }

  const normalized = [];
  for (const item of list) {
    let url = "";
    let label = "";
    if (typeof item === "string") {
      url = item.trim();
      label = url.slice(0, MAX_REFERENCE_LABEL_LEN);
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      url = typeof item.url === "string" ? item.url.trim() : "";
      const rawLabel =
        typeof item.label === "string"
          ? item.label
          : typeof item.title === "string"
            ? item.title
            : "";
      label = rawLabel.trim().slice(0, MAX_REFERENCE_LABEL_LEN);
    } else {
      throw new RepoError("INVALID_URL", "Setiap entri tautan referensi tidak valid.", 400);
    }

    if (!isValidHttpUrl(url)) {
      throw new RepoError(
        "INVALID_URL",
        "Setiap tautan referensi harus menggunakan URL http:// atau https:// yang valid.",
        400
      );
    }
    normalized.push({ label: label || url, url });
  }

  return JSON.stringify(normalized);
}

/**
 * Strips sensitive fields (never exposes gdrive_refresh_token_enc) and adds parsed reference_links.
 */
export function sanitizeTenant(tenant, options = {}) {
  if (!tenant) return null;
  const includeGdriveEmail = options.includeGdriveEmail !== false;
  return {
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    level: tenant.level,
    npsn: tenant.npsn,
    nsm: tenant.nsm,
    headmaster_name: tenant.headmaster_name,
    headmaster_nip: tenant.headmaster_nip,
    accreditation_badge: tenant.accreditation_badge,
    address_footer: tenant.address_footer,
    current_school_logo_asset_id: tenant.current_school_logo_asset_id ?? null,
    current_pkkm_logo_asset_id: tenant.current_pkkm_logo_asset_id ?? null,
    public_preview: tenant.public_preview,
    reference_links: parseReferenceLinks(tenant.reference_links_json),
    reference_links_json: tenant.reference_links_json ?? "[]",
    status: tenant.status,
    subscription_until: tenant.subscription_until ?? null,
    subscriptionExpired: isSubscriptionExpired(tenant),
    gdrive_status: tenant.gdrive_status,
    ...(includeGdriveEmail ? { gdrive_email: tenant.gdrive_email ?? "" } : {}),
    gdrive_root_folder_id: tenant.gdrive_root_folder_id ?? "",
    gdrive_connected_at: tenant.gdrive_connected_at ?? "",
    created_at: tenant.created_at,
    updated_at: tenant.updated_at,
  };
}

function publicTenantBrand(tenant) {
  const brand = {
    slug: tenant.slug,
    name: tenant.name,
    level: tenant.level,
    accreditation_badge: tenant.accreditation_badge,
    address_footer: tenant.address_footer,
    public_preview: tenant.public_preview,
    status: tenant.status,
    current_school_logo_asset_id: tenant.current_school_logo_asset_id ?? null,
    current_pkkm_logo_asset_id: tenant.current_pkkm_logo_asset_id ?? null,
  };
  if (tenant.public_preview === 1) {
    brand.npsn = tenant.npsn;
    brand.nsm = tenant.nsm;
    brand.reference_links = parseReferenceLinks(tenant.reference_links_json);
  }
  return brand;
}

/**
 * Resolves a tenant by slug, returning 404 when unknown and 403 TENANT_SUSPENDED when suspended.
 */
export async function resolveTenant(_request, env, slug) {
  const tenant = await getTenantBySlug(env.DB, slug);
  if (!tenant) {
    throw new RepoError("TENANT_NOT_FOUND", "Madrasah tidak ditemukan.", 404);
  }
  if (tenant.status === "suspended") {
    throw new RepoError(
      "TENANT_SUSPENDED",
      "Akses madrasah ini sedang ditangguhkan oleh administrator.",
      403
    );
  }
  return tenant;
}

/**
 * Authenticates the tenant-scoped cookie (`pkkm_sess_<slug>`), verifying tenant scope,
 * active status, role match, and live `session_version`.
 */
export async function authenticateTenantUser(request, env, tenant) {
  const secret = requireSessionSecret(env);
  const cookies = parseCookies(request.headers.get("Cookie"));
  const cookieName = tenantCookieName(tenant.slug);
  const token = cookies[cookieName];
  if (!token) {
    throw new RepoError("UNAUTHORIZED", "Silakan login terlebih dahulu.", 401);
  }

  const claims = await verifyToken(token, secret, "tenant");
  if (
    !claims ||
    claims.tenantId !== tenant.id ||
    claims.slug !== tenant.slug ||
    typeof claims.sub !== "string"
  ) {
    throw new RepoError("UNAUTHORIZED", "Sesi tidak valid atau telah berakhir.", 401);
  }

  const user = await getUserById(env.DB, tenant.id, claims.sub);
  if (
    !user ||
    user.is_active !== 1 ||
    user.session_version !== claims.sv ||
    user.role !== claims.role
  ) {
    throw new RepoError("UNAUTHORIZED", "Sesi telah dicabut atau akun tidak aktif.", 401);
  }
  return user;
}

export async function requireTenantAdmin(request, env, tenant) {
  const user = await authenticateTenantUser(request, env, tenant);
  if (user.role !== "admin") {
    throw new RepoError("FORBIDDEN", "Akses khusus Admin madrasah.", 403);
  }
  return user;
}

export function requireActiveSubscription(tenant) {
  if (isSubscriptionExpired(tenant)) {
    throw new RepoError(
      "SUBSCRIPTION_EXPIRED",
      "Masa langganan telah berakhir. Portal dalam mode baca & ekspor saja.",
      402
    );
  }
}

/**
 * Builds a complete tenant JSON export strictly excluding gdrive_refresh_token_enc,
 * password_hash, and password_salt.
 */
export async function buildTenantExport(db, tenant) {
  const [periods, users, assessorsRes, scoresRes, notesRes, evidenceRes, auditRes] =
    await Promise.all([
      listPeriods(db, tenant.id, { includeDeleted: true }),
      listUsers(db, tenant.id),
      db
        .prepare(
          `SELECT tenant_id, period_id, user_id, nama_penilai, nip, tempat_tanggal, updated_at
           FROM period_assessors
           WHERE tenant_id = ?
           ORDER BY period_id ASC, user_id ASC`
        )
        .bind(tenant.id)
        .all(),
      db
        .prepare(
          `SELECT tenant_id, period_id, user_id, code, score, updated_at
           FROM indicator_scores
           WHERE tenant_id = ?
           ORDER BY period_id ASC, user_id ASC, code ASC`
        )
        .bind(tenant.id)
        .all(),
      db
        .prepare(
          `SELECT tenant_id, period_id, user_id, code, note, updated_at
           FROM indicator_notes
           WHERE tenant_id = ?
           ORDER BY period_id ASC, user_id ASC, code ASC`
        )
        .bind(tenant.id)
        .all(),
      db
        .prepare(
          `SELECT id, tenant_id, period_id, indicator_code, slot_key, display_name,
                  original_filename, mime_type, ext, file_size_bytes, drive_file_id,
                  drive_folder_id, owner_gdrive_email, copied_from_evidence_id,
                  sort_order, uploaded_by_user_id, created_at, updated_at
           FROM evidence_files
           WHERE tenant_id = ?
           ORDER BY period_id ASC, indicator_code ASC, slot_key ASC, sort_order ASC`
        )
        .bind(tenant.id)
        .all(),
      db
        .prepare(
          `SELECT id, tenant_id, period_id, actor_kind, actor_id, actor_label,
                  action, target_type, target_id, details_json, created_at
           FROM audit_logs
           WHERE tenant_id = ?
           ORDER BY created_at DESC
           LIMIT 1000`
        )
        .bind(tenant.id)
        .all(),
    ]);

  return {
    exportedAt: new Date().toISOString(),
    tenant: sanitizeTenant(tenant),
    periods,
    users: users.map(sanitizeUser),
    periodAssessors: assessorsRes.results ?? [],
    scores: scoresRes.results ?? [],
    notes: notesRes.results ?? [],
    evidenceFiles: evidenceRes.results ?? [],
    auditLogs: auditRes.results ?? [],
  };
}

export async function handleTenantBootstrap(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);

  let user = null;
  if (typeof env?.SESSION_SECRET === "string" && env.SESSION_SECRET.length > 0) {
    try {
      user = await authenticateTenantUser(request, env, tenant);
    } catch {
      user = null;
    }
  }

  const canViewActivePeriod = tenant.public_preview === 1 || user !== null;
  const activePeriod = canViewActivePeriod ? await getActivePeriod(env.DB, tenant.id) : null;

  return jsonResponse({
    tenant: user
      ? sanitizeTenant(tenant, { includeGdriveEmail: user.role === "admin" })
      : publicTenantBrand(tenant),
    authenticated: user !== null,
    user: user ? sanitizeUser(user) : null,
    requiresLogin: tenant.public_preview === 0 && user === null,
    activePeriod,
    ...(user ? { subscriptionExpired: isSubscriptionExpired(tenant) } : {}),
  });
}

export async function handleTenantMe(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const user = await authenticateTenantUser(request, env, tenant);
  return jsonResponse({
    user: sanitizeUser(user),
    tenant: sanitizeTenant(tenant, { includeGdriveEmail: user.role === "admin" }),
    subscriptionExpired: isSubscriptionExpired(tenant),
  });
}

export async function handleTenantLogin(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  // Explicitly exempt from requireActiveSubscription so expired buyers can read & export data.
  const secret = requireSessionSecret(env);

  const body = await readJsonBody(request);
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !password) {
    throw new RepoError("INVALID_INPUT", "Username dan password wajib diisi.", 400);
  }
  if (password.length > 1024) {
    throw new RepoError("INVALID_INPUT", "Password maksimal 1024 karakter.", 400);
  }

  const ipHash = await getClientIpHash(request);
  const scope = `tenant:${tenant.id}`;
  const rate = await checkLoginAllowed(env.DB, ipHash, scope, username);
  if (!rate.allowed) {
    return jsonResponse(
      {
        error: "RATE_LIMITED",
        message: "Terlalu banyak percobaan login. Silakan coba lagi nanti.",
        retryAfterSec: rate.retryAfterSec,
      },
      429,
      { "Retry-After": String(rate.retryAfterSec) }
    );
  }
  if (rate.delayMs > 0) {
    await sleepMs(rate.delayMs);
  }

  const user = await env.DB.prepare(
    `SELECT id, tenant_id, username, display_name, role, default_nama_penilai, default_nip,
            password_salt, password_hash, session_version, is_active, created_at, updated_at
     FROM users
     WHERE tenant_id = ? AND username = ?`
  )
    .bind(tenant.id, username)
    .first();

  if (!user || user.is_active !== 1) {
    await verifyPassword(password, DUMMY_SALT_HEX, DUMMY_HASH_HEX);
    await recordLoginFailure(env.DB, ipHash, scope, username);
    return jsonResponse(
      { error: "INVALID_CREDENTIALS", message: "Username atau password salah." },
      401
    );
  }

  const valid = await verifyPassword(password, user.password_salt, user.password_hash);
  if (!valid) {
    await recordLoginFailure(env.DB, ipHash, scope, username);
    return jsonResponse(
      { error: "INVALID_CREDENTIALS", message: "Username atau password salah." },
      401
    );
  }

  await clearLoginFailures(env.DB, ipHash, scope, username);

  const nowSec = Math.floor(Date.now() / 1000);
  const token = await signToken(
    {
      kind: "tenant",
      sub: user.id,
      tenantId: tenant.id,
      slug: tenant.slug,
      role: user.role,
      sv: user.session_version,
      exp: nowSec + SESSION_TTL_SEC,
    },
    secret
  );

  const cookie = buildCookie(tenantCookieName(tenant.slug), token, {
    isHttps: isHttpsRequest(request),
    maxAge: SESSION_TTL_SEC,
  });

  return jsonResponse(
    {
      ok: true,
      user: sanitizeUser(user),
      subscriptionExpired: isSubscriptionExpired(tenant),
    },
    200,
    { "Set-Cookie": cookie }
  );
}

export async function handleTenantLogout(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const cookie = clearCookie(tenantCookieName(tenant.slug), isHttpsRequest(request));
  return jsonResponse({ ok: true }, 200, { "Set-Cookie": cookie });
}

export async function handleTenantChangePassword(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const user = await authenticateTenantUser(request, env, tenant);
  requireActiveSubscription(tenant);
  const secret = requireSessionSecret(env);

  const body = await readJsonBody(request);
  const currentPassword =
    typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

  if (!currentPassword) {
    throw new RepoError("INVALID_INPUT", "Password saat ini wajib diisi.", 400);
  }
  const strength = validatePasswordStrength(newPassword, user.role);
  if (!strength.ok) {
    throw new RepoError("WEAK_PASSWORD", strength.error, 400);
  }

  const ipHash = await getClientIpHash(request);
  const pwScope = `tenant_pw:${tenant.id}`;
  const rate = await checkLoginAllowed(env.DB, ipHash, pwScope, user.username);
  if (!rate.allowed) {
    return jsonResponse(
      {
        error: "RATE_LIMITED",
        message: "Terlalu banyak percobaan ganti password. Silakan coba lagi nanti.",
        retryAfterSec: rate.retryAfterSec,
      },
      429,
      { "Retry-After": String(rate.retryAfterSec) }
    );
  }
  if (rate.delayMs > 0) {
    await sleepMs(rate.delayMs);
  }

  const secretRow = await env.DB.prepare(
    "SELECT password_salt, password_hash, session_version FROM users WHERE tenant_id = ? AND id = ?"
  )
    .bind(tenant.id, user.id)
    .first();
  if (!secretRow) {
    throw new RepoError("NOT_FOUND", "Pengguna tidak ditemukan.", 404);
  }

  const ok = await verifyPassword(currentPassword, secretRow.password_salt, secretRow.password_hash);
  if (!ok) {
    await recordLoginFailure(env.DB, ipHash, pwScope, user.username);
    throw new RepoError("INVALID_CREDENTIALS", "Password saat ini salah.", 401);
  }

  await clearLoginFailures(env.DB, ipHash, pwScope, user.username);

  const hashed = await hashPassword(newPassword);
  const now = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE users
     SET password_salt = ?, password_hash = ?, session_version = session_version + 1, updated_at = ?
     WHERE tenant_id = ? AND id = ?`
  )
    .bind(hashed.salt, hashed.hash, now, tenant.id, user.id)
    .run();

  const updated = await getUserById(env.DB, tenant.id, user.id);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    actorKind: "tenant_user",
    actorId: user.id,
    actorLabel: user.display_name || user.username,
    action: "user.password_change",
    targetType: "user",
    targetId: user.id,
    details: { username: user.username },
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const newToken = await signToken(
    {
      kind: "tenant",
      sub: updated.id,
      tenantId: tenant.id,
      slug: tenant.slug,
      role: updated.role,
      sv: updated.session_version,
      exp: nowSec + SESSION_TTL_SEC,
    },
    secret
  );
  const cookie = buildCookie(tenantCookieName(tenant.slug), newToken, {
    isHttps: isHttpsRequest(request),
    maxAge: SESSION_TTL_SEC,
  });

  return jsonResponse({ ok: true, user: sanitizeUser(updated) }, 200, { "Set-Cookie": cookie });
}
