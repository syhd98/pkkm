import { hashPassword } from "../lib/auth.js";
import { jsonResponse, readJsonBody, validatePasswordStrength } from "../lib/http.js";
import {
  RepoError,
  cleanupUnusedTenantAssets,
  getTenantAsset,
  getTenantById,
  getUserById,
  insertAuditLog,
  listUsers,
  saveTenantLogo,
} from "../db/tenantRepo.js";
import {
  buildTenantExport,
  requireActiveSubscription,
  requireTenantAdmin,
  resolveTenant,
  sanitizeTenant,
  sanitizeUser,
  validateReferenceLinksInput,
} from "./tenantAuth.js";

const ALLOWED_ROLES = new Set(["admin", "assessor"]);
const ALLOWED_ASSET_KEYS = new Set(["school_logo", "pkkm_logo"]);
const ALLOWED_LOGO_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_LOGO_BYTES = 512 * 1024;
const MAX_MULTIPART_BYTES = 1024 * 1024;

function normalizeBinaryFlag(val, fieldName) {
  if (val === true || val === 1) return 1;
  if (val === false || val === 0) return 0;
  throw new RepoError("INVALID_INPUT", `${fieldName} harus bernilai 0, 1, atau boolean.`, 400);
}

function baseMimeType(headerVal) {
  if (typeof headerVal !== "string") return "";
  return headerVal.split(";")[0].trim().toLowerCase();
}

function parseBoolDefaultTrue(val) {
  if (val === null || val === undefined || val === "") return true;
  const norm = String(val).trim().toLowerCase();
  return norm !== "false" && norm !== "0";
}

async function readBinaryWithLimit(request, maxBytes) {
  const declared = request.headers.get("Content-Length");
  if (declared !== null) {
    const num = Number(declared);
    if (Number.isFinite(num) && num > maxBytes) {
      throw new RepoError("ASSET_TOO_LARGE", "Ukuran logo maksimal 512 KB.", 413);
    }
  }
  if (!request.body) {
    throw new RepoError("INVALID_INPUT", "Berkas logo kosong.", 400);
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
        throw new RepoError("ASSET_TOO_LARGE", "Ukuran logo maksimal 512 KB.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) {
    throw new RepoError("INVALID_INPUT", "Berkas logo kosong.", 400);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export async function handleUpdateSettings(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const updates = [];
  const bindings = [];
  const setField = (col, value) => {
    updates.push(`${col} = ?`);
    bindings.push(value);
  };

  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      throw new RepoError("INVALID_INPUT", "Nama madrasah wajib diisi.", 400);
    }
    setField("name", body.name.trim());
  }

  const optionalFields = [
    ["level", body.level],
    ["npsn", body.npsn],
    ["nsm", body.nsm],
    ["headmaster_name", body.headmaster_name ?? body.headmasterName],
    ["headmaster_nip", body.headmaster_nip ?? body.headmasterNip],
    ["accreditation_badge", body.accreditation_badge ?? body.accreditationBadge],
    ["address_footer", body.address_footer ?? body.addressFooter],
  ];
  for (const [col, value] of optionalFields) {
    if (value !== undefined) {
      setField(col, typeof value === "string" ? value.trim() : "");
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

  if (updates.length === 0) {
    return jsonResponse({ ok: true, tenant: sanitizeTenant(tenant) });
  }

  const now = new Date().toISOString();
  setField("updated_at", now);
  bindings.push(tenant.id);

  await env.DB.prepare(`UPDATE tenants SET ${updates.join(", ")} WHERE id = ?`)
    .bind(...bindings)
    .run();

  const updated = await getTenantById(env.DB, tenant.id);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "tenant.settings_update",
    targetType: "tenant",
    targetId: tenant.id,
    details: { public_preview: updated.public_preview },
  });

  return jsonResponse({ ok: true, tenant: sanitizeTenant(updated) });
}

export async function handleListUsers(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  await requireTenantAdmin(request, env, tenant);
  const users = await listUsers(env.DB, tenant.id);
  return jsonResponse({ users: users.map(sanitizeUser) });
}

export async function handleCreateUser(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const body = await readJsonBody(request);
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const rawDisplayName = body.display_name ?? body.displayName;
  const displayName = typeof rawDisplayName === "string" ? rawDisplayName.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const role = body.role ?? "assessor";

  if (!username) {
    throw new RepoError("INVALID_INPUT", "Username wajib diisi.", 400);
  }
  if (!displayName) {
    throw new RepoError("INVALID_INPUT", "Nama tampilan wajib diisi.", 400);
  }
  if (!ALLOWED_ROLES.has(role)) {
    throw new RepoError("INVALID_INPUT", "Role harus 'admin' atau 'assessor'.", 400);
  }
  const strength = validatePasswordStrength(password, role);
  if (!strength.ok) {
    throw new RepoError("WEAK_PASSWORD", strength.error, 400);
  }

  const defaultNamaPenilai = String(
    body.default_nama_penilai ?? body.defaultNamaPenilai ?? ""
  ).trim();
  const defaultNip = String(body.default_nip ?? body.defaultNip ?? "").trim();
  const hashed = await hashPassword(password);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await env.DB.prepare(
      `INSERT INTO users (
        id, tenant_id, username, display_name, role,
        default_nama_penilai, default_nip, password_salt, password_hash,
        session_version, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`
    )
      .bind(
        id,
        tenant.id,
        username,
        displayName,
        role,
        defaultNamaPenilai,
        defaultNip,
        hashed.salt,
        hashed.hash,
        now,
        now
      )
      .run();
  } catch (err) {
    if (String(err?.message ?? "").includes("UNIQUE")) {
      throw new RepoError("USERNAME_EXISTS", "Username sudah digunakan pada madrasah ini.", 409);
    }
    throw err;
  }

  const created = await getUserById(env.DB, tenant.id, id);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "user.create",
    targetType: "user",
    targetId: id,
    details: { username, role },
  });

  return jsonResponse({ ok: true, user: sanitizeUser(created) }, 201);
}

