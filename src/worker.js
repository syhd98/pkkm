import {
  applySecurityHeaders,
  escapeHtml,
  htmlResponse,
  isValidSlug,
  jsonResponse,
} from "./lib/http.js";
import { RepoError, getTenantBySlug } from "./db/tenantRepo.js";
import {
  handleSuperAuditLogs,
  handleSuperChangePassword,
  handleSuperCreateTenant,
  handleSuperDeleteTenant,
  handleSuperExportTenant,
  handleSuperListTenantPeriods,
  handleSuperListTenants,
  handleSuperLogin,
  handleSuperLogout,
  handleSuperMe,
  handleSuperPatchTenant,
  handleSuperResetAdminPassword,
  handleSuperRestorePeriod,
} from "./routes/super.js";
import {
  handleTenantBootstrap,
  handleTenantChangePassword,
  handleTenantLogin,
  handleTenantLogout,
  handleTenantMe,
} from "./routes/tenantAuth.js";
import {
  handleCreateUser,
  handleListUsers,
  handlePatchUser,
  handleResetUserPassword,
  handleServeAsset,
  handleTenantAuditLogs,
  handleTenantExport,
  handleUpdateSettings,
  handleUploadAsset,
} from "./routes/tenantSettings.js";
import {
  handleActivatePeriod,
  handleCopyPeriodEvidence,
  handleCreatePeriod,
  handleDeletePeriod,
  handleListPeriods,
  handleLockPeriod,
  handlePatchPeriod,
} from "./routes/periods.js";
import {
  handleDeleteEvidence,
  handleFinalizeUpload,
  handleInitUpload,
  handleListEvidence,
  handleRenameEvidence,
  handleUploadChunk,
  runScheduledCleanup,
} from "./routes/evidence.js";
import {
  handleGetAssessment,
  handleGetCombinedAssessment,
  handleImportAssessment,
  handlePutAssessorMeta,
  handlePutNote,
  handlePutScore,
  handleResetAssessment,
} from "./routes/assessment.js";
import {
  handleGDriveDisconnect,
  handleGDriveOAuthStart,
  handleGDriveTest,
  handleGoogleOAuthCallback,
} from "./routes/gdriveOAuth.js";

function decodeSegment(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new RepoError("INVALID_URL", "Segment URL tidak valid.", 400);
  }
}

function notFound() {
  return jsonResponse({ error: "NOT_FOUND", message: "Endpoint tidak ditemukan." }, 404);
}

function methodNotAllowed() {
  return jsonResponse({ error: "METHOD_NOT_ALLOWED", message: "Metode HTTP tidak diizinkan." }, 405);
}

async function routeSuperApi(request, env, segments) {
  const { method } = request;
  // segments after /api/super
  if (segments.length === 1) {
    const [head] = segments;
    if (head === "login") return method === "POST" ? handleSuperLogin(request, env) : methodNotAllowed();
    if (head === "logout") return method === "POST" ? handleSuperLogout(request) : methodNotAllowed();
    if (head === "me") return method === "GET" ? handleSuperMe(request, env) : methodNotAllowed();
    if (head === "password") {
      return method === "PUT" ? handleSuperChangePassword(request, env) : methodNotAllowed();
    }
    if (head === "tenants") {
      if (method === "GET") return handleSuperListTenants(request, env);
      if (method === "POST") return handleSuperCreateTenant(request, env);
      return methodNotAllowed();
    }
    if (head === "audit-logs") {
      return method === "GET" ? handleSuperAuditLogs(request, env) : methodNotAllowed();
    }
  }

  if (segments.length === 2 && segments[0] === "tenants") {
    const tenantId = decodeSegment(segments[1]);
    if (method === "PATCH") return handleSuperPatchTenant(request, env, tenantId);
    if (method === "DELETE") return handleSuperDeleteTenant(request, env, tenantId);
    return methodNotAllowed();
  }

  if (segments.length === 3 && segments[0] === "tenants") {
    const tenantId = decodeSegment(segments[1]);
    const action = segments[2];
    if (action === "reset-admin-password") {
      return method === "POST"
        ? handleSuperResetAdminPassword(request, env, tenantId)
        : methodNotAllowed();
    }
    if (action === "export") {
      return method === "GET" ? handleSuperExportTenant(request, env, tenantId) : methodNotAllowed();
    }
    if (action === "periods") {
      return method === "GET"
        ? handleSuperListTenantPeriods(request, env, tenantId)
        : methodNotAllowed();
    }
  }

  if (
    segments.length === 5 &&
    segments[0] === "tenants" &&
    segments[2] === "periods" &&
    segments[4] === "restore"
  ) {
    const tenantId = decodeSegment(segments[1]);
    const periodId = decodeSegment(segments[3]);
    return method === "POST"
      ? handleSuperRestorePeriod(request, env, tenantId, periodId)
      : methodNotAllowed();
  }

  return notFound();
}

