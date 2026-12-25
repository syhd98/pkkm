import {
  SUPER_COOKIE_NAME,
  buildCookie,
  clearCookie,
  hashPassword,
  parseCookies,
  signToken,
  verifyPassword,
  verifyToken,
} from "../lib/auth.js";
import { isValidSlug, jsonResponse, readJsonBody, validatePasswordStrength } from "../lib/http.js";
import {
  checkLoginAllowed,
  clearLoginFailures,
  recordLoginFailure,
} from "../lib/rateLimit.js";
import {
  RepoError,
  createTenantWithInitialPeriodAndAdmin,
  deleteTenantPermanently,
  getPeriod,
  getTenantById,
  getUserById,
  insertAuditLog,
  listPeriods,
  restorePeriod,
} from "../db/tenantRepo.js";
import {
  DUMMY_HASH_HEX,
  DUMMY_SALT_HEX,
  SESSION_TTL_SEC,
  buildTenantExport,
  getClientIpHash,
  isHttpsRequest,
  requireSessionSecret,
  sanitizeTenant,
  sanitizeUser,
  sleepMs,
  validateReferenceLinksInput,
} from "./tenantAuth.js";

const ALLOWED_STATUSES = new Set(["active", "suspended"]);

function sanitizeSuperAdmin(row) {
  if (!row) return null;
  const { password_salt: _salt, password_hash: _hash, ...safe } = row;
  return safe;
}

function normalizeSubscriptionUntil(raw) {
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new RepoError("INVALID_INPUT", "Format subscription_until tidak valid.", 400);
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!Number.isFinite(Date.parse(trimmed))) {
    throw new RepoError("INVALID_INPUT", "Format tanggal subscription_until tidak valid.", 400);
  }
  return trimmed;
}

function normalizeBinaryFlag(val, fieldName) {
  if (val === true || val === 1) return 1;
  if (val === false || val === 0) return 0;
  throw new RepoError("INVALID_INPUT", `${fieldName} harus bernilai 0, 1, atau boolean.`, 400);
}