export async function handlePatchUser(request, env, slug, userId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const existing = await getUserById(env.DB, tenant.id, userId);
  if (!existing) {
    throw new RepoError("NOT_FOUND", "Pengguna tidak ditemukan.", 404);
  }

  const body = await readJsonBody(request);
  const updates = [];
  const bindings = [];
  const setField = (col, value) => {
    updates.push(`${col} = ?`);
    bindings.push(value);
  };

  const rawDisplayName =
    body.display_name !== undefined ? body.display_name : body.displayName;
  if (rawDisplayName !== undefined) {
    if (typeof rawDisplayName !== "string" || !rawDisplayName.trim()) {
      throw new RepoError("INVALID_INPUT", "Nama tampilan tidak boleh kosong.", 400);
    }
    setField("display_name", rawDisplayName.trim());
  }

  const rawNamaPenilai =
    body.default_nama_penilai !== undefined
      ? body.default_nama_penilai
      : body.defaultNamaPenilai;
  if (rawNamaPenilai !== undefined) {
    setField("default_nama_penilai", typeof rawNamaPenilai === "string" ? rawNamaPenilai.trim() : "");
  }

  const rawNip = body.default_nip !== undefined ? body.default_nip : body.defaultNip;
  if (rawNip !== undefined) {
    setField("default_nip", typeof rawNip === "string" ? rawNip.trim() : "");
  }

  let revokeSession = false;
  let nextIsActive = existing.is_active;
  const rawIsActive = body.is_active !== undefined ? body.is_active : body.isActive;
  if (rawIsActive !== undefined) {
    nextIsActive = normalizeBinaryFlag(rawIsActive, "is_active");
    if (existing.id === admin.id && nextIsActive === 0) {
      throw new RepoError("CANNOT_DEACTIVATE_SELF", "Tidak dapat menonaktifkan akun sendiri.", 400);
    }
    setField("is_active", nextIsActive);
    if (nextIsActive === 0 && existing.is_active === 1) {
      revokeSession = true;
    }
  }

  let nextRole = existing.role;
  if (body.role !== undefined) {
    if (!ALLOWED_ROLES.has(body.role)) {
      throw new RepoError("INVALID_INPUT", "Role harus 'admin' atau 'assessor'.", 400);
    }
    if (existing.id === admin.id && body.role !== "admin") {
      throw new RepoError(
        "CANNOT_DEMOTE_SELF",
        "Tidak dapat menurunkan peran akun sendiri dari admin.",
        400
      );
    }
    nextRole = body.role;
    setField("role", body.role);
    if (body.role !== existing.role) {
      revokeSession = true;
    }
  }

  if (updates.length === 0) {
    return jsonResponse({ ok: true, user: sanitizeUser(existing) });
  }

  const isRemovingActiveAdmin =
    existing.role === "admin" &&
    existing.is_active === 1 &&
    (nextRole !== "admin" || nextIsActive === 0);

  if (isRemovingActiveAdmin) {
    const activeAdmins = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM users WHERE tenant_id = ? AND role = 'admin' AND is_active = 1"
    )
      .bind(tenant.id)
      .first();
    if (Number(activeAdmins?.cnt ?? 0) <= 1) {
      throw new RepoError(
        "LAST_ACTIVE_ADMIN",
        "Minimal harus ada satu admin madrasah yang aktif.",
        400
      );
    }
  }

  if (revokeSession) {
    updates.push("session_version = session_version + 1");
  }
  const now = new Date().toISOString();
  setField("updated_at", now);
  bindings.push(tenant.id, existing.id);

  const lastAdminGuard = isRemovingActiveAdmin
    ? " AND (SELECT COUNT(*) FROM users WHERE tenant_id = ? AND role = 'admin' AND is_active = 1) > 1"
    : "";
  if (isRemovingActiveAdmin) {
    bindings.push(tenant.id);
  }

  const updateRes = await env.DB.prepare(
    `UPDATE users SET ${updates.join(", ")} WHERE tenant_id = ? AND id = ?${lastAdminGuard}`
  )
    .bind(...bindings)
    .run();

  if (isRemovingActiveAdmin && (updateRes.meta?.changes ?? 0) === 0) {
    throw new RepoError(
      "LAST_ACTIVE_ADMIN",
      "Minimal harus ada satu admin madrasah yang aktif.",
      400
    );
  }

  const updated = await getUserById(env.DB, tenant.id, existing.id);
  const action =
    nextIsActive === 0 && existing.is_active === 1
      ? "user.deactivate"
      : nextIsActive === 1 && existing.is_active === 0
        ? "user.reactivate"
        : "user.update";

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action,
    targetType: "user",
    targetId: existing.id,
    details: { username: existing.username, is_active: updated.is_active, role: updated.role },
  });

  return jsonResponse({ ok: true, user: sanitizeUser(updated) });
}

