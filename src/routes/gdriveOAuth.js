import { OAUTH_NONCE_COOKIE, buildCookie, clearCookie, parseCookies } from "../lib/auth.js";
import { bytesToHex, encryptSecret, timingSafeEqualBytes } from "../lib/crypto.js";
import { isValidSlug, jsonResponse } from "../lib/http.js";
import { checkAndConsumeActionLimit } from "../lib/rateLimit.js";
import {
  RepoError,
  getTenantById,
  getUserById,
  isSubscriptionExpired,
} from "../db/tenantRepo.js";
import {
  isHttpsRequest,
  requireActiveSubscription,
  requireTenantAdmin,
  resolveTenant,
} from "./tenantAuth.js";
import {
  GDriveError,
  buildGoogleAuthUrl,
  ensureTenantRootFolder,
  exchangeAuthCode,
  getDriveFileMetadata,
  getTenantAccessToken,
  setAnyoneReaderPermission,
  trashDriveFile,
  uploadProbeFile,
} from "../services/gdrive.js";

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_NONCE_MAX_AGE_SEC = 600;
const OAUTH_NONCE_BYTES = 32;
const encoder = new TextEncoder();

function constantTimeStringEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length === 0 || b.length === 0) return false;
  return timingSafeEqualBytes(encoder.encode(a), encoder.encode(b));
}

function resolveOAuthConfig(env, request) {
  const clientId = typeof env?.GOOGLE_CLIENT_ID === "string" ? env.GOOGLE_CLIENT_ID.trim() : "";
  const clientSecret =
    typeof env?.GOOGLE_CLIENT_SECRET === "string" ? env.GOOGLE_CLIENT_SECRET.trim() : "";
  const encryptionKey =
    typeof env?.TOKEN_ENCRYPTION_KEY === "string" ? env.TOKEN_ENCRYPTION_KEY.trim() : "";
  if (!clientId || !clientSecret || !encryptionKey) {
    throw new RepoError(
      "GDRIVE_CONFIG_ERROR",
      "Konfigurasi OAuth Google Drive belum lengkap.",
      500
    );
  }

  let origin;
  const configuredOrigin = typeof env?.APP_ORIGIN === "string" ? env.APP_ORIGIN.trim() : "";
  if (configuredOrigin) {
    try {
      const parsed = new URL(configuredOrigin);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Error("Invalid protocol");
      }
      origin = parsed.origin;
    } catch {
      throw new RepoError("GDRIVE_CONFIG_ERROR", "Konfigurasi APP_ORIGIN tidak valid.", 500);
    }
  } else {
    origin = new URL(request.url).origin;
  }

  return {
    clientId,
    clientSecret,
    encryptionKey,
    redirectUri: `${origin}/api/oauth/google/callback`,
  };
}

function clearNonceCookie(request) {
  return clearCookie(OAUTH_NONCE_COOKIE, isHttpsRequest(request));
}

function jsonWithClearCookie(data, status, request) {
  return jsonResponse(data, status, { "Set-Cookie": clearNonceCookie(request) });
}

function redirectWithClearCookie(location, request) {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Set-Cookie": clearNonceCookie(request),
      "Cache-Control": "no-store",
    },
  });
}

