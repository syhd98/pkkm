import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/worker.js";
import { hashPassword, OAUTH_NONCE_COOKIE } from "../src/lib/auth.js";
import { decryptSecret, encryptSecret } from "../src/lib/crypto.js";

const ORIGIN = "https://pkkm-test.example";

function jsonRes(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function getSetCookies(response) {
  if (typeof response.headers.getSetCookie === "function") {
    return response.headers.getSetCookie();
  }
  const single = response.headers.get("Set-Cookie");
  return single ? [single] : [];
}

function parseSetCookiePairs(response) {
  const pairs = {};
  for (const raw of getSetCookies(response)) {
    const first = raw.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) {
      pairs[first.slice(0, eq).trim()] = first.slice(eq + 1);
    }
  }
  return pairs;
}

async function req(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (opts.cookie) headers.set("Cookie", opts.cookie);
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    opts.body = JSON.stringify(opts.json);
  }
  if (!headers.has("CF-Connecting-IP")) {
    headers.set("CF-Connecting-IP", opts.ip || "203.0.113.55");
  }
  const targetEnv = opts.env;
  const url = `${ORIGIN}${path}`;
  const init = {
    method: opts.method || "GET",
    headers,
    body: opts.body,
    redirect: "manual",
  };
  if (targetEnv) {
    return worker.fetch(new Request(url, init), targetEnv);
  }
  return SELF.fetch(url, init);
}

async function resetDb() {
  await env.DB.exec("PRAGMA foreign_keys = ON;");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM upload_sessions"),
    env.DB.prepare("DELETE FROM oauth_states"),
    env.DB.prepare("DELETE FROM tenant_drive_folders"),
    env.DB.prepare("DELETE FROM audit_logs"),
    env.DB.prepare("DELETE FROM evidence_files"),
    env.DB.prepare("DELETE FROM indicator_scores"),
    env.DB.prepare("DELETE FROM indicator_notes"),
    env.DB.prepare("DELETE FROM period_assessors"),
    env.DB.prepare("DELETE FROM assessment_periods"),
    env.DB.prepare("DELETE FROM users"),
    env.DB.prepare(
      "UPDATE tenants SET current_school_logo_asset_id = NULL, current_pkkm_logo_asset_id = NULL"
    ),
    env.DB.prepare("DELETE FROM tenant_assets"),
    env.DB.prepare("DELETE FROM tenants"),
    env.DB.prepare("DELETE FROM login_rate_limits"),
    env.DB.prepare("DELETE FROM super_admins"),
  ]);
}