async function routeTenantApi(request, env, slug, segments) {
  const { method } = request;
  if (segments.length === 1) {
    const [head] = segments;
    if (head === "bootstrap") {
      return method === "GET" ? handleTenantBootstrap(request, env, slug) : methodNotAllowed();
    }
    if (head === "me") {
      return method === "GET" ? handleTenantMe(request, env, slug) : methodNotAllowed();
    }
    if (head === "login") {
      return method === "POST" ? handleTenantLogin(request, env, slug) : methodNotAllowed();
    }
    if (head === "logout") {
      return method === "POST" ? handleTenantLogout(request, env, slug) : methodNotAllowed();
    }
    if (head === "password") {
      return method === "PUT" ? handleTenantChangePassword(request, env, slug) : methodNotAllowed();
    }
    if (head === "settings") {
      return method === "PUT" ? handleUpdateSettings(request, env, slug) : methodNotAllowed();
    }
    if (head === "users") {
      if (method === "GET") return handleListUsers(request, env, slug);
      if (method === "POST") return handleCreateUser(request, env, slug);
      return methodNotAllowed();
    }
    if (head === "periods") {
      if (method === "GET") return handleListPeriods(request, env, slug);
      if (method === "POST") return handleCreatePeriod(request, env, slug);
      return methodNotAllowed();
    }
    if (head === "export") {
      return method === "GET" ? handleTenantExport(request, env, slug) : methodNotAllowed();
    }
    if (head === "audit-logs") {
      return method === "GET" ? handleTenantAuditLogs(request, env, slug) : methodNotAllowed();
    }
    if (head === "assessment") {
      return method === "GET" ? handleGetAssessment(request, env, slug) : methodNotAllowed();
    }
    if (head === "evidence") {
      return method === "GET" ? handleListEvidence(request, env, slug) : methodNotAllowed();
    }
  }

  if (segments.length === 2) {
    const [head, rawId] = segments;
    const id = decodeSegment(rawId);
    if (head === "assessment") {
      if (id === "combined") {
        return method === "GET"
          ? handleGetCombinedAssessment(request, env, slug)
          : methodNotAllowed();
      }
      if (id === "score") {
        return method === "PUT" ? handlePutScore(request, env, slug) : methodNotAllowed();
      }
      if (id === "note") {
        return method === "PUT" ? handlePutNote(request, env, slug) : methodNotAllowed();
      }
      if (id === "meta") {
        return method === "PUT" ? handlePutAssessorMeta(request, env, slug) : methodNotAllowed();
      }
      if (id === "import") {
        return method === "POST" ? handleImportAssessment(request, env, slug) : methodNotAllowed();
      }
      if (id === "reset") {
        return method === "POST" ? handleResetAssessment(request, env, slug) : methodNotAllowed();
      }
      return notFound();
    }
    if (head === "users") {
      return method === "PATCH" ? handlePatchUser(request, env, slug, id) : methodNotAllowed();
    }
    if (head === "assets") {
      if (method === "POST") return handleUploadAsset(request, env, slug, id);
      if (method === "GET") return handleServeAsset(request, env, slug, id);
      return methodNotAllowed();
    }
    if (head === "evidence") {
      if (id === "init-upload") {
        return method === "POST" ? handleInitUpload(request, env, slug) : methodNotAllowed();
      }
      if (id === "upload-chunk") {
        return method === "POST" ? handleUploadChunk(request, env, slug) : methodNotAllowed();
      }
      if (id === "finalize") {
        return method === "POST" ? handleFinalizeUpload(request, env, slug) : methodNotAllowed();
      }
      if (method === "PATCH") return handleRenameEvidence(request, env, slug, id);
      if (method === "DELETE") return handleDeleteEvidence(request, env, slug, id);
      return methodNotAllowed();
    }
    if (head === "periods") {
      if (method === "PATCH") return handlePatchPeriod(request, env, slug, id);
      if (method === "DELETE") return handleDeletePeriod(request, env, slug, id);
      return methodNotAllowed();
    }
    if (head === "gdrive") {
      if (id === "disconnect") {
        return method === "POST" ? handleGDriveDisconnect(request, env, slug) : methodNotAllowed();
      }
      if (id === "test") {
        return method === "POST" ? handleGDriveTest(request, env, slug) : methodNotAllowed();
      }
      return notFound();
    }
  }

  if (segments.length === 3) {
    const [head, rawId, action] = segments;
    const id = decodeSegment(rawId);
    if (head === "gdrive" && id === "oauth" && action === "start") {
      return method === "GET" ? handleGDriveOAuthStart(request, env, slug) : methodNotAllowed();
    }
    if (head === "users" && action === "reset-password") {
      return method === "POST"
        ? handleResetUserPassword(request, env, slug, id)
        : methodNotAllowed();
    }
    if (head === "periods" && action === "activate") {
      return method === "POST" ? handleActivatePeriod(request, env, slug, id) : methodNotAllowed();
    }
    if (head === "periods" && action === "lock") {
      return method === "POST" ? handleLockPeriod(request, env, slug, id) : methodNotAllowed();
    }
    if (head === "periods" && action === "copy-evidence") {
      return method === "POST"
        ? handleCopyPeriodEvidence(request, env, slug, id)
        : methodNotAllowed();
    }
  }

  return notFound();
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function checkCsrfMutationGuard(request, env) {
  if (!MUTATING_METHODS.has(request.method)) return null;

  const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return jsonResponse(
      { error: "CSRF_FORBIDDEN", message: "Permintaan lintas situs ditolak." },
      403
    );
  }

  const rawOrigin = request.headers.get("Origin");
  if (rawOrigin !== null) {
    const trimmedOrigin = rawOrigin.trim();
    const allowedOrigins = new Set([new URL(request.url).origin]);
    const configuredOrigin =
      typeof env?.APP_ORIGIN === "string" ? env.APP_ORIGIN.trim() : "";
    if (configuredOrigin) {
      try {
        allowedOrigins.add(new URL(configuredOrigin).origin);
      } catch {
        // Ignore malformed APP_ORIGIN here; OAuth config validator handles it explicitly
      }
    }
    if (!trimmedOrigin || trimmedOrigin === "null" || !allowedOrigins.has(trimmedOrigin)) {
      return jsonResponse(
        { error: "CSRF_ORIGIN_MISMATCH", message: "Origin permintaan tidak diizinkan." },
        403
      );
    }
  }

  const baseCt = (request.headers.get("Content-Type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (baseCt === "application/x-www-form-urlencoded" || baseCt === "text/plain") {
    return jsonResponse(
      {
        error: "UNSUPPORTED_MEDIA_TYPE",
        message: "Tipe konten form tidak diizinkan pada endpoint API.",
      },
      415
    );
  }

  return null;
}

async function handleApiRequest(request, env, pathname) {
  const csrfError = checkCsrfMutationGuard(request, env);
  if (csrfError) return csrfError;

  const parts = pathname.split("/").filter(Boolean); // ["api", ...]
  if (parts[1] === "super") {
    return routeSuperApi(request, env, parts.slice(2));
  }
  if (
    parts[1] === "oauth" &&
    parts.length === 4 &&
    parts[2] === "google" &&
    parts[3] === "callback"
  ) {
    return request.method === "GET"
      ? handleGoogleOAuthCallback(request, env)
      : methodNotAllowed();
  }
  if (parts[1] === "m" && parts.length >= 4) {
    const slug = decodeSegment(parts[2]).toLowerCase();
    return routeTenantApi(request, env, slug, parts.slice(3));
  }
  return notFound();
}

function renderPortalNotFoundHtml(slug) {
  const safeSlug = escapeHtml(slug || "");
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Madrasah Tidak Ditemukan — PKKM SaaS</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,sans-serif;background:#f4f8f6;color:#0f172a;padding:24px}
  .card{max-width:440px;width:100%;background:#fff;border:1px solid #d7e4dd;border-radius:16px;padding:32px;text-align:center;box-shadow:0 12px 32px rgba(15,61,33,.08)}
  h1{margin:0 0 8px;font-size:22px;color:#0f3d21}
  p{margin:0 0 20px;color:#475569;font-size:14px;line-height:1.5}
  code{background:#ecfdf5;color:#14532d;padding:2px 6px;border-radius:6px;font-size:13px}
  a{display:inline-block;padding:10px 18px;border-radius:10px;background:#166534;color:#fff;text-decoration:none;font-weight:600;font-size:14px}
</style>
</head>
<body>
  <main class="card">
    <h1>Portal Madrasah Tidak Ditemukan</h1>
    <p>Alamat workspace <code>/m/${safeSlug}</code> tidak terdaftar atau tidak valid.</p>
    <a href="/">Kembali ke Beranda</a>
  </main>
</body>
</html>`;
}

const STATIC_HTML_ROUTES = new Map([
  ["/", "/index.html"],
  ["/index.html", "/index.html"],
  ["/privacy", "/privacy.html"],
  ["/privacy/", "/privacy.html"],
  ["/privacy.html", "/privacy.html"],
  ["/terms", "/terms.html"],
  ["/terms/", "/terms.html"],
  ["/terms.html", "/terms.html"],
  ["/superadmin", "/superadmin.html"],
  ["/superadmin/", "/superadmin.html"],
  ["/superadmin.html", "/superadmin.html"],
  ["/portal.html", "/portal.html"],
]);

async function serveStaticHtmlAsset(request, env, assetPath) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return methodNotAllowed();
  }
  if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
    const assetUrl = new URL(assetPath, request.url);
    const assetRes = await env.ASSETS.fetch(
      new Request(assetUrl, { method: request.method })
    );
    return applySecurityHeaders(assetRes);
  }
  return notFound();
}

async function handlePortalPage(request, env, pathname) {
  const parts = pathname.split("/").filter(Boolean); // ["m", slug]
  if (parts.length !== 2) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return methodNotAllowed();
  }
  const slug = decodeSegment(parts[1]).toLowerCase();
  if (!isValidSlug(slug)) {
    return htmlResponse(renderPortalNotFoundHtml(slug), 404);
  }
  const tenant = await getTenantBySlug(env.DB, slug);
  if (!tenant) {
    return htmlResponse(renderPortalNotFoundHtml(slug), 404);
  }
  return serveStaticHtmlAsset(request, env, "/portal.html");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/")) {
        return await handleApiRequest(request, env, url.pathname);
      }

      const mappedHtmlAsset = STATIC_HTML_ROUTES.get(url.pathname);
      if (mappedHtmlAsset) {
        return await serveStaticHtmlAsset(request, env, mappedHtmlAsset);
      }

      if (url.pathname.startsWith("/m/")) {
        const portalRes = await handlePortalPage(request, env, url.pathname);
        if (portalRes) return portalRes;
      }

      if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
        const assetRes = await env.ASSETS.fetch(request);
        return applySecurityHeaders(assetRes);
      }

      return notFound();
    } catch (err) {
      if (err instanceof RepoError) {
        return jsonResponse({ error: err.code, message: err.message }, err.status);
      }
      if (err?.name === "HttpBodyError" && Number.isInteger(err.status)) {
        return jsonResponse({ error: err.code || "BAD_REQUEST", message: err.message }, err.status);
      }
      console.error(
        JSON.stringify({
          event: "unhandled_error",
          method: request.method,
          path: url.pathname,
          message: String(err?.message ?? err),
        })
      );
      return jsonResponse(
        { error: "INTERNAL_ERROR", message: "Terjadi kesalahan internal server." },
        500
      );
    }
  },

  async scheduled(_event, env, ctx) {
    const task = runScheduledCleanup(env).catch((err) => {
      console.error(
        JSON.stringify({
          event: "scheduled_cleanup_error",
          message: String(err?.message ?? err),
        })
      );
    });
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(task);
    } else {
      await task;
    }
  },
};