export async function handleResetUserPassword(request, env, slug, userId) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  const existing = await getUserById(env.DB, tenant.id, userId);
  if (!existing) {
    throw new RepoError("NOT_FOUND", "Pengguna tidak ditemukan.", 404);
  }

  const body = await readJsonBody(request);
  const newPassword =
    typeof body.password === "string"
      ? body.password
      : typeof body.newPassword === "string"
        ? body.newPassword
        : "";
  const strength = validatePasswordStrength(newPassword, existing.role);
  if (!strength.ok) {
    throw new RepoError("WEAK_PASSWORD", strength.error, 400);
  }

  const hashed = await hashPassword(newPassword);
  const now = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE users
     SET password_salt = ?, password_hash = ?, session_version = session_version + 1, updated_at = ?
     WHERE tenant_id = ? AND id = ?`
  )
    .bind(hashed.salt, hashed.hash, now, tenant.id, existing.id)
    .run();

  const updated = await getUserById(env.DB, tenant.id, existing.id);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "user.password_reset",
    targetType: "user",
    targetId: existing.id,
    details: { username: existing.username },
  });

  return jsonResponse({ ok: true, user: sanitizeUser(updated) });
}

function hasValidImageSignature(bytes, mimeType) {
  if (!(bytes instanceof Uint8Array)) return false;
  if (mimeType === "image/png") {
    return (
      bytes.byteLength >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/jpeg") {
    return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/webp") {
    return (
      bytes.byteLength >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

export async function handleUploadAsset(request, env, slug, assetKey) {
  const tenant = await resolveTenant(request, env, slug);
  const admin = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  if (!ALLOWED_ASSET_KEYS.has(assetKey)) {
    throw new RepoError("INVALID_ASSET_KEY", "Jenis logo harus school_logo atau pkkm_logo.", 400);
  }

  const url = new URL(request.url);
  const rawContentType = request.headers.get("Content-Type") ?? "";
  const contentType = baseMimeType(rawContentType);
  let mimeType = "";
  let bytes;
  let applyToActivePeriod = parseBoolDefaultTrue(url.searchParams.get("applyToActivePeriod"));

  if (contentType === "multipart/form-data") {
    const boundedBytes = await readBinaryWithLimit(request, MAX_MULTIPART_BYTES);
    let form;
    try {
      form = await new Response(boundedBytes, {
        headers: { "Content-Type": rawContentType },
      }).formData();
    } catch {
      throw new RepoError("INVALID_INPUT", "Format multipart tidak valid.", 400);
    }
    const file = form.get("file");
    if (!file || typeof file !== "object" || typeof file.arrayBuffer !== "function") {
      throw new RepoError("INVALID_INPUT", "Field 'file' logo wajib diunggah.", 400);
    }
    if (file.size > MAX_LOGO_BYTES) {
      throw new RepoError("ASSET_TOO_LARGE", "Ukuran logo maksimal 512 KB.", 413);
    }
    mimeType = baseMimeType(file.type);
    if (!ALLOWED_LOGO_MIMES.has(mimeType)) {
      throw new RepoError("INVALID_MIME_TYPE", "Format logo harus PNG, JPEG, atau WEBP.", 400);
    }
    const flagField = form.get("applyToActivePeriod");
    if (flagField !== null) {
      applyToActivePeriod = parseBoolDefaultTrue(flagField);
    }
    bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0) {
      throw new RepoError("INVALID_INPUT", "Berkas logo kosong.", 400);
    }
    if (bytes.byteLength > MAX_LOGO_BYTES) {
      throw new RepoError("ASSET_TOO_LARGE", "Ukuran logo maksimal 512 KB.", 413);
    }
  } else {
    mimeType = contentType;
    if (!ALLOWED_LOGO_MIMES.has(mimeType)) {
      throw new RepoError("INVALID_MIME_TYPE", "Format logo harus PNG, JPEG, atau WEBP.", 400);
    }
    bytes = await readBinaryWithLimit(request, MAX_LOGO_BYTES);
  }

  if (!hasValidImageSignature(bytes, mimeType)) {
    throw new RepoError(
      "INVALID_IMAGE",
      "Isi berkas tidak sesuai dengan format gambar yang dinyatakan.",
      400
    );
  }

  const saved = await saveTenantLogo(
    env.DB,
    tenant.id,
    assetKey,
    mimeType,
    bytes,
    applyToActivePeriod
  );
  await cleanupUnusedTenantAssets(env.DB, tenant.id);

  await insertAuditLog(env.DB, {
    tenantId: tenant.id,
    actorKind: "tenant_user",
    actorId: admin.id,
    actorLabel: admin.display_name || admin.username,
    action: "asset.upload",
    targetType: "tenant_asset",
    targetId: saved.id,
    details: {
      assetKey,
      mimeType,
      bytes: bytes.byteLength,
      appliedToActivePeriod: saved.appliedToActivePeriod,
    },
  });

  return jsonResponse(
    {
      ok: true,
      asset: {
        id: saved.id,
        asset_key: saved.asset_key,
        mime_type: saved.mime_type,
        appliedToActivePeriod: saved.appliedToActivePeriod,
        url: `/api/m/${tenant.slug}/assets/${saved.id}`,
      },
    },
    201
  );
}

export async function handleServeAsset(request, env, slug, assetIdOrAlias) {
  const tenant = await resolveTenant(request, env, slug);

  let assetId = assetIdOrAlias;
  let cacheControl = "public, max-age=31536000, immutable";
  if (assetIdOrAlias === "school-logo") {
    assetId = tenant.current_school_logo_asset_id;
    cacheControl = "public, max-age=60";
  } else if (assetIdOrAlias === "pkkm-logo") {
    assetId = tenant.current_pkkm_logo_asset_id;
    cacheControl = "public, max-age=60";
  }

  if (!assetId) {
    throw new RepoError("ASSET_NOT_FOUND", "Logo belum diunggah.", 404);
  }
  const asset = await getTenantAsset(env.DB, tenant.id, assetId);
  if (!asset) {
    throw new RepoError("ASSET_NOT_FOUND", "Logo tidak ditemukan.", 404);
  }

  return new Response(asset.data, {
    status: 200,
    headers: {
      "Content-Type": asset.mime_type,
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function handleTenantExport(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  await requireTenantAdmin(request, env, tenant);
  const payload = await buildTenantExport(env.DB, tenant);
  return jsonResponse(payload, 200, {
    "Content-Disposition": `attachment; filename="pkkm-export-${tenant.slug}.json"`,
    "Cache-Control": "no-store",
  });
}

export async function handleTenantAuditLogs(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  await requireTenantAdmin(request, env, tenant);

  const url = new URL(request.url);
  const rawLimit = Number(url.searchParams.get("limit") ?? "100");
  const rawOffset = Number(url.searchParams.get("offset") ?? "0");
  const limit = Number.isInteger(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 100;
  const offset = Number.isInteger(rawOffset) ? Math.max(rawOffset, 0) : 0;

  const result = await env.DB.prepare(
    `SELECT id, tenant_id, period_id, actor_kind, actor_id, actor_label,
            action, target_type, target_id, details_json, created_at
     FROM audit_logs
     WHERE tenant_id = ?
     ORDER BY created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(tenant.id, limit, offset)
    .all();

  return jsonResponse({ auditLogs: result.results ?? [] });
}