async function seedTenantFixture({
  slug = "alpha-mts",
  name = "MTs Alpha Nusantara",
  status = "active",
  subscriptionUntil = null,
} = {}) {
  const now = new Date().toISOString();
  const tenantId = crypto.randomUUID();
  const periodId = crypto.randomUUID();
  const adminId = crypto.randomUUID();
  const assessorId = crypto.randomUUID();
  const adminHashed = await hashPassword("AdminPass!1");
  const assessorHashed = await hashPassword("AsesorPass!1");

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO tenants (
        id, slug, name, level, status, subscription_until, created_at, updated_at
      ) VALUES (?, ?, ?, 'MTs', ?, ?, ?, ?)`
    ).bind(tenantId, slug, name, status, subscriptionUntil, now, now),
    env.DB.prepare(
      `INSERT INTO assessment_periods (
        id, tenant_id, template_version, label, year_label, pkkm_mode,
        madrasah_name_snapshot, is_active, is_locked, created_at, updated_at
      ) VALUES (?, ?, 'juknis_1111_2019_v1', 'PKKM 2026', '2026', 'tahunan', ?, 1, 0, ?, ?)`
    ).bind(periodId, tenantId, name, now, now),
    env.DB.prepare(
      `INSERT INTO users (
        id, tenant_id, username, display_name, role, password_salt, password_hash,
        session_version, is_active, created_at, updated_at
      ) VALUES (?, ?, 'admin', 'Admin Madrasah', 'admin', ?, ?, 1, 1, ?, ?)`
    ).bind(adminId, tenantId, adminHashed.salt, adminHashed.hash, now, now),
    env.DB.prepare(
      `INSERT INTO users (
        id, tenant_id, username, display_name, role, password_salt, password_hash,
        session_version, is_active, created_at, updated_at
      ) VALUES (?, ?, 'asesor1', 'Asesor Satu', 'assessor', ?, ?, 1, 1, ?, ?)`
    ).bind(assessorId, tenantId, assessorHashed.salt, assessorHashed.hash, now, now),
  ]);

  return { tenantId, slug, name, periodId, adminId, assessorId };
}

async function loginTenant(slug, username, password) {
  const res = await req(`/api/m/${slug}/login`, {
    method: "POST",
    json: { username, password },
  });
  expect(res.status).toBe(200);
  const pairs = parseSetCookiePairs(res);
  const name = `pkkm_sess_${slug}`;
  expect(pairs[name]).toBeTruthy();
  return `${name}=${pairs[name]}`;
}

async function startOAuth(slug, adminCookie) {
  const res = await req(`/api/m/${slug}/gdrive/oauth/start`, { cookie: adminCookie });
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get("Location"));
  const state = location.searchParams.get("state");
  const setCookies = getSetCookies(res);
  const nonceCookieHeader = setCookies.find((c) => c.startsWith(`${OAUTH_NONCE_COOKIE}=`));
  const pairs = parseSetCookiePairs(res);
  return {
    res,
    location,
    state,
    nonceValue: pairs[OAUTH_NONCE_COOKIE],
    nonceCookieHeader,
    nonceCookie: `${OAUTH_NONCE_COOKIE}=${pairs[OAUTH_NONCE_COOKIE]}`,
  };
}

function createDriveMock({
  email = "operator@yayasan.example",
  refreshToken = "1//refresh-token-value",
  accessToken = "ya29.access-token",
  existingFolders = {},
  createdRootId = "root-folder-new",
  probeId = "probe-file-1",
  permissionStatus = 200,
  tokenRefreshError = null,
} = {}) {
  const calls = [];
  const folders = new Map(Object.entries(existingFolders)); // id -> { id, trashed }

  const mock = vi.fn(async (url, init = {}) => {
    const urlStr = String(url);
    const parsed = new URL(urlStr);
    const method = init.method || "GET";
    calls.push({ url: urlStr, method, body: init.body, headers: init.headers });

    if (urlStr === "https://oauth2.googleapis.com/token") {
      const params = new URLSearchParams(String(init.body));
      const grantType = params.get("grant_type");
      if (grantType === "authorization_code") {
        return jsonRes({
          access_token: accessToken,
          refresh_token: refreshToken,
          token_type: "Bearer",
        });
      }
      if (grantType === "refresh_token") {
        if (tokenRefreshError) {
          return jsonRes(tokenRefreshError, 400);
        }
        return jsonRes({ access_token: accessToken, token_type: "Bearer" });
      }
    }

    if (urlStr === "https://oauth2.googleapis.com/revoke") {
      throw new Error("MUST NEVER call oauth2.googleapis.com/revoke");
    }

    if (urlStr === "https://openidconnect.googleapis.com/v1/userinfo") {
      return jsonRes({ email });
    }

    if (method === "GET" && parsed.pathname === "/drive/v3/files") {
      // Folder lookup by appProperties
      return jsonRes({ files: [] });
    }

    if (method === "POST" && parsed.pathname === "/drive/v3/files") {
      return jsonRes({ id: createdRootId, name: "PKKM - Root" });
    }

    if (method === "GET" && parsed.pathname.startsWith("/drive/v3/files/")) {
      const id = parsed.pathname.split("/").pop();
      const folder = folders.get(id);
      if (!folder) {
        return jsonRes({ error: { code: 404, message: "File not found" } }, 404);
      }
      return jsonRes({
        id: folder.id,
        name: folder.name || "PKKM - Root",
        mimeType: "application/vnd.google-apps.folder",
        trashed: Boolean(folder.trashed),
        parents: [],
        appProperties: { pkkmRole: "tenant_root" },
      });
    }

    if (method === "POST" && parsed.pathname === "/upload/drive/v3/files") {
      return jsonRes({ id: probeId });
    }

    if (method === "POST" && parsed.pathname.endsWith("/permissions")) {
      if (permissionStatus === 200) {
        return jsonRes({ id: "anyoneWithLink" }, 200);
      }
      return jsonRes({ error: { code: permissionStatus, message: "Permission denied" } }, permissionStatus);
    }

    if (method === "PATCH" && parsed.pathname.startsWith("/drive/v3/files/")) {
      const id = parsed.pathname.split("/").pop();
      return jsonRes({ id, trashed: true }, 200);
    }

    throw new Error(`Unexpected fetch call: ${method} ${urlStr}`);
  });

  return { mock, calls };
}

describe("Google Drive OAuth routes", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDb();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe("GET /api/m/:slug/gdrive/oauth/start", () => {
    it("enforces admin RBAC, active subscription, and fails closed when env vars are missing", async () => {
      const tenant = await seedTenantFixture();
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");
      const assessorCookie = await loginTenant(tenant.slug, "asesor1", "AsesorPass!1");

      const unauthRes = await req(`/api/m/${tenant.slug}/gdrive/oauth/start`);
      expect(unauthRes.status).toBe(401);

      const assessorRes = await req(`/api/m/${tenant.slug}/gdrive/oauth/start`, {
        cookie: assessorCookie,
      });
      expect(assessorRes.status).toBe(403);

      const methodRes = await req(`/api/m/${tenant.slug}/gdrive/oauth/start`, {
        method: "POST",
        cookie: adminCookie,
      });
      expect(methodRes.status).toBe(405);

      // Missing Google OAuth credentials must fail closed with 500
      const missingCredsRes = await req(`/api/m/${tenant.slug}/gdrive/oauth/start`, {
        cookie: adminCookie,
        env: { ...env, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" },
      });
      expect(missingCredsRes.status).toBe(500);

      // Expired subscription -> 402
      const expiredTenant = await seedTenantFixture({
        slug: "expired-mts",
        subscriptionUntil: "2020-01-01T00:00:00.000Z",
      });
      const expiredAdminCookie = await loginTenant(expiredTenant.slug, "admin", "AdminPass!1");
      const expiredRes = await req(`/api/m/${expiredTenant.slug}/gdrive/oauth/start`, {
        cookie: expiredAdminCookie,
      });
      expect(expiredRes.status).toBe(402);
    });

    it("stores oauth_states row with 10-minute expiry, sets hardened nonce cookie, and redirects to Google", async () => {
      const tenant = await seedTenantFixture();
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");

      const started = await startOAuth(tenant.slug, adminCookie);
      expect(started.location.origin).toBe("https://accounts.google.com");
      expect(started.location.pathname).toBe("/o/oauth2/v2/auth");
      expect(started.location.searchParams.get("client_id")).toBe(env.GOOGLE_CLIENT_ID);
      expect(started.location.searchParams.get("redirect_uri")).toBe(
        `${env.APP_ORIGIN}/api/oauth/google/callback`
      );
      expect(started.location.searchParams.get("scope")).toBe(
        "https://www.googleapis.com/auth/drive.file openid email"
      );
      expect(started.state).toMatch(/^[0-9a-f]{64}$/);
      expect(started.nonceValue).toBe(started.state);

      expect(started.nonceCookieHeader).toContain("HttpOnly");
      expect(started.nonceCookieHeader).toContain("SameSite=Lax");
      expect(started.nonceCookieHeader).toContain("Path=/");
      expect(started.nonceCookieHeader).toContain("Max-Age=600");
      expect(started.nonceCookieHeader).toContain("Secure");

      const row = await env.DB.prepare("SELECT * FROM oauth_states WHERE nonce = ?")
        .bind(started.state)
        .first();
      expect(row).toBeTruthy();
      expect(row.tenant_id).toBe(tenant.tenantId);
      expect(row.slug).toBe(tenant.slug);
      expect(row.user_id).toBe(tenant.adminId);
      const ttlMs = Date.parse(row.expires_at) - Date.parse(row.created_at);
      expect(ttlMs).toBe(10 * 60 * 1000);
    });
  });

  describe("GET /api/oauth/google/callback — CSRF & replay protection", () => {
    it("rejects missing or mismatched pkkm_oauth_nonce cookie with 403 without consuming DB row or calling Google", async () => {
      const tenant = await seedTenantFixture();
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");
      const started = await startOAuth(tenant.slug, adminCookie);

      const drive = createDriveMock({ createdRootId: "root-after-csrf" });
      globalThis.fetch = drive.mock;

      // Missing cookie
      const missingRes = await req(
        `/api/oauth/google/callback?code=auth-code&state=${started.state}`
      );
      expect(missingRes.status).toBe(403);
      expect(drive.calls).toHaveLength(0);

      // Mismatched cookie
      const mismatchRes = await req(
        `/api/oauth/google/callback?code=auth-code&state=${started.state}`,
        { cookie: `${OAUTH_NONCE_COOKIE}=${"a".repeat(64)}` }
      );
      expect(mismatchRes.status).toBe(403);
      expect(drive.calls).toHaveLength(0);

      // Missing state
      const noStateRes = await req("/api/oauth/google/callback?code=auth-code", {
        cookie: started.nonceCookie,
      });
      expect(noStateRes.status).toBe(403);
      expect(drive.calls).toHaveLength(0);

      // DB row must remain unconsumed after 403s
      const stillThere = await env.DB.prepare("SELECT nonce FROM oauth_states WHERE nonce = ?")
        .bind(started.state)
        .first();
      expect(stillThere?.nonce).toBe(started.state);

      // Legitimate callback with matching cookie still succeeds
      const okRes = await req(`/api/oauth/google/callback?code=auth-code&state=${started.state}`, {
        cookie: started.nonceCookie,
      });
      expect(okRes.status).toBe(302);
      expect(okRes.headers.get("Location")).toBe(`/m/${tenant.slug}#settings?gdrive=connected`);
      expect(getSetCookies(okRes).some((c) => c.startsWith(`${OAUTH_NONCE_COOKIE}=;`) && c.includes("Max-Age=0"))).toBe(true);

      // Replay with the exact same state and cookie must return 400
      const replayCallsBefore = drive.calls.length;
      const replayRes = await req(
        `/api/oauth/google/callback?code=auth-code&state=${started.state}`,
        { cookie: started.nonceCookie }
      );
      expect(replayRes.status).toBe(400);
      expect(drive.calls.length).toBe(replayCallsBefore);
    });

    it("rejects expired oauth_states row with 400 and clears cookie", async () => {
      const tenant = await seedTenantFixture();
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");
      const started = await startOAuth(tenant.slug, adminCookie);

      await env.DB.prepare("UPDATE oauth_states SET expires_at = ? WHERE nonce = ?")
        .bind("2020-01-01T00:00:00.000Z", started.state)
        .run();

      const drive = createDriveMock();
      globalThis.fetch = drive.mock;

      const res = await req(`/api/oauth/google/callback?code=auth-code&state=${started.state}`, {
        cookie: started.nonceCookie,
      });
      expect(res.status).toBe(400);
      expect(drive.calls).toHaveLength(0);
      expect(getSetCookies(res).some((c) => c.includes("Max-Age=0"))).toBe(true);
    });

    it("handles Google ?error=access_denied cleanly", async () => {
      const tenant = await seedTenantFixture();
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");
      const started = await startOAuth(tenant.slug, adminCookie);

      // Without state -> 400
      const noStateErr = await req("/api/oauth/google/callback?error=access_denied");
      expect(noStateErr.status).toBe(400);

      // With mismatched cookie -> 403 and row intact
      const mismatchErr = await req(
        `/api/oauth/google/callback?error=access_denied&state=${started.state}`,
        { cookie: `${OAUTH_NONCE_COOKIE}=${"b".repeat(64)}` }
      );
      expect(mismatchErr.status).toBe(403);

      // With valid state & cookie -> consumes row, clears cookie, redirects to denied
      const deniedRes = await req(
        `/api/oauth/google/callback?error=access_denied&state=${started.state}`,
        { cookie: started.nonceCookie }
      );
      expect(deniedRes.status).toBe(302);
      expect(deniedRes.headers.get("Location")).toBe(`/m/${tenant.slug}#settings?gdrive=denied`);
      expect(getSetCookies(deniedRes).some((c) => c.includes("Max-Age=0"))).toBe(true);
      const consumed = await env.DB.prepare("SELECT nonce FROM oauth_states WHERE nonce = ?")
        .bind(started.state)
        .first();
      expect(consumed).toBeNull();
    });

    it("rejects callback when Google omits refresh_token with 400", async () => {
      const tenant = await seedTenantFixture();
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");
      const started = await startOAuth(tenant.slug, adminCookie);

      const drive = createDriveMock({ refreshToken: "" });
      globalThis.fetch = drive.mock;

      const res = await req(`/api/oauth/google/callback?code=auth-code&state=${started.state}`, {
        cookie: started.nonceCookie,
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toBe("GDRIVE_REFRESH_TOKEN_MISSING");
      expect(getSetCookies(res).some((c) => c.includes("Max-Age=0"))).toBe(true);
    });

    it("rejects callback when tenant is suspended, subscription expired, or admin deactivated", async () => {
      const t1 = await seedTenantFixture({ slug: "susp-mts" });
      const admin1 = await loginTenant(t1.slug, "admin", "AdminPass!1");
      const s1 = await startOAuth(t1.slug, admin1);
      await env.DB.prepare("UPDATE tenants SET status = 'suspended' WHERE id = ?")
        .bind(t1.tenantId)
        .run();

      const resSusp = await req(`/api/oauth/google/callback?code=c1&state=${s1.state}`, {
        cookie: s1.nonceCookie,
      });
      expect(resSusp.status).toBe(403);

      const t2 = await seedTenantFixture({ slug: "exp-cb-mts" });
      const admin2 = await loginTenant(t2.slug, "admin", "AdminPass!1");
      const s2 = await startOAuth(t2.slug, admin2);
      await env.DB.prepare("UPDATE tenants SET subscription_until = ? WHERE id = ?")
        .bind("2020-01-01T00:00:00.000Z", t2.tenantId)
        .run();

      const resExp = await req(`/api/oauth/google/callback?code=c2&state=${s2.state}`, {
        cookie: s2.nonceCookie,
      });
      expect(resExp.status).toBe(402);

      const t3 = await seedTenantFixture({ slug: "deact-mts" });
      const admin3 = await loginTenant(t3.slug, "admin", "AdminPass!1");
      const s3 = await startOAuth(t3.slug, admin3);
      await env.DB.prepare("UPDATE users SET is_active = 0 WHERE id = ?")
        .bind(t3.adminId)
        .run();

      const resDeact = await req(`/api/oauth/google/callback?code=c3&state=${s3.state}`, {
        cookie: s3.nonceCookie,
      });
      expect(resDeact.status).toBe(403);
    });
  });

  describe("safe disconnect & account reconnect/switch", () => {
    it("disconnects without calling revoke, preserves folder caches, and reuses them on same-email reconnect", async () => {
      const tenant = await seedTenantFixture();
      const other = await seedTenantFixture({ slug: "other-mts", name: "MTs Lain" });
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");
      const assessorCookie = await loginTenant(tenant.slug, "asesor1", "AsesorPass!1");

      // Initial connect
      const s1 = await startOAuth(tenant.slug, adminCookie);
      const drive1 = createDriveMock({
        email: "Operator.Satu@Yayasan.Example",
        refreshToken: "1//first-refresh",
        createdRootId: "root-orig-1",
      });
      globalThis.fetch = drive1.mock;

      const cb1 = await req(`/api/oauth/google/callback?code=code-1&state=${s1.state}`, {
        cookie: s1.nonceCookie,
      });
      expect(cb1.status).toBe(302);

      const row1 = await env.DB.prepare("SELECT * FROM tenants WHERE id = ?")
        .bind(tenant.tenantId)
        .first();
      expect(row1.gdrive_status).toBe("connected");
      expect(row1.gdrive_email).toBe("operator.satu@yayasan.example");
      expect(row1.gdrive_root_folder_id).toBe("root-orig-1");
      expect(row1.gdrive_refresh_token_enc).not.toBe("1//first-refresh");
      expect(await decryptSecret(row1.gdrive_refresh_token_enc, env.TOKEN_ENCRYPTION_KEY)).toBe(
        "1//first-refresh"
      );

      // Seed cached period & indicator folders for both tenants
      const now = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare("UPDATE assessment_periods SET gdrive_folder_id = 'per-fold-1' WHERE id = ?").bind(
          tenant.periodId
        ),
        env.DB.prepare(
          `INSERT INTO tenant_drive_folders (tenant_id, period_id, folder_key, drive_folder_id, updated_at)
           VALUES (?, ?, '1.1.1', 'ind-fold-111', ?)`
        ).bind(tenant.tenantId, tenant.periodId, now),
        env.DB.prepare("UPDATE assessment_periods SET gdrive_folder_id = 'other-per-fold' WHERE id = ?").bind(
          other.periodId
        ),
        env.DB.prepare(
          `INSERT INTO tenant_drive_folders (tenant_id, period_id, folder_key, drive_folder_id, updated_at)
           VALUES (?, ?, '1.1.1', 'other-ind-fold', ?)`
        ).bind(other.tenantId, other.periodId, now),
      ]);

      // RBAC checks on disconnect
      const unauthDisc = await req(`/api/m/${tenant.slug}/gdrive/disconnect`, { method: "POST" });
      expect(unauthDisc.status).toBe(401);
      const assessorDisc = await req(`/api/m/${tenant.slug}/gdrive/disconnect`, {
        method: "POST",
        cookie: assessorCookie,
      });
      expect(assessorDisc.status).toBe(403);

      // Safe disconnect must NEVER call fetch / oauth2.googleapis.com/revoke
      const forbidFetch = vi.fn(async () => {
        throw new Error("Disconnect must not make outbound HTTP requests");
      });
      globalThis.fetch = forbidFetch;

      const discRes = await req(`/api/m/${tenant.slug}/gdrive/disconnect`, {
        method: "POST",
        cookie: adminCookie,
      });
      expect(discRes.status).toBe(200);
      expect(forbidFetch).not.toHaveBeenCalled();

      const afterDisc = await env.DB.prepare("SELECT * FROM tenants WHERE id = ?")
        .bind(tenant.tenantId)
        .first();
      expect(afterDisc.gdrive_status).toBe("disconnected");
      expect(afterDisc.gdrive_refresh_token_enc).toBe("");
      expect(afterDisc.gdrive_email).toBe("operator.satu@yayasan.example");
      expect(afterDisc.gdrive_root_folder_id).toBe("root-orig-1");

      const cachedPeriodAfterDisc = await env.DB.prepare(
        "SELECT gdrive_folder_id FROM assessment_periods WHERE id = ?"
      )
        .bind(tenant.periodId)
        .first();
      expect(cachedPeriodAfterDisc.gdrive_folder_id).toBe("per-fold-1");

      const cachedIndAfterDisc = await env.DB.prepare(
        "SELECT drive_folder_id FROM tenant_drive_folders WHERE tenant_id = ?"
      )
        .bind(tenant.tenantId)
        .first();
      expect(cachedIndAfterDisc.drive_folder_id).toBe("ind-fold-111");

      // Reconnect SAME email (different casing) -> verifies existing root folder & preserves caches
      const s2 = await startOAuth(tenant.slug, adminCookie);
      const drive2 = createDriveMock({
        email: "OPERATOR.SATU@YAYASAN.EXAMPLE",
        refreshToken: "1//second-refresh",
        existingFolders: { "root-orig-1": { id: "root-orig-1", trashed: false } },
        createdRootId: "should-not-create",
      });
      globalThis.fetch = drive2.mock;

      const cb2 = await req(`/api/oauth/google/callback?code=code-2&state=${s2.state}`, {
        cookie: s2.nonceCookie,
      });
      expect(cb2.status).toBe(302);
      expect(drive2.calls.some((c) => c.method === "GET" && c.url.includes("/drive/v3/files/root-orig-1"))).toBe(true);
      expect(drive2.calls.some((c) => c.method === "POST" && c.url.includes("/drive/v3/files"))).toBe(false);

      const afterSame = await env.DB.prepare("SELECT * FROM tenants WHERE id = ?")
        .bind(tenant.tenantId)
        .first();
      expect(afterSame.gdrive_status).toBe("connected");
      expect(afterSame.gdrive_root_folder_id).toBe("root-orig-1");
      expect(
        await decryptSecret(afterSame.gdrive_refresh_token_enc, env.TOKEN_ENCRYPTION_KEY)
      ).toBe("1//second-refresh");

      const samePeriod = await env.DB.prepare(
        "SELECT gdrive_folder_id FROM assessment_periods WHERE id = ?"
      )
        .bind(tenant.periodId)
        .first();
      expect(samePeriod.gdrive_folder_id).toBe("per-fold-1");

      const sameInd = await env.DB.prepare(
        "SELECT drive_folder_id FROM tenant_drive_folders WHERE tenant_id = ?"
      )
        .bind(tenant.tenantId)
        .first();
      expect(sameInd.drive_folder_id).toBe("ind-fold-111");

      // Reconnect SAME email when old root folder is trashed -> recreates root folder
      const s3 = await startOAuth(tenant.slug, adminCookie);
      const drive3 = createDriveMock({
        email: "operator.satu@yayasan.example",
        refreshToken: "1//third-refresh",
        existingFolders: { "root-orig-1": { id: "root-orig-1", trashed: true } },
        createdRootId: "root-recreated-1",
      });
      globalThis.fetch = drive3.mock;
      const cb3 = await req(`/api/oauth/google/callback?code=code-3&state=${s3.state}`, {
        cookie: s3.nonceCookie,
      });
      expect(cb3.status).toBe(302);
      const afterTrashed = await env.DB.prepare("SELECT gdrive_root_folder_id FROM tenants WHERE id = ?")
        .bind(tenant.tenantId)
        .first();
      expect(afterTrashed.gdrive_root_folder_id).toBe("root-recreated-1");

      // Verify audit logs recorded connect + disconnect actions
      const audits = await env.DB.prepare(
        "SELECT action FROM audit_logs WHERE tenant_id = ? ORDER BY created_at ASC"
      )
        .bind(tenant.tenantId)
        .all();
      const actions = (audits.results || []).map((r) => r.action);
      expect(actions).toContain("gdrive.connect");
      expect(actions).toContain("gdrive.disconnect");

      // Ensure other tenant's cache was untouched
      const otherInd = await env.DB.prepare(
        "SELECT drive_folder_id FROM tenant_drive_folders WHERE tenant_id = ?"
      )
        .bind(other.tenantId)
        .first();
      expect(otherInd.drive_folder_id).toBe("other-ind-fold");
    });

    it("clears tenant_drive_folders and assessment_periods.gdrive_folder_id only when switching to a different Google email", async () => {
      const tenant = await seedTenantFixture();
      const other = await seedTenantFixture({ slug: "other-switch", name: "MTs Kedua" });
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");

      const now = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE tenants SET gdrive_status = 'connected', gdrive_email = 'old@yayasan.example',
           gdrive_root_folder_id = 'old-root' WHERE id = ?`
        ).bind(tenant.tenantId),
        env.DB.prepare(
          "UPDATE assessment_periods SET gdrive_folder_id = 'old-per-folder' WHERE id = ?"
        ).bind(tenant.periodId),
        env.DB.prepare(
          `INSERT INTO tenant_drive_folders (tenant_id, period_id, folder_key, drive_folder_id, updated_at)
           VALUES (?, ?, '1.1.1', 'old-ind-folder', ?)`
        ).bind(tenant.tenantId, tenant.periodId, now),
        env.DB.prepare(
          "UPDATE assessment_periods SET gdrive_folder_id = 'other-per-keep' WHERE id = ?"
        ).bind(other.periodId),
        env.DB.prepare(
          `INSERT INTO tenant_drive_folders (tenant_id, period_id, folder_key, drive_folder_id, updated_at)
           VALUES (?, ?, '1.1.1', 'other-ind-keep', ?)`
        ).bind(other.tenantId, other.periodId, now),
      ]);

      const started = await startOAuth(tenant.slug, adminCookie);
      const drive = createDriveMock({
        email: "new.account@gmail.com",
        refreshToken: "1//new-account-refresh",
        createdRootId: "new-root-99",
      });
      globalThis.fetch = drive.mock;

      const cbRes = await req(`/api/oauth/google/callback?code=switch-code&state=${started.state}`, {
        cookie: started.nonceCookie,
      });
      expect(cbRes.status).toBe(302);
      expect(cbRes.headers.get("Location")).toBe(`/m/${tenant.slug}#settings?gdrive=connected`);

      const updatedTenant = await env.DB.prepare("SELECT * FROM tenants WHERE id = ?")
        .bind(tenant.tenantId)
        .first();
      expect(updatedTenant.gdrive_email).toBe("new.account@gmail.com");
      expect(updatedTenant.gdrive_root_folder_id).toBe("new-root-99");

      const updatedPeriod = await env.DB.prepare(
        "SELECT gdrive_folder_id FROM assessment_periods WHERE id = ?"
      )
        .bind(tenant.periodId)
        .first();
      expect(updatedPeriod.gdrive_folder_id).toBe("");

      const remainingFolders = await env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM tenant_drive_folders WHERE tenant_id = ?"
      )
        .bind(tenant.tenantId)
        .first();
      expect(Number(remainingFolders.cnt)).toBe(0);

      // Other tenant's folder caches must remain intact
      const otherPeriod = await env.DB.prepare(
        "SELECT gdrive_folder_id FROM assessment_periods WHERE id = ?"
      )
        .bind(other.periodId)
        .first();
      expect(otherPeriod.gdrive_folder_id).toBe("other-per-keep");

      const otherFolders = await env.DB.prepare(
        "SELECT drive_folder_id FROM tenant_drive_folders WHERE tenant_id = ?"
      )
        .bind(other.tenantId)
        .first();
      expect(otherFolders.drive_folder_id).toBe("other-ind-keep");
    });

    it("enforces active subscription on disconnect", async () => {
      const expired = await seedTenantFixture({
        slug: "disc-expired",
        subscriptionUntil: "2020-01-01T00:00:00.000Z",
      });
      const adminCookie = await loginTenant(expired.slug, "admin", "AdminPass!1");
      const res = await req(`/api/m/${expired.slug}/gdrive/disconnect`, {
        method: "POST",
        cookie: adminCookie,
      });
      expect(res.status).toBe(402);
    });
  });

  describe("POST /api/m/:slug/gdrive/test", () => {
    it("enforces admin RBAC and creates, permission-probes, and immediately trashes probe file", async () => {
      const tenant = await seedTenantFixture();
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");
      const assessorCookie = await loginTenant(tenant.slug, "asesor1", "AsesorPass!1");

      const unauth = await req(`/api/m/${tenant.slug}/gdrive/test`, { method: "POST" });
      expect(unauth.status).toBe(401);
      const assessor = await req(`/api/m/${tenant.slug}/gdrive/test`, {
        method: "POST",
        cookie: assessorCookie,
      });
      expect(assessor.status).toBe(403);

      const enc = await encryptSecret("1//probe-refresh", env.TOKEN_ENCRYPTION_KEY);
      await env.DB.prepare(
        `UPDATE tenants SET gdrive_status = 'connected', gdrive_email = 'probe@yayasan.example',
         gdrive_refresh_token_enc = ?, gdrive_root_folder_id = 'root-probe-1' WHERE id = ?`
      )
        .bind(enc, tenant.tenantId)
        .run();

      const drive = createDriveMock({
        existingFolders: { "root-probe-1": { id: "root-probe-1", trashed: false } },
        probeId: "probe-xyz-1",
        permissionStatus: 200,
      });
      globalThis.fetch = drive.mock;

      const res = await req(`/api/m/${tenant.slug}/gdrive/test`, {
        method: "POST",
        cookie: adminCookie,
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ok: true,
        email: "probe@yayasan.example",
        rootFolderId: "root-probe-1",
        linkSharingOk: true,
      });

      const uploadIdx = drive.calls.findIndex(
        (c) => c.method === "POST" && c.url.includes("/upload/drive/v3/files")
      );
      const permIdx = drive.calls.findIndex(
        (c) => c.method === "POST" && c.url.includes("/drive/v3/files/probe-xyz-1/permissions")
      );
      const trashIdx = drive.calls.findIndex(
        (c) => c.method === "PATCH" && c.url.includes("/drive/v3/files/probe-xyz-1")
      );
      expect(uploadIdx).toBeGreaterThan(-1);
      expect(permIdx).toBeGreaterThan(uploadIdx);
      expect(trashIdx).toBeGreaterThan(permIdx);
    });

    it("returns 403 GDRIVE_RESTRICTED_DOMAIN and still trashes the probe file on restricted Workspace", async () => {
      const tenant = await seedTenantFixture();
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");

      const enc = await encryptSecret("1//ws-refresh", env.TOKEN_ENCRYPTION_KEY);
      await env.DB.prepare(
        `UPDATE tenants SET gdrive_status = 'connected', gdrive_email = 'admin@belajar.id',
         gdrive_refresh_token_enc = ?, gdrive_root_folder_id = 'root-ws-1' WHERE id = ?`
      )
        .bind(enc, tenant.tenantId)
        .run();

      const drive = createDriveMock({
        existingFolders: { "root-ws-1": { id: "root-ws-1", trashed: false } },
        probeId: "probe-ws-1",
        permissionStatus: 403,
      });
      globalThis.fetch = drive.mock;

      const res = await req(`/api/m/${tenant.slug}/gdrive/test`, {
        method: "POST",
        cookie: adminCookie,
      });
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.error).toBe("GDRIVE_RESTRICTED_DOMAIN");
      expect(body.restrictedDomain).toBe(true);
      expect(typeof body.message).toBe("string");

      // Probe file must still be trashed inside finally
      expect(
        drive.calls.some(
          (c) => c.method === "PATCH" && c.url.includes("/drive/v3/files/probe-ws-1")
        )
      ).toBe(true);
    });

    it("marks gdrive_status='error' on invalid_grant and returns 401", async () => {
      const tenant = await seedTenantFixture();
      const adminCookie = await loginTenant(tenant.slug, "admin", "AdminPass!1");

      const enc = await encryptSecret("1//revoked-refresh", env.TOKEN_ENCRYPTION_KEY);
      await env.DB.prepare(
        `UPDATE tenants SET gdrive_status = 'connected', gdrive_email = 'revoked@yayasan.example',
         gdrive_refresh_token_enc = ?, gdrive_root_folder_id = 'root-rev-1' WHERE id = ?`
      )
        .bind(enc, tenant.tenantId)
        .run();

      const drive = createDriveMock({
        tokenRefreshError: { error: "invalid_grant", error_description: "Token revoked" },
      });
      globalThis.fetch = drive.mock;

      const res = await req(`/api/m/${tenant.slug}/gdrive/test`, {
        method: "POST",
        cookie: adminCookie,
      });
      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.error).toBe("GDRIVE_INVALID_GRANT");

      const updated = await env.DB.prepare("SELECT gdrive_status FROM tenants WHERE id = ?")
        .bind(tenant.tenantId)
        .first();
      expect(updated.gdrive_status).toBe("error");
    });
  });
});