function isStateRowValid(stateRow, nowMs = Date.now()) {
  if (!stateRow) return false;
  const expiresMs = Date.parse(stateRow.expires_at);
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

async function consumeOAuthState(db, nonce) {
  const row = await db
    .prepare("DELETE FROM oauth_states WHERE nonce = ? RETURNING *")
    .bind(nonce)
    .first();
  return row ?? null;
}

function buildAuditStatement(db, { tenantId, actor, action, details, createdAt }) {
  return db
    .prepare(
      `INSERT INTO audit_logs (
        id, tenant_id, period_id, actor_kind, actor_id, actor_label,
        action, target_type, target_id, details_json, created_at
      ) VALUES (?, ?, NULL, 'tenant_user', ?, ?, ?, 'tenant', ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      tenantId,
      actor.id,
      actor.display_name || actor.username,
      action,
      tenantId,
      JSON.stringify(details ?? {}),
      createdAt
    );
}

async function resolveVerifiedRootFolder(accessToken, tenant) {
  const existingId = String(tenant?.gdrive_root_folder_id ?? "").trim();
  if (existingId) {
    try {
      const meta = await getDriveFileMetadata(accessToken, existingId);
      if (!meta.trashed) {
        return { rootFolderId: existingId, recreated: false };
      }
    } catch (err) {
      if (!(err instanceof GDriveError && err.status === 404)) {
        throw err;
      }
    }
  }
  const rootFolderId = await ensureTenantRootFolder(accessToken, tenant);
  return { rootFolderId, recreated: Boolean(existingId) };
}

export async function handleGDriveOAuthStart(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const user = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);
  const rate = await checkAndConsumeActionLimit(
    env.DB,
    `act:gdrive_oauth:${tenant.id}`,
    { maxAttempts: 15, windowMs: 60_000, lockMs: 60_000 }
  );
  if (!rate.allowed) {
    return jsonResponse(
      {
        error: "RATE_LIMITED",
        message: "Terlalu banyak permintaan otorisasi Google Drive. Coba lagi sebentar.",
        retryAfterSec: rate.retryAfterSec,
      },
      429,
      { "Retry-After": String(rate.retryAfterSec) }
    );
  }
  const { clientId, redirectUri } = resolveOAuthConfig(env, request);

  const nonce = bytesToHex(crypto.getRandomValues(new Uint8Array(OAUTH_NONCE_BYTES)));
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + OAUTH_STATE_TTL_MS).toISOString();

  await env.DB.prepare(
    `INSERT INTO oauth_states (nonce, tenant_id, slug, user_id, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(nonce, tenant.id, tenant.slug, user.id, expiresAt, createdAt)
    .run();

  const authUrl = buildGoogleAuthUrl({ clientId, redirectUri, state: nonce });
  const nonceCookie = buildCookie(OAUTH_NONCE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: OAUTH_NONCE_MAX_AGE_SEC,
    isHttps: isHttpsRequest(request),
  });

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl,
      "Set-Cookie": nonceCookie,
      "Cache-Control": "no-store",
    },
  });
}