function clampPagination(url) {
  const rawLimit = Number(url.searchParams.get("limit") ?? "100");
  const rawOffset = Number(url.searchParams.get("offset") ?? "0");
  const limit = Number.isInteger(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 100;
  const offset = Number.isInteger(rawOffset) ? Math.max(rawOffset, 0) : 0;
  return { limit, offset };
}

function escapeLikePattern(str) {
  return str.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Authenticates the Super Admin session cookie (`pkkm_super_session`) and verifies live session_version.
 */
export async function requireSuperAdmin(request, env) {
  const secret = requireSessionSecret(env);
  const cookies = parseCookies(request.headers.get("Cookie"));
  const token = cookies[SUPER_COOKIE_NAME];
  if (!token) {
    throw new RepoError("UNAUTHORIZED", "Silakan login sebagai Super Admin.", 401);
  }

  const claims = await verifyToken(token, secret, "super");
  if (!claims || typeof claims.sub !== "string") {
    throw new RepoError("UNAUTHORIZED", "Sesi Super Admin tidak valid atau berakhir.", 401);
  }

  const row = await env.DB.prepare(
    `SELECT id, username, display_name, session_version, created_at, updated_at
     FROM super_admins
     WHERE id = ?`
  )
    .bind(claims.sub)
    .first();

  if (!row || row.session_version !== claims.sv) {
    throw new RepoError("UNAUTHORIZED", "Sesi Super Admin telah dicabut.", 401);
  }
  return row;
}

export async function handleSuperLogin(request, env) {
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
  const rate = await checkLoginAllowed(env.DB, ipHash, "super", username);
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

  const row = await env.DB.prepare(
    `SELECT id, username, display_name, password_salt, password_hash,
            session_version, created_at, updated_at
     FROM super_admins
     WHERE username = ?`
  )
    .bind(username)
    .first();

  if (!row) {
    await verifyPassword(password, DUMMY_SALT_HEX, DUMMY_HASH_HEX);
    await recordLoginFailure(env.DB, ipHash, "super", username);
    return jsonResponse(
      { error: "INVALID_CREDENTIALS", message: "Username atau password salah." },
      401
    );
  }

  const valid = await verifyPassword(password, row.password_salt, row.password_hash);
  if (!valid) {
    await recordLoginFailure(env.DB, ipHash, "super", username);
    return jsonResponse(
      { error: "INVALID_CREDENTIALS", message: "Username atau password salah." },
      401
    );
  }

  await clearLoginFailures(env.DB, ipHash, "super", username);

  const nowSec = Math.floor(Date.now() / 1000);
  const token = await signToken(
    {
      kind: "super",
      sub: row.id,
      sv: row.session_version,
      exp: nowSec + SESSION_TTL_SEC,
    },
    secret
  );

  const cookie = buildCookie(SUPER_COOKIE_NAME, token, {
    isHttps: isHttpsRequest(request),
    maxAge: SESSION_TTL_SEC,
  });

  return jsonResponse({ ok: true, superAdmin: sanitizeSuperAdmin(row) }, 200, {
    "Set-Cookie": cookie,
  });
}

export async function handleSuperLogout(request) {
  const cookie = clearCookie(SUPER_COOKIE_NAME, isHttpsRequest(request));
  return jsonResponse({ ok: true }, 200, { "Set-Cookie": cookie });
}

export async function handleSuperMe(request, env) {
  const superAdmin = await requireSuperAdmin(request, env);
  return jsonResponse({ superAdmin: sanitizeSuperAdmin(superAdmin) });
}

export async function handleSuperChangePassword(request, env) {
  const superAdmin = await requireSuperAdmin(request, env);
  const secret = requireSessionSecret(env);

  const body = await readJsonBody(request);
  const currentPassword =
    typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

  if (!currentPassword) {
    throw new RepoError("INVALID_INPUT", "Password saat ini wajib diisi.", 400);
  }
  if (currentPassword.length > 1024) {
    throw new RepoError("INVALID_INPUT", "Password maksimal 1024 karakter.", 400);
  }
  const strength = validatePasswordStrength(newPassword, "super");
  if (!strength.ok) {
    throw new RepoError("WEAK_PASSWORD", strength.error, 400);
  }

  const ipHash = await getClientIpHash(request);
  const rate = await checkLoginAllowed(env.DB, ipHash, "super_pw", superAdmin.username);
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
    "SELECT password_salt, password_hash, session_version FROM super_admins WHERE id = ?"
  )
    .bind(superAdmin.id)
    .first();
  if (!secretRow) {
    throw new RepoError("NOT_FOUND", "Akun Super Admin tidak ditemukan.", 404);
  }

  const ok = await verifyPassword(currentPassword, secretRow.password_salt, secretRow.password_hash);
  if (!ok) {
    await recordLoginFailure(env.DB, ipHash, "super_pw", superAdmin.username);
    throw new RepoError("INVALID_CREDENTIALS", "Password saat ini salah.", 401);
  }

  await clearLoginFailures(env.DB, ipHash, "super_pw", superAdmin.username);

  const hashed = await hashPassword(newPassword);
  const now = new Date().toISOString();
  const auditId = crypto.randomUUID();
  const actorLabel = superAdmin.display_name || superAdmin.username;

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE super_admins
       SET password_salt = ?, password_hash = ?, session_version = session_version + 1, updated_at = ?
       WHERE id = ?`
    ).bind(hashed.salt, hashed.hash, now, superAdmin.id),
    env.DB.prepare(
      `INSERT INTO audit_logs
       (id, tenant_id, period_id, actor_kind, actor_id, actor_label, action, target_type, target_id, details_json, created_at)
       VALUES (?, NULL, NULL, 'super_admin', ?, ?, 'super_admin.password_change', 'super_admin', ?, ?, ?)`
    ).bind(
      auditId,
      superAdmin.id,
      actorLabel,
      superAdmin.id,
      JSON.stringify({ username: superAdmin.username }),
      now
    ),
  ]);

  const updated = await env.DB.prepare(
    `SELECT id, username, display_name, session_version, created_at, updated_at
     FROM super_admins
     WHERE id = ?`
  )
    .bind(superAdmin.id)
    .first();

  const nowSec = Math.floor(Date.now() / 1000);
  const newToken = await signToken(
    {
      kind: "super",
      sub: updated.id,
      sv: updated.session_version,
      exp: nowSec + SESSION_TTL_SEC,
    },
    secret
  );
  const cookie = buildCookie(SUPER_COOKIE_NAME, newToken, {
    isHttps: isHttpsRequest(request),
    maxAge: SESSION_TTL_SEC,
  });

  return jsonResponse({ ok: true, superAdmin: sanitizeSuperAdmin(updated) }, 200, {
    "Set-Cookie": cookie,
  });
}

export async function handleSuperListTenants(request, env) {
  await requireSuperAdmin(request, env);
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();

  const whereClause = q
    ? "WHERE (t.name LIKE ? ESCAPE '\\' OR t.slug LIKE ? ESCAPE '\\' OR t.npsn LIKE ? ESCAPE '\\' OR t.nsm LIKE ? ESCAPE '\\')"
    : "";
  const bindings = q
    ? Array(4).fill(`%${escapeLikePattern(q)}%`)
    : [];

  const result = await env.DB.prepare(
    `SELECT t.id, t.slug, t.name, t.level, t.npsn, t.nsm, t.headmaster_name, t.headmaster_nip,
            t.accreditation_badge, t.address_footer, t.current_school_logo_asset_id,
            t.current_pkkm_logo_asset_id, t.public_preview, t.reference_links_json,
            t.status, t.subscription_until, t.gdrive_status, t.gdrive_email,
            t.gdrive_root_folder_id, t.gdrive_connected_at, t.created_at, t.updated_at,
            p.id AS active_period_id, p.label AS active_period_label,
            p.year_label AS active_period_year_label, p.pkkm_mode AS active_period_mode,
            p.is_locked AS active_period_locked,
            (SELECT COUNT(*) FROM evidence_files ef WHERE ef.tenant_id = t.id) AS evidence_count,
            (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id) AS user_count,
            (SELECT COUNT(*) FROM assessment_periods dp WHERE dp.tenant_id = t.id AND dp.deleted_at IS NOT NULL) AS deleted_period_count
     FROM tenants t
     LEFT JOIN assessment_periods p
       ON p.tenant_id = t.id AND p.is_active = 1 AND p.deleted_at IS NULL
     ${whereClause}
     ORDER BY t.created_at DESC`
  )
    .bind(...bindings)
    .all();

  const tenants = (result.results ?? []).map((row) => ({
    ...sanitizeTenant(row),
    evidenceCount: Number(row.evidence_count ?? 0),
    userCount: Number(row.user_count ?? 0),
    deletedPeriodCount: Number(row.deleted_period_count ?? 0),
    activePeriod: row.active_period_id
      ? {
          id: row.active_period_id,
          label: row.active_period_label,
          year_label: row.active_period_year_label,
          pkkm_mode: row.active_period_mode,
          is_locked: row.active_period_locked,
        }
      : null,
  }));

  return jsonResponse({ tenants });
}

export async function handleSuperCreateTenant(request, env) {
  const superAdmin = await requireSuperAdmin(request, env);
  const body = await readJsonBody(request);

  let referenceLinksJson = "[]";
  if (body.reference_links !== undefined) {
    referenceLinksJson = validateReferenceLinksInput(body.reference_links);
  } else if (body.reference_links_json !== undefined) {
    referenceLinksJson = validateReferenceLinksInput(body.reference_links_json);
  } else if (body.referenceLinksJson !== undefined) {
    referenceLinksJson = validateReferenceLinksInput(body.referenceLinksJson);
  }

  const rawSubUntil =
    body.subscriptionUntil !== undefined ? body.subscriptionUntil : body.subscription_until;
  const subscriptionUntil =
    rawSubUntil === undefined ? null : normalizeSubscriptionUntil(rawSubUntil);

  const rawPublicPreview =
    body.publicPreview !== undefined ? body.publicPreview : body.public_preview;
  const publicPreview =
    rawPublicPreview === undefined ? 0 : normalizeBinaryFlag(rawPublicPreview, "public_preview");

  const periodInput = body.period && typeof body.period === "object" ? body.period : {};
  const adminInput = body.admin && typeof body.admin === "object" ? body.admin : {};
  const assessorInput =
    body.assessor && typeof body.assessor === "object" ? body.assessor : null;

  const created = await createTenantWithInitialPeriodAndAdmin(env.DB, {
    slug: body.slug,
    name: body.name,
    level: body.level,
    npsn: body.npsn,
    nsm: body.nsm,
    headmasterName: body.headmasterName ?? body.headmaster_name,
    headmasterNip: body.headmasterNip ?? body.headmaster_nip,
    accreditationBadge: body.accreditationBadge ?? body.accreditation_badge,
    addressFooter: body.addressFooter ?? body.address_footer,
    publicPreview,
    referenceLinksJson,
    status: body.status ?? "active",
    subscriptionUntil,
    period: {
      label: periodInput.label,
      yearLabel: periodInput.yearLabel ?? periodInput.year_label,
      academicYear: periodInput.academicYear ?? periodInput.academic_year,
      pkkmMode: periodInput.pkkmMode ?? periodInput.pkkm_mode ?? "tahunan",
      cityDateDefault: periodInput.cityDateDefault ?? periodInput.city_date_default,
      templateVersion: periodInput.templateVersion ?? periodInput.template_version,
    },
    admin: {
      username: adminInput.username,
      displayName: adminInput.displayName ?? adminInput.display_name,
      password: adminInput.password,
      defaultNamaPenilai:
        adminInput.defaultNamaPenilai ?? adminInput.default_nama_penilai,
      defaultNip: adminInput.defaultNip ?? adminInput.default_nip,
    },
    assessor: assessorInput
      ? {
          username: assessorInput.username,
          displayName: assessorInput.displayName ?? assessorInput.display_name,
          password: assessorInput.password,
          defaultNamaPenilai:
            assessorInput.defaultNamaPenilai ?? assessorInput.default_nama_penilai,
          defaultNip: assessorInput.defaultNip ?? assessorInput.default_nip,
        }
      : null,
  });

  await insertAuditLog(env.DB, {
    tenantId: created.tenant.id,
    periodId: created.period.id,
    actorKind: "super_admin",
    actorId: superAdmin.id,
    actorLabel: superAdmin.display_name || superAdmin.username,
    action: "tenant.create",
    targetType: "tenant",
    targetId: created.tenant.id,
    details: { slug: created.tenant.slug, name: created.tenant.name },
  });

  return jsonResponse(
    {
      ok: true,
      tenant: sanitizeTenant(created.tenant),
      period: created.period,
      admin: created.admin,
      assessor: created.assessor,
    },
    201
  );
}

export async function handleSuperPatchTenant(request, env, tenantId) {
  const superAdmin = await requireSuperAdmin(request, env);
  const existing = await getTenantById(env.DB, tenantId);
  if (!existing) {
    throw new RepoError("NOT_FOUND", "Tenant tidak ditemukan.", 404);
  }

  const body = await readJsonBody(request);
  const updates = [];
  const bindings = [];

  const setField = (col, value) => {
    updates.push(`${col} = ?`);
    bindings.push(value);
  };

  if (body.slug !== undefined) {
    const cleanSlug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
    if (!isValidSlug(cleanSlug)) {
      throw new RepoError("INVALID_SLUG", "Slug madrasah tidak valid atau dicadangkan.", 400);
    }
    setField("slug", cleanSlug);
  }
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      throw new RepoError("INVALID_INPUT", "Nama madrasah wajib diisi.", 400);
    }
    setField("name", body.name.trim());
  }

  const optionalMap = [
    ["level", body.level],
    ["npsn", body.npsn],
    ["nsm", body.nsm],
    ["headmaster_name", body.headmaster_name ?? body.headmasterName],
    ["headmaster_nip", body.headmaster_nip ?? body.headmasterNip],
    ["accreditation_badge", body.accreditation_badge ?? body.accreditationBadge],
    ["address_footer", body.address_footer ?? body.addressFooter],
  ];
  for (const [col, val] of optionalMap) {
    if (val !== undefined) {
      setField(col, typeof val === "string" ? val.trim() : "");
    }
  }

  const rawPublicPreview =
    body.public_preview !== undefined ? body.public_preview : body.publicPreview;
  if (rawPublicPreview !== undefined) {
    setField("public_preview", normalizeBinaryFlag(rawPublicPreview, "public_preview"));
  }

  if (body.reference_links !== undefined) {
    setField("reference_links_json", validateReferenceLinksInput(body.reference_links));
  } else if (body.reference_links_json !== undefined) {
    setField("reference_links_json", validateReferenceLinksInput(body.reference_links_json));
  } else if (body.referenceLinksJson !== undefined) {
    setField("reference_links_json", validateReferenceLinksInput(body.referenceLinksJson));
  }

  let nextStatus = null;
  if (body.status !== undefined) {
    if (!ALLOWED_STATUSES.has(body.status)) {
      throw new RepoError("INVALID_INPUT", "Status tenant harus 'active' atau 'suspended'.", 400);
    }
    nextStatus = body.status;
    setField("status", body.status);
  }

  const rawSubUntil =
    body.subscription_until !== undefined ? body.subscription_until : body.subscriptionUntil;
  if (rawSubUntil !== undefined) {
    setField("subscription_until", normalizeSubscriptionUntil(rawSubUntil));
  }

  if (updates.length === 0) {
    return jsonResponse({ ok: true, tenant: sanitizeTenant(existing) });
  }

  const now = new Date().toISOString();
  setField("updated_at", now);
  bindings.push(existing.id);

  try {
    await env.DB.prepare(`UPDATE tenants SET ${updates.join(", ")} WHERE id = ?`)
      .bind(...bindings)
      .run();
  } catch (err) {
    if (String(err?.message ?? "").includes("tenants.slug")) {
      throw new RepoError("SLUG_EXISTS", "Slug madrasah sudah digunakan.", 409);
    }
    throw err;
  }

  const updated = await getTenantById(env.DB, existing.id);
  const action =
    nextStatus === "suspended" && existing.status !== "suspended"
      ? "tenant.suspend"
      : nextStatus === "active" && existing.status === "suspended"
        ? "tenant.activate"
        : "tenant.update";

  await insertAuditLog(env.DB, {
    tenantId: updated.id,
    actorKind: "super_admin",
    actorId: superAdmin.id,
    actorLabel: superAdmin.display_name || superAdmin.username,
    action,
    targetType: "tenant",
    targetId: updated.id,
    details: { slug: updated.slug, status: updated.status },
  });

  return jsonResponse({ ok: true, tenant: sanitizeTenant(updated) });
}

export async function handleSuperDeleteTenant(request, env, tenantId) {
  const superAdmin = await requireSuperAdmin(request, env);
  const result = await deleteTenantPermanently(env.DB, tenantId, superAdmin);
  return jsonResponse({
    ok: true,
    ...result,
    driveNote:
      "Data aplikasi, token OAuth, dan logo telah dihapus permanen. Berkas yang sudah diunggah di Google Drive pembeli tetap utuh dan masih memiliki izin tautan sebelumnya.",
  });
}

export async function handleSuperResetAdminPassword(request, env, tenantId) {
  const superAdmin = await requireSuperAdmin(request, env);
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant) {
    throw new RepoError("NOT_FOUND", "Tenant tidak ditemukan.", 404);
  }

  const body = await readJsonBody(request);
  const newPassword =
    typeof body.password === "string"
      ? body.password
      : typeof body.newPassword === "string"
        ? body.newPassword
        : "";
  const strength = validatePasswordStrength(newPassword, "admin");
  if (!strength.ok) {
    throw new RepoError("WEAK_PASSWORD", strength.error, 400);
  }

  let target = null;
  if (typeof body.userId === "string" && body.userId.trim()) {
    target = await env.DB.prepare(
      "SELECT id, username, role FROM users WHERE tenant_id = ? AND id = ? AND role = 'admin'"
    )
      .bind(tenant.id, body.userId.trim())
      .first();
  } else {
    target = await env.DB.prepare(
      `SELECT id, username, role FROM users
       WHERE tenant_id = ? AND role = 'admin'
       ORDER BY is_active DESC, created_at ASC
       LIMIT 1`
    )
      .bind(tenant.id)
      .first();
  }

  if (!target) {
    throw new RepoError("NOT_FOUND", "Akun admin madrasah tidak ditemukan.", 404);
  }

  const hashed = await hashPassword(newPassword);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE users
     SET password_salt = ?, password_hash = ?, session_version = session_version + 1, updated_at = ?
     WHERE tenant_id = ? AND id = ?`
  )
    .bind(hashed.salt, hashed.hash, now, tenant.id, target.id)
    .run();

  const updated = await getUserById(env.DB, tenant.id, target.id);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    actorKind: "super_admin",
    actorId: superAdmin.id,
    actorLabel: superAdmin.display_name || superAdmin.username,
    action: "user.password_reset",
    targetType: "user",
    targetId: target.id,
    details: { username: target.username, role: target.role },
  });

  return jsonResponse({ ok: true, user: sanitizeUser(updated) });
}

export async function handleSuperExportTenant(request, env, tenantId) {
  await requireSuperAdmin(request, env);
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant) {
    throw new RepoError("NOT_FOUND", "Tenant tidak ditemukan.", 404);
  }
  const payload = await buildTenantExport(env.DB, tenant);
  return jsonResponse(payload, 200, {
    "Content-Disposition": `attachment; filename="pkkm-export-${tenant.slug}.json"`,
    "Cache-Control": "no-store",
  });
}

export async function handleSuperListTenantPeriods(request, env, tenantId) {
  await requireSuperAdmin(request, env);
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant) {
    throw new RepoError("NOT_FOUND", "Tenant tidak ditemukan.", 404);
  }
  const periods = await listPeriods(env.DB, tenant.id, { includeDeleted: true });
  return jsonResponse({ periods });
}

export async function handleSuperRestorePeriod(request, env, tenantId, periodId) {
  const superAdmin = await requireSuperAdmin(request, env);
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant) {
    throw new RepoError("NOT_FOUND", "Tenant tidak ditemukan.", 404);
  }
  const existing = await getPeriod(env.DB, tenant.id, periodId, { includeDeleted: true });
  if (!existing) {
    throw new RepoError("NOT_FOUND", "Periode tidak ditemukan.", 404);
  }

  const wasDeleted = existing.deleted_at !== null;
  const restored = await restorePeriod(env.DB, tenant.id, periodId);

  if (wasDeleted) {
    await insertAuditLog(env.DB, {
      tenantId: tenant.id,
      periodId: restored.id,
      actorKind: "super_admin",
      actorId: superAdmin.id,
      actorLabel: superAdmin.display_name || superAdmin.username,
      action: "period.restore",
      targetType: "period",
      targetId: restored.id,
      details: {
        label: restored.label,
        year_label: restored.year_label,
        pkkm_mode: restored.pkkm_mode,
      },
    });
  }

  return jsonResponse({ ok: true, period: restored });
}

export async function handleSuperAuditLogs(request, env) {
  await requireSuperAdmin(request, env);
  const url = new URL(request.url);
  const tenantId = (url.searchParams.get("tenantId") ?? "").trim();
  const q = (url.searchParams.get("q") ?? "").trim();
  const { limit, offset } = clampPagination(url);

  const conditions = [];
  const bindings = [];

  if (tenantId) {
    conditions.push("tenant_id = ?");
    bindings.push(tenantId);
  }
  if (q) {
    const like = `%${escapeLikePattern(q)}%`;
    conditions.push(
      "(action LIKE ? ESCAPE '\\' OR actor_label LIKE ? ESCAPE '\\' OR target_type LIKE ? ESCAPE '\\' OR details_json LIKE ? ESCAPE '\\')"
    );
    bindings.push(like, like, like, like);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  bindings.push(limit, offset);

  const result = await env.DB.prepare(
    `SELECT id, tenant_id, period_id, actor_kind, actor_id, actor_label,
            action, target_type, target_id, details_json, created_at
     FROM audit_logs
     ${whereClause}
     ORDER BY created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...bindings)
    .all();

  return jsonResponse({ auditLogs: result.results ?? [] });
}