export async function handleGoogleOAuthCallback(request, env) {
  const url = new URL(request.url);
  const oauthError = url.searchParams.get("error");
  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  const cookies = parseCookies(request.headers.get("Cookie"));
  const cookieNonce = cookies[OAUTH_NONCE_COOKIE] || "";

  if (oauthError) {
    if (!state) {
      return jsonResponse(
        {
          error: "OAUTH_DENIED",
          message: "Otorisasi Google dibatalkan tanpa parameter state.",
        },
        400
      );
    }
    if (!cookieNonce || !constantTimeStringEqual(state, cookieNonce)) {
      return jsonResponse(
        {
          error: "OAUTH_CSRF_MISMATCH",
          message: "Validasi keamanan OAuth (state/nonce) gagal.",
        },
        403
      );
    }
    const deniedState = await consumeOAuthState(env.DB, state);
    if (!isStateRowValid(deniedState)) {
      return jsonWithClearCookie(
        {
          error: "OAUTH_STATE_INVALID",
          message: "Sesi otorisasi tidak valid atau sudah kedaluwarsa.",
        },
        400,
        request
      );
    }
    const tenant = await getTenantById(env.DB, deniedState.tenant_id);
    const targetSlug = tenant?.slug || deniedState.slug;
    if (!isValidSlug(targetSlug)) {
      return jsonWithClearCookie(
        { error: "OAUTH_STATE_INVALID", message: "Slug tujuan tidak valid." },
        400,
        request
      );
    }
    return redirectWithClearCookie(`/m/${targetSlug}#settings?gdrive=denied`, request);
  }

  // Constant-time CSRF check BEFORE touching D1 state or Google APIs.
  if (!state || !cookieNonce || !constantTimeStringEqual(state, cookieNonce)) {
    return jsonResponse(
      {
        error: "OAUTH_CSRF_MISMATCH",
        message: "Validasi keamanan OAuth (state/nonce) gagal.",
      },
      403
    );
  }

  // Fail closed on missing server credentials before consuming single-use state.
  const { clientId, clientSecret, encryptionKey, redirectUri } = resolveOAuthConfig(env, request);

  const stateRow = await consumeOAuthState(env.DB, state);
  if (!isStateRowValid(stateRow)) {
    return jsonWithClearCookie(
      {
        error: "OAUTH_STATE_INVALID",
        message: "Sesi otorisasi tidak valid atau sudah kedaluwarsa. Silakan ulangi.",
      },
      400,
      request
    );
  }

  if (!code) {
    return jsonWithClearCookie(
      {
        error: "OAUTH_CODE_MISSING",
        message: "Kode otorisasi Google tidak ditemukan.",
      },
      400,
      request
    );
  }

  const tenant = await getTenantById(env.DB, stateRow.tenant_id);
  if (!tenant) {
    return jsonWithClearCookie(
      { error: "TENANT_NOT_FOUND", message: "Madrasah tidak ditemukan." },
      404,
      request
    );
  }
  if (tenant.status !== "active") {
    return jsonWithClearCookie(
      {
        error: "TENANT_SUSPENDED",
        message: "Akses madrasah ini sedang ditangguhkan oleh administrator.",
      },
      403,
      request
    );
  }
  if (isSubscriptionExpired(tenant)) {
    return jsonWithClearCookie(
      {
        error: "SUBSCRIPTION_EXPIRED",
        message: "Masa langganan telah berakhir. Portal dalam mode baca & ekspor saja.",
      },
      402,
      request
    );
  }

  const actor = await getUserById(env.DB, tenant.id, stateRow.user_id);
  if (!actor || actor.is_active !== 1 || actor.role !== "admin") {
    return jsonWithClearCookie(
      { error: "FORBIDDEN", message: "Akses khusus Admin madrasah aktif." },
      403,
      request
    );
  }

  let tokenResult;
  try {
    tokenResult = await exchangeAuthCode({ code, clientId, clientSecret, redirectUri });
  } catch (err) {
    if (err instanceof GDriveError) {
      return jsonWithClearCookie({ error: err.code, message: err.message }, err.status, request);
    }
    throw err;
  }

  if (!tokenResult.refreshToken) {
    return jsonWithClearCookie(
      {
        error: "GDRIVE_REFRESH_TOKEN_MISSING",
        message:
          "Google tidak mengembalikan refresh token. Silakan hubungkan kembali dan setujui seluruh izin (consent).",
      },
      400,
      request
    );
  }

  const nextEmail = tokenResult.email.trim().toLowerCase();
  const prevEmail = String(tenant.gdrive_email ?? "").trim().toLowerCase();
  const isSameEmail = Boolean(prevEmail && prevEmail === nextEmail);

  let rootFolderId;
  let rootFolderRecreated = false;
  try {
    if (isSameEmail) {
      const resolved = await resolveVerifiedRootFolder(tokenResult.accessToken, tenant);
      rootFolderId = resolved.rootFolderId;
      rootFolderRecreated = resolved.recreated;
    } else {
      rootFolderId = await ensureTenantRootFolder(tokenResult.accessToken, tenant);
    }
  } catch (err) {
    if (err instanceof GDriveError) {
      return jsonWithClearCookie({ error: err.code, message: err.message }, err.status, request);
    }
    throw err;
  }

  const refreshTokenEnc = await encryptSecret(tokenResult.refreshToken, encryptionKey);
  const now = new Date().toISOString();

  const statements = [];
  if (!isSameEmail) {
    statements.push(
      env.DB.prepare("DELETE FROM tenant_drive_folders WHERE tenant_id = ?").bind(tenant.id),
      env.DB.prepare(
        "UPDATE assessment_periods SET gdrive_folder_id = '', updated_at = ? WHERE tenant_id = ?"
      ).bind(now, tenant.id)
    );
  }

  statements.push(
    env.DB.prepare(
      `UPDATE tenants
       SET gdrive_status = 'connected',
           gdrive_email = ?,
           gdrive_refresh_token_enc = ?,
           gdrive_root_folder_id = ?,
           gdrive_connected_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).bind(nextEmail, refreshTokenEnc, rootFolderId, now, now, tenant.id),
    buildAuditStatement(env.DB, {
      tenantId: tenant.id,
      actor,
      action: "gdrive.connect",
      details: {
        email: nextEmail,
        rootFolderId,
        reconnected: isSameEmail,
        switchedAccount: Boolean(prevEmail && !isSameEmail),
        rootFolderRecreated,
      },
      createdAt: now,
    })
  );

  await env.DB.batch(statements);

  return redirectWithClearCookie(`/m/${tenant.slug}#settings?gdrive=connected`, request);
}

export async function handleGDriveDisconnect(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  const user = await requireTenantAdmin(request, env, tenant);
  requireActiveSubscription(tenant);

  // Safe disconnect: never call oauth2.googleapis.com/revoke and never wipe folder caches.
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE tenants
       SET gdrive_status = 'disconnected',
           gdrive_refresh_token_enc = '',
           updated_at = ?
       WHERE id = ?`
    ).bind(now, tenant.id),
    buildAuditStatement(env.DB, {
      tenantId: tenant.id,
      actor: user,
      action: "gdrive.disconnect",
      details: { email: tenant.gdrive_email ?? "" },
      createdAt: now,
    }),
  ]);

  return jsonResponse({
    ok: true,
    gdrive_status: "disconnected",
    gdrive_email: tenant.gdrive_email ?? "",
  });
}

export async function handleGDriveTest(request, env, slug) {
  const tenant = await resolveTenant(request, env, slug);
  await requireTenantAdmin(request, env, tenant);
  const rate = await checkAndConsumeActionLimit(
    env.DB,
    `act:gdrive_test:${tenant.id}`,
    { maxAttempts: 10, windowMs: 60_000, lockMs: 60_000 }
  );
  if (!rate.allowed) {
    return jsonResponse(
      {
        ok: false,
        error: "RATE_LIMITED",
        message: "Terlalu banyak uji koneksi Google Drive. Coba lagi sebentar.",
        retryAfterSec: rate.retryAfterSec,
      },
      429,
      { "Retry-After": String(rate.retryAfterSec) }
    );
  }

  try {
    const accessToken = await getTenantAccessToken(env.DB, env, tenant);
    const { rootFolderId } = await resolveVerifiedRootFolder(accessToken, tenant);

    if (rootFolderId !== tenant.gdrive_root_folder_id) {
      const now = new Date().toISOString();
      await env.DB.prepare(
        "UPDATE tenants SET gdrive_root_folder_id = ?, updated_at = ? WHERE id = ?"
      )
        .bind(rootFolderId, now, tenant.id)
        .run();
    }

    const probe = await uploadProbeFile(accessToken, rootFolderId);
    let permResult;
    try {
      permResult = await setAnyoneReaderPermission(accessToken, probe.id);
    } finally {
      try {
        const trashResult = await trashDriveFile(accessToken, probe.id);
        if (!trashResult.trashed && trashResult.status !== 404) {
          console.error(
            JSON.stringify({
              event: "gdrive_probe_trash_warning",
              tenantId: tenant.id,
              probeId: probe.id,
              status: trashResult.status,
            })
          );
        }
      } catch (trashErr) {
        console.error(
          JSON.stringify({
            event: "gdrive_probe_trash_failed",
            tenantId: tenant.id,
            probeId: probe.id,
            message: String(trashErr?.message ?? trashErr),
          })
        );
      }
    }

    if (!permResult.ok) {
      if (permResult.restrictedDomain) {
        return jsonResponse(
          {
            ok: false,
            error: "GDRIVE_RESTRICTED_DOMAIN",
            restrictedDomain: true,
            message:
              "Akun Google Workspace ini membatasi izin berbagi tautan publik ('siapa saja yang memiliki link'). Gunakan akun Google yang mengizinkan berbagi tautan.",
          },
          403
        );
      }
      const status = permResult.status >= 400 && permResult.status < 600 ? permResult.status : 502;
      return jsonResponse(
        {
          ok: false,
          error: "GDRIVE_PERMISSION_ERROR",
          restrictedDomain: false,
          message: "Gagal menguji izin berbagi tautan pada Google Drive.",
        },
        status
      );
    }

    return jsonResponse({
      ok: true,
      email: tenant.gdrive_email,
      rootFolderId,
      linkSharingOk: true,
    });
  } catch (err) {
    if (err instanceof GDriveError) {
      return jsonResponse({ ok: false, error: err.code, message: err.message }, err.status);
    }
    throw err;
  }
}
