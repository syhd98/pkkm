import { describe, it, expect, beforeEach } from "vitest";
import { SELF, env } from "cloudflare:test";
import { hashPassword } from "../src/lib/auth.js";

const ORIGIN = "https://pkkm-test.example";
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

function makePng(extraByte = 0x01) {
  const out = new Uint8Array(PNG_BYTES.length + 1);
  out.set(PNG_BYTES, 0);
  out[PNG_BYTES.length] = extraByte;
  return out;
}

function makeCookieJar(response) {
  const list =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : (() => {
          const single = response.headers.get("Set-Cookie");
          return single ? [single] : [];
        })();
  const pairs = {};
  for (const header of list) {
    const first = header.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) {
      pairs[first.slice(0, eq).trim()] = first.slice(eq + 1);
    }
  }
  return { raw: list, pairs };
}

function cookieHeader(pairs) {
  return Object.entries(pairs)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function req(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (opts.cookie) headers.set("Cookie", opts.cookie);
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    opts.body = JSON.stringify(opts.json);
  }
  if (!headers.has("CF-Connecting-IP")) {
    headers.set("CF-Connecting-IP", opts.ip || "203.0.113.10");
  }
  return SELF.fetch(`${ORIGIN}${path}`, {
    method: opts.method || "GET",
    headers,
    body: opts.body,
  });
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
    env.DB.prepare("UPDATE tenants SET current_school_logo_asset_id = NULL, current_pkkm_logo_asset_id = NULL"),
    env.DB.prepare("DELETE FROM tenant_assets"),
    env.DB.prepare("DELETE FROM tenants"),
    env.DB.prepare("DELETE FROM login_rate_limits"),
    env.DB.prepare("DELETE FROM super_admins"),
  ]);
}

async function seedSuperAdmin(username = "rootadmin", password = "SuperPassword!123") {
  const hashed = await hashPassword(password);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO super_admins (id, username, display_name, password_salt, password_hash, session_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
  )
    .bind(id, username, "Root Super Admin", hashed.salt, hashed.hash, now, now)
    .run();
  return { id, username, password };
}

async function loginSuper(username = "rootadmin", password = "SuperPassword!123") {
  const res = await req("/api/super/login", {
    method: "POST",
    json: { username, password },
  });
  expect(res.status).toBe(200);
  const jar = makeCookieJar(res);
  expect(jar.pairs.pkkm_super_session).toBeTruthy();
  expect(jar.raw.some((c) => c.includes("HttpOnly") && c.includes("SameSite=Lax") && c.includes("Secure"))).toBe(true);
  return jar.pairs.pkkm_super_session;
}

async function createSampleTenants(superToken) {
  const superCookie = `pkkm_super_session=${superToken}`;
  const resA = await req("/api/super/tenants", {
    method: "POST",
    cookie: superCookie,
    json: {
      slug: "alpha-mts",
      name: "MTs Alpha Nusantara",
      level: "MTs",
      npsn: "20100001",
      nsm: "121233020001",
      headmasterName: "H. Budi Santoso",
      headmasterNip: "197101011999031001",
      accreditationBadge: "A",
      addressFooter: "Jl. Alpha No. 1",
      period: {
        label: "PKKM 2025",
        yearLabel: "2025",
        academicYear: "2024/2025",
        pkkmMode: "tahunan",
        cityDateDefault: "Banyumas, 10 Des 2025",
      },
      admin: {
        username: "admin",
        displayName: "Admin Alpha",
        password: "AdminAlpha!1",
      },
      assessor: {
        username: "asesor1",
        displayName: "Asesor Satu",
        password: "AsesorAlpha!1",
      },
    },
  });
  expect(resA.status).toBe(201);
  const dataA = await resA.json();

  const resB = await req("/api/super/tenants", {
    method: "POST",
    cookie: superCookie,
    json: {
      slug: "beta-ma",
      name: "MA Beta Cendekia",
      level: "MA",
      npsn: "20200002",
      nsm: "131233020002",
      headmasterName: "Hj. Siti Rahma",
      period: {
        label: "PKKM 4 Tahunan 2025",
        yearLabel: "2025",
        pkkmMode: "4_tahunan",
      },
      admin: {
        username: "admin",
        displayName: "Admin Beta",
        password: "AdminBeta!1",
      },
    },
  });
  expect(resB.status).toBe(201);
  const dataB = await resB.json();

  return { tenantA: dataA, tenantB: dataB };
}

beforeEach(async () => {
  await resetDb();
});

describe("Stage 1 API: Super Admin, Tenant Auth, Settings, Dual Logos, and Periods", () => {
  it("handles Super Admin auth, tenant creation, default public_preview=0, and absence of /accounts", async () => {
    await seedSuperAdmin();

    // Unauthenticated /api/super/me and /tenants fail closed with 401
    expect((await req("/api/super/me")).status).toBe(401);
    expect((await req("/api/super/tenants")).status).toBe(401);

    const superToken = await loginSuper();
    const superCookie = `pkkm_super_session=${superToken}`;

    const meRes = await req("/api/super/me", { cookie: superCookie });
    expect(meRes.status).toBe(200);
    const meJson = await meRes.json();
    expect(meJson.superAdmin.username).toBe("rootadmin");
    expect(meJson.superAdmin.password_hash).toBeUndefined();
    expect(meJson.superAdmin.password_salt).toBeUndefined();

    const { tenantA, tenantB } = await createSampleTenants(superToken);
    expect(tenantA.tenant.public_preview).toBe(0);
    expect(tenantB.tenant.public_preview).toBe(0);
    expect(tenantA.tenant.gdrive_refresh_token_enc).toBeUndefined();

    // No public /accounts endpoint exists on any tenant
    expect((await req("/api/m/alpha-mts/accounts")).status).toBe(404);

    // Bootstrap with public_preview=0 hides activePeriod and non-brand metadata
    const bootRes = await req("/api/m/alpha-mts/bootstrap");
    expect(bootRes.status).toBe(200);
    const boot = await bootRes.json();
    expect(boot.tenant.slug).toBe("alpha-mts");
    expect(boot.tenant.name).toBe("MTs Alpha Nusantara");
    expect(boot.tenant.public_preview).toBe(0);
    expect(boot.tenant.gdrive_refresh_token_enc).toBeUndefined();
    expect(boot.tenant.reference_links).toBeUndefined();
    expect(boot.tenant.subscription_until).toBeUndefined();
    expect(boot.tenant.subscriptionExpired).toBeUndefined();
    expect(boot.tenant.gdrive_status).toBeUndefined();
    expect(boot.tenant.npsn).toBeUndefined();
    expect(boot.tenant.nsm).toBeUndefined();
    expect(boot.subscriptionExpired).toBeUndefined();
    expect(boot.requiresLogin).toBe(true);
    expect(boot.activePeriod).toBeNull();

    // Super Admin tenant list includes both tenants and supports search
    const listRes = await req("/api/super/tenants?q=Beta", { cookie: superCookie });
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.tenants).toHaveLength(1);
    expect(listJson.tenants[0].slug).toBe("beta-ma");
    expect(listJson.tenants[0].gdrive_refresh_token_enc).toBeUndefined();

    // Super Admin audit log contains tenant.create entries
    const auditRes = await req("/api/super/audit-logs", { cookie: superCookie });
    expect(auditRes.status).toBe(200);
    const auditJson = await auditRes.json();
    expect(auditJson.auditLogs.some((a) => a.action === "tenant.create")).toBe(true);

    // Logout clears cookie
    const logoutRes = await req("/api/super/logout", { method: "POST", cookie: superCookie });
    expect(logoutRes.status).toBe(200);
    const logoutJar = makeCookieJar(logoutRes);
    expect(logoutJar.raw.some((c) => c.startsWith("pkkm_super_session=") && c.includes("Max-Age=0"))).toBe(true);
  });

  it("isolates tenant cookies concurrently and prevents cross-tenant access", async () => {
    await seedSuperAdmin();
    const superToken = await loginSuper();
    await createSampleTenants(superToken);

    const loginA = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "admin", password: "AdminAlpha!1" },
    });
    expect(loginA.status).toBe(200);
    const jarA = makeCookieJar(loginA);
    expect(jarA.pairs["pkkm_sess_alpha-mts"]).toBeTruthy();

    const loginB = await req("/api/m/beta-ma/login", {
      method: "POST",
      json: { username: "admin", password: "AdminBeta!1" },
    });
    expect(loginB.status).toBe(200);
    const jarB = makeCookieJar(loginB);
    expect(jarB.pairs["pkkm_sess_beta-ma"]).toBeTruthy();
    expect(jarB.pairs["pkkm_sess_alpha-mts"]).toBeUndefined();

    const cookieAOnly = cookieHeader({ "pkkm_sess_alpha-mts": jarA.pairs["pkkm_sess_alpha-mts"] });
    const bothCookies = cookieHeader({
      "pkkm_sess_alpha-mts": jarA.pairs["pkkm_sess_alpha-mts"],
      "pkkm_sess_beta-ma": jarB.pairs["pkkm_sess_beta-ma"],
    });

    // Cookie A alone gets 401 on ALL tenant B authenticated routes
    for (const [method, path, body] of [
      ["GET", "/api/m/beta-ma/me"],
      ["PUT", "/api/m/beta-ma/settings", { name: "Hacked" }],
      ["GET", "/api/m/beta-ma/periods"],
      ["POST", "/api/m/beta-ma/periods", { label: "X", yearLabel: "2026" }],
      ["GET", "/api/m/beta-ma/users"],
      ["POST", "/api/m/beta-ma/users", { username: "evil", displayName: "Evil", password: "Password!1" }],
      ["GET", "/api/m/beta-ma/export"],
    ]) {
      const res = await req(path, { method, cookie: cookieAOnly, json: body });
      expect(res.status, `${method} ${path} should reject cookie A with 401`).toBe(401);
    }

    // Both cookies coexist cleanly in the same browser jar
    const meA = await (await req("/api/m/alpha-mts/me", { cookie: bothCookies })).json();
    const meB = await (await req("/api/m/beta-ma/me", { cookie: bothCookies })).json();
    expect(meA.user.display_name).toBe("Admin Alpha");
    expect(meB.user.display_name).toBe("Admin Beta");

    // Authenticated bootstrap returns activePeriod even when public_preview=0
    const bootAuth = await (await req("/api/m/alpha-mts/bootstrap", { cookie: cookieAOnly })).json();
    expect(bootAuth.authenticated).toBe(true);
    expect(bootAuth.requiresLogin).toBe(false);
    expect(bootAuth.activePeriod.label).toBe("PKKM 2025");

    // Unknown tenant returns 404
    expect((await req("/api/m/does-not-exist/bootstrap")).status).toBe(404);
  });

  it("enforces RBAC: assessor receives 403 on ALL admin routes including /export", async () => {
    await seedSuperAdmin();
    const superToken = await loginSuper();
    const { tenantA } = await createSampleTenants(superToken);

    const loginAssessor = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "asesor1", password: "AsesorAlpha!1" },
    });
    expect(loginAssessor.status).toBe(200);
    const jar = makeCookieJar(loginAssessor);
    const assessorCookie = cookieHeader(jar.pairs);

    // Assessor can read /me and /periods
    expect((await req("/api/m/alpha-mts/me", { cookie: assessorCookie })).status).toBe(200);
    expect((await req("/api/m/alpha-mts/periods", { cookie: assessorCookie })).status).toBe(200);

    const periodId = tenantA.period.id;
    const assessorId = tenantA.assessor.id;

    // Assessor gets 403 on ALL admin routes including /export and /audit-logs
    const adminChecks = [
      ["PUT", "/api/m/alpha-mts/settings", { name: "Blocked" }],
      ["POST", "/api/m/alpha-mts/assets/school_logo", undefined, makePng(), "image/png"],
      ["POST", "/api/m/alpha-mts/periods", { label: "New", yearLabel: "2026" }],
      ["PATCH", `/api/m/alpha-mts/periods/${periodId}`, { label: "Renamed" }],
      ["POST", `/api/m/alpha-mts/periods/${periodId}/activate`, {}],
      ["POST", `/api/m/alpha-mts/periods/${periodId}/lock`, { locked: true }],
      ["DELETE", `/api/m/alpha-mts/periods/${periodId}`],
      ["GET", "/api/m/alpha-mts/users"],
      ["POST", "/api/m/alpha-mts/users", { username: "x", displayName: "X", password: "Password!1" }],
      ["PATCH", `/api/m/alpha-mts/users/${assessorId}`, { display_name: "Renamed" }],
      ["POST", `/api/m/alpha-mts/users/${assessorId}/reset-password`, { password: "NewPassword!1" }],
      ["GET", "/api/m/alpha-mts/export"],
      ["GET", "/api/m/alpha-mts/audit-logs"],
    ];

    for (const [method, path, jsonBody, rawBody, contentType] of adminChecks) {
      const res = await req(path, {
        method,
        cookie: assessorCookie,
        json: jsonBody,
        body: rawBody,
        headers: contentType ? { "Content-Type": contentType } : undefined,
      });
      expect(res.status, `Assessor ${method} ${path} should be 403`).toBe(403);
    }
  });

  it("increments session_version on password reset/change and blocks deactivated users", async () => {
    await seedSuperAdmin();
    const superToken = await loginSuper();
    const superCookie = `pkkm_super_session=${superToken}`;
    const { tenantA } = await createSampleTenants(superToken);

    const adminLogin = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "admin", password: "AdminAlpha!1" },
    });
    const oldAdminCookie = cookieHeader(makeCookieJar(adminLogin).pairs);

    const asesorLogin = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "asesor1", password: "AsesorAlpha!1" },
    });
    const oldAsesorCookie = cookieHeader(makeCookieJar(asesorLogin).pairs);

    // Seed an indicator score for asesor1 so we verify deactivation preserves scores
    await env.DB.prepare(
      `INSERT INTO indicator_scores (tenant_id, period_id, user_id, code, score, updated_at)
       VALUES (?, ?, ?, '1.1.1', 4, ?)`
    )
      .bind(tenantA.tenant.id, tenantA.period.id, tenantA.assessor.id, new Date().toISOString())
      .run();

    // Super Admin resets tenant admin password -> old admin cookie immediately 401
    const resetAdmin = await req(`/api/super/tenants/${tenantA.tenant.id}/reset-admin-password`, {
      method: "POST",
      cookie: superCookie,
      json: { password: "NewAdminPassword!2" },
    });
    expect(resetAdmin.status).toBe(200);
    expect((await req("/api/m/alpha-mts/me", { cookie: oldAdminCookie })).status).toBe(401);

    // Login with new admin password succeeds
    const reloginAdmin = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "admin", password: "NewAdminPassword!2" },
    });
    expect(reloginAdmin.status).toBe(200);
    const adminCookie = cookieHeader(makeCookieJar(reloginAdmin).pairs);

    // Admin resets assessor password -> old assessor cookie immediately 401
    const resetAsesor = await req(`/api/m/alpha-mts/users/${tenantA.assessor.id}/reset-password`, {
      method: "POST",
      cookie: adminCookie,
      json: { password: "NewAsesorPassword!2" },
    });
    expect(resetAsesor.status).toBe(200);
    expect((await req("/api/m/alpha-mts/me", { cookie: oldAsesorCookie })).status).toBe(401);

    // Assessor logs in with new password, then self-changes password -> old cookie 401
    const asesorRelogin = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "asesor1", password: "NewAsesorPassword!2" },
    });
    const midAsesorCookie = cookieHeader(makeCookieJar(asesorRelogin).pairs);
    const pwChange = await req("/api/m/alpha-mts/password", {
      method: "PUT",
      cookie: midAsesorCookie,
      json: { currentPassword: "NewAsesorPassword!2", newPassword: "FinalAsesorPassword!3" },
    });
    expect(pwChange.status).toBe(200);
    expect((await req("/api/m/alpha-mts/me", { cookie: midAsesorCookie })).status).toBe(401);

    // Admin deactivates assessor -> login blocked without deleting user or scores
    const deactivate = await req(`/api/m/alpha-mts/users/${tenantA.assessor.id}`, {
      method: "PATCH",
      cookie: adminCookie,
      json: { is_active: 0 },
    });
    expect(deactivate.status).toBe(200);

    const blockedLogin = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "asesor1", password: "FinalAsesorPassword!3" },
    });
    expect(blockedLogin.status).toBe(401);

    const scoreRow = await env.DB.prepare(
      "SELECT score FROM indicator_scores WHERE tenant_id = ? AND period_id = ? AND user_id = ? AND code = '1.1.1'"
    )
      .bind(tenantA.tenant.id, tenantA.period.id, tenantA.assessor.id)
      .first();
    expect(scoreRow?.score).toBe(4);
  });

  it("supports Grace Mode on expired subscription (login/read/export/logout OK, mutations 402) and hard-blocks suspended tenants (403)", async () => {
    await seedSuperAdmin();
    const superToken = await loginSuper();
    const superCookie = `pkkm_super_session=${superToken}`;
    const { tenantA } = await createSampleTenants(superToken);

    // Store an encrypted refresh token directly to verify exports NEVER leak it
    await env.DB.prepare(
      "UPDATE tenants SET subscription_until = ?, gdrive_refresh_token_enc = ? WHERE id = ?"
    )
      .bind("2020-01-01T00:00:00.000Z", "iv123:supersecretciphertext", tenantA.tenant.id)
      .run();

    // Expired tenant CAN still login (200)
    const loginRes = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "admin", password: "AdminAlpha!1" },
    });
    expect(loginRes.status).toBe(200);
    const loginJson = await loginRes.json();
    expect(loginJson.subscriptionExpired).toBe(true);
    const cookie = cookieHeader(makeCookieJar(loginRes).pairs);

    // Read endpoints succeed in Grace Mode
    expect((await req("/api/m/alpha-mts/bootstrap", { cookie })).status).toBe(200);
    expect((await req("/api/m/alpha-mts/me", { cookie })).status).toBe(200);
    expect((await req("/api/m/alpha-mts/periods", { cookie })).status).toBe(200);
    expect((await req("/api/m/alpha-mts/users", { cookie })).status).toBe(200);
    expect((await req("/api/m/alpha-mts/audit-logs", { cookie })).status).toBe(200);

    // Export succeeds (200) and strictly strips secrets
    const exportRes = await req("/api/m/alpha-mts/export", { cookie });
    expect(exportRes.status).toBe(200);
    const exportText = await exportRes.text();
    expect(exportText).not.toContain("gdrive_refresh_token_enc");
    expect(exportText).not.toContain("supersecretciphertext");
    expect(exportText).not.toContain("password_hash");
    expect(exportText).not.toContain("password_salt");

    // Super Admin export also strips secrets
    const superExportText = await (
      await req(`/api/super/tenants/${tenantA.tenant.id}/export`, { cookie: superCookie })
    ).text();
    expect(superExportText).not.toContain("gdrive_refresh_token_enc");
    expect(superExportText).not.toContain("supersecretciphertext");
    expect(superExportText).not.toContain("password_hash");
    expect(superExportText).not.toContain("password_salt");

    // Mutating endpoints return 402 SUBSCRIPTION_EXPIRED
    const mutating = [
      ["PUT", "/api/m/alpha-mts/settings", { name: "Blocked" }],
      ["POST", "/api/m/alpha-mts/periods", { label: "2026", yearLabel: "2026" }],
      ["POST", "/api/m/alpha-mts/assets/school_logo", undefined, makePng(), "image/png"],
      ["POST", "/api/m/alpha-mts/users", { username: "newu", displayName: "New", password: "Password!1" }],
      ["PUT", "/api/m/alpha-mts/password", { currentPassword: "AdminAlpha!1", newPassword: "NewPassword!2" }],
    ];
    for (const [method, path, jsonBody, rawBody, contentType] of mutating) {
      const res = await req(path, {
        method,
        cookie,
        json: jsonBody,
        body: rawBody,
        headers: contentType ? { "Content-Type": contentType } : undefined,
      });
      expect(res.status, `${method} ${path} should be 402 in Grace Mode`).toBe(402);
      const err = await res.json();
      expect(err.error).toBe("SUBSCRIPTION_EXPIRED");
    }

    // Logout works in Grace Mode
    expect((await req("/api/m/alpha-mts/logout", { method: "POST", cookie })).status).toBe(200);

    // Suspended tenant returns 403 TENANT_SUSPENDED even on login and bootstrap
    const suspendRes = await req(`/api/super/tenants/${tenantA.tenant.id}`, {
      method: "PATCH",
      cookie: superCookie,
      json: { status: "suspended" },
    });
    expect(suspendRes.status).toBe(200);

    const suspLogin = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "admin", password: "AdminAlpha!1" },
    });
    expect(suspLogin.status).toBe(403);
    expect((await suspLogin.json()).error).toBe("TENANT_SUSPENDED");

    const suspBoot = await req("/api/m/alpha-mts/bootstrap");
    expect(suspBoot.status).toBe(403);
    expect((await suspBoot.json()).error).toBe("TENANT_SUSPENDED");
  });

  it("uploads school & PKKM logos, validates size/MIME, serves immutable assets, and preserves locked period logo snapshot", async () => {
    await seedSuperAdmin();
    const superToken = await loginSuper();
    const { tenantA } = await createSampleTenants(superToken);

    const loginRes = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "admin", password: "AdminAlpha!1" },
    });
    const cookie = cookieHeader(makeCookieJar(loginRes).pairs);

    // Oversized > 512 KB -> 413
    const oversized = new Uint8Array(512 * 1024 + 1);
    const overRes = await req("/api/m/alpha-mts/assets/school_logo", {
      method: "POST",
      cookie,
      body: oversized,
      headers: { "Content-Type": "image/png" },
    });
    expect(overRes.status).toBe(413);

    // Invalid MIME -> 400
    const badMimeRes = await req("/api/m/alpha-mts/assets/school_logo", {
      method: "POST",
      cookie,
      body: new TextEncoder().encode("<svg></svg>"),
      headers: { "Content-Type": "image/svg+xml" },
    });
    expect(badMimeRes.status).toBe(400);

    // Spoofed PNG MIME with non-PNG magic bytes -> 400
    const spoofedPngRes = await req("/api/m/alpha-mts/assets/school_logo", {
      method: "POST",
      cookie,
      body: new TextEncoder().encode("not-a-real-png"),
      headers: { "Content-Type": "image/png" },
    });
    expect(spoofedPngRes.status).toBe(400);

    // Oversized multipart upload streamed without Content-Length -> 413
    const boundary = "----pkkm-test-boundary";
    const mpPrefix = new TextEncoder().encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`
    );
    const mpSuffix = new TextEncoder().encode(`\r\n--${boundary}--\r\n`);
    const bigPayload = new Uint8Array(1024 * 1024 + 64);
    bigPayload.set(PNG_BYTES, 0);
    const mpStream = new ReadableStream({
      start(controller) {
        controller.enqueue(mpPrefix);
        controller.enqueue(bigPayload);
        controller.enqueue(mpSuffix);
        controller.close();
      },
    });
    const overMpRes = await SELF.fetch(`${ORIGIN}/api/m/alpha-mts/assets/school_logo`, {
      method: "POST",
      headers: {
        Cookie: cookie,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "CF-Connecting-IP": "203.0.113.10",
      },
      body: mpStream,
      duplex: "half",
    });
    expect(overMpRes.status).toBe(413);

    // Upload school logo v1 via multipart/form-data
    const logoV1 = makePng(0x11);
    const fd1 = new FormData();
    fd1.append("file", new File([logoV1], "logo-v1.png", { type: "image/png" }));
    const up1 = await req("/api/m/alpha-mts/assets/school_logo", {
      method: "POST",
      cookie,
      body: fd1,
    });
    expect(up1.status).toBe(201);
    const asset1 = (await up1.json()).asset;
    expect(asset1.appliedToActivePeriod).toBe(true);

    // Upload PKKM logo via raw binary body
    const pkkmBytes = makePng(0x22);
    const upPkkm = await req("/api/m/alpha-mts/assets/pkkm_logo", {
      method: "POST",
      cookie,
      body: pkkmBytes,
      headers: { "Content-Type": "image/png" },
    });
    expect(upPkkm.status).toBe(201);
    const pkkmAsset = (await upPkkm.json()).asset;

    // Serve immutable asset publicly (no cookie needed) with nosniff
    const serve1 = await req(`/api/m/alpha-mts/assets/${asset1.id}`);
    expect(serve1.status).toBe(200);
    expect(serve1.headers.get("Content-Type")).toBe("image/png");
    expect(serve1.headers.get("Cache-Control")).toContain("immutable");
    expect(serve1.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(new Uint8Array(await serve1.arrayBuffer())).toEqual(logoV1);

    // Alias school-logo & pkkm-logo work with short max-age
    const aliasSchool = await req("/api/m/alpha-mts/assets/school-logo");
    expect(aliasSchool.status).toBe(200);
    expect(aliasSchool.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(new Uint8Array(await aliasSchool.arrayBuffer())).toEqual(logoV1);

    const aliasPkkm = await req("/api/m/alpha-mts/assets/pkkm-logo");
    expect(aliasPkkm.status).toBe(200);
    expect(new Uint8Array(await aliasPkkm.arrayBuffer())).toEqual(pkkmBytes);

    // Cross-tenant asset lookup returns 404
    expect((await req(`/api/m/beta-ma/assets/${asset1.id}`)).status).toBe(404);
    expect((await req(`/api/m/beta-ma/assets/${pkkmAsset.id}`)).status).toBe(404);

    // Lock active period, then upload school logo v2
    const lockRes = await req(`/api/m/alpha-mts/periods/${tenantA.period.id}/lock`, {
      method: "POST",
      cookie,
      json: { locked: true },
    });
    expect(lockRes.status).toBe(200);

    const logoV2 = makePng(0x33);
    const up2 = await req("/api/m/alpha-mts/assets/school_logo", {
      method: "POST",
      cookie,
      body: logoV2,
      headers: { "Content-Type": "image/png" },
    });
    expect(up2.status).toBe(201);
    const asset2 = (await up2.json()).asset;
    expect(asset2.appliedToActivePeriod).toBe(false);

    // Locked period retains old logo v1 snapshot, while alias serves new v2!
    const periods = (await (await req("/api/m/alpha-mts/periods", { cookie })).json()).periods;
    const lockedPeriod = periods.find((p) => p.id === tenantA.period.id);
    expect(lockedPeriod.school_logo_asset_id).toBe(asset1.id);
    expect(new Uint8Array(await (await req(`/api/m/alpha-mts/assets/${asset1.id}`)).arrayBuffer())).toEqual(logoV1);
    expect(new Uint8Array(await (await req("/api/m/alpha-mts/assets/school-logo")).arrayBuffer())).toEqual(logoV2);
  });

  it("validates reference_links URLs, enforces period lock & rate limits, and permanently deletes tenants via Super Admin", async () => {
    await seedSuperAdmin();
    const superToken = await loginSuper();
    const superCookie = `pkkm_super_session=${superToken}`;
    const { tenantA } = await createSampleTenants(superToken);

    const loginRes = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "admin", password: "AdminAlpha!1" },
    });
    const cookie = cookieHeader(makeCookieJar(loginRes).pairs);

    // Reject javascript: and data: URLs in reference_links
    for (const badUrl of ["javascript:alert(1)", "data:text/html,hi", "ftp://example.com"]) {
      const badRes = await req("/api/m/alpha-mts/settings", {
        method: "PUT",
        cookie,
        json: { reference_links: [{ label: "Bad", url: badUrl }] },
      });
      expect(badRes.status, `URL ${badUrl} must be rejected with 400`).toBe(400);
    }

    // Valid https URL succeeds and updates public_preview
    const okSet = await req("/api/m/alpha-mts/settings", {
      method: "PUT",
      cookie,
      json: {
        public_preview: 1,
        reference_links: [{ label: "Rapor", url: "https://example.com/rapor" }],
      },
    });
    expect(okSet.status).toBe(200);

    // Public bootstrap now exposes activePeriod, npsn, nsm, reference_links,
    // while keeping subscription and gdrive_status strictly authenticated-only
    const pubBoot = await (await req("/api/m/alpha-mts/bootstrap")).json();
    expect(pubBoot.requiresLogin).toBe(false);
    expect(pubBoot.activePeriod?.id).toBe(tenantA.period.id);
    expect(pubBoot.tenant.npsn).toBe("20100001");
    expect(pubBoot.tenant.nsm).toBe("121233020001");
    expect(pubBoot.tenant.reference_links).toEqual([
      { label: "Rapor", url: "https://example.com/rapor" },
    ]);
    expect(pubBoot.tenant.subscription_until).toBeUndefined();
    expect(pubBoot.tenant.subscriptionExpired).toBeUndefined();
    expect(pubBoot.tenant.gdrive_status).toBeUndefined();
    expect(pubBoot.subscriptionExpired).toBeUndefined();

    // Oversized password (> 1024 chars) rejected with 400 on login
    expect(
      (
        await req("/api/m/alpha-mts/login", {
          method: "POST",
          json: { username: "admin", password: "a".repeat(1025) },
        })
      ).status
    ).toBe(400);
    expect(
      (
        await req("/api/super/login", {
          method: "POST",
          json: { username: "rootadmin", password: "a".repeat(1025) },
        })
      ).status
    ).toBe(400);

    // Create second period, activate it, lock & verify 423 on patch/delete, soft-delete unlocked period
    const p2Res = await req("/api/m/alpha-mts/periods", {
      method: "POST",
      cookie,
      json: { label: "PKKM 2026", yearLabel: "2026", pkkmMode: "4_tahunan" },
    });
    expect(p2Res.status).toBe(201);
    const p2 = (await p2Res.json()).period;

    expect((await req(`/api/m/alpha-mts/periods/${p2.id}/activate`, { method: "POST", cookie })).status).toBe(200);
    expect((await req(`/api/m/alpha-mts/periods/${p2.id}/lock`, { method: "POST", cookie })).status).toBe(200);
    expect(
      (await req(`/api/m/alpha-mts/periods/${p2.id}`, { method: "PATCH", cookie, json: { label: "Nope" } })).status
    ).toBe(423);
    expect((await req(`/api/m/alpha-mts/periods/${p2.id}`, { method: "DELETE", cookie })).status).toBe(423);

    // Unlock and soft-delete
    expect(
      (await req(`/api/m/alpha-mts/periods/${p2.id}/lock`, { method: "POST", cookie, json: { locked: false } })).status
    ).toBe(200);
    expect((await req(`/api/m/alpha-mts/periods/${p2.id}`, { method: "DELETE", cookie })).status).toBe(200);

    // Rate limiting: 10 bad logins on same IP + username triggers 429 with Retry-After
    for (let i = 0; i < 10; i++) {
      const r = await req("/api/m/alpha-mts/login", {
        method: "POST",
        ip: "198.51.100.77",
        json: { username: "admin", password: "WrongPassword!9" },
      });
      expect(r.status).toBe(401);
    }
    const limited = await req("/api/m/alpha-mts/login", {
      method: "POST",
      ip: "198.51.100.77",
      json: { username: "admin", password: "AdminAlpha!1" },
    });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);

    // Permanent delete via Super Admin wipes tenant cleanly and logs global audit row
    const delRes = await req(`/api/super/tenants/${tenantA.tenant.id}`, {
      method: "DELETE",
      cookie: superCookie,
    });
    expect(delRes.status).toBe(200);
    expect((await req("/api/m/alpha-mts/bootstrap")).status).toBe(404);
  });

  it("blocks self-demotion (CANNOT_DEMOTE_SELF), last-active-admin removal (LAST_ACTIVE_ADMIN), and invalid/foreign logo UUIDs on PATCH /periods/:id", async () => {
    await seedSuperAdmin();
    const superToken = await loginSuper();
    const { tenantA, tenantB } = await createSampleTenants(superToken);

    const loginA = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "admin", password: "AdminAlpha!1" },
    });
    const cookieA = cookieHeader(makeCookieJar(loginA).pairs);
    const adminAId = (await loginA.json()).user.id;

    // 1. Self-demotion must be rejected with 400 CANNOT_DEMOTE_SELF
    const selfDemote = await req(`/api/m/alpha-mts/users/${adminAId}`, {
      method: "PATCH",
      cookie: cookieA,
      json: { role: "assessor" },
    });
    expect(selfDemote.status).toBe(400);
    expect((await selfDemote.json()).error).toBe("CANNOT_DEMOTE_SELF");

    // 2. Concurrent mutual demotion of the last two active admins must reject one with 400 LAST_ACTIVE_ADMIN
    const createAdmin2 = await req("/api/m/alpha-mts/users", {
      method: "POST",
      cookie: cookieA,
      json: {
        username: "admin2",
        displayName: "Admin Kedua",
        role: "admin",
        password: "AdminAlpha!2",
      },
    });
    expect(createAdmin2.status).toBe(201);
    const adminBId = (await createAdmin2.json()).user.id;

    const loginAdmin2 = await req("/api/m/alpha-mts/login", {
      method: "POST",
      json: { username: "admin2", password: "AdminAlpha!2" },
    });
    const cookieB = cookieHeader(makeCookieJar(loginAdmin2).pairs);

    const [demoteBRes, demoteARes] = await Promise.all([
      req(`/api/m/alpha-mts/users/${adminBId}`, {
        method: "PATCH",
        cookie: cookieA,
        json: { role: "assessor" },
      }),
      req(`/api/m/alpha-mts/users/${adminAId}`, {
        method: "PATCH",
        cookie: cookieB,
        json: { role: "assessor" },
      }),
    ]);

    const outcomes = [
      { status: demoteBRes.status, body: await demoteBRes.json() },
      { status: demoteARes.status, body: await demoteARes.json() },
    ];
    expect(outcomes.some((o) => o.status === 200)).toBe(true);
    expect(outcomes.some((o) => o.status === 400 && o.body.error === "LAST_ACTIVE_ADMIN")).toBe(true);

    const remainingAdmins = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM users WHERE tenant_id = ? AND role = 'admin' AND is_active = 1"
    )
      .bind(tenantA.tenant.id)
      .first();
    expect(Number(remainingAdmins.cnt)).toBe(1);

    // Ensure adminA is active admin for the period logo asset tests below
    const activeAdmin = await env.DB.prepare(
      "SELECT username FROM users WHERE tenant_id = ? AND role = 'admin' AND is_active = 1"
    )
      .bind(tenantA.tenant.id)
      .first();
    const activeCookie = activeAdmin.username === "admin" ? cookieA : cookieB;

    // 3. PATCH /periods/:id with unknown, foreign, or mismatched-key logo UUID returns 400 INVALID_ASSET_ID (never 500)
    const loginBeta = await req("/api/m/beta-ma/login", {
      method: "POST",
      json: { username: "admin", password: "AdminBeta!1" },
    });
    const cookieBeta = cookieHeader(makeCookieJar(loginBeta).pairs);

    const betaLogoUp = await req("/api/m/beta-ma/assets/school_logo", {
      method: "POST",
      cookie: cookieBeta,
      body: makePng(0x44),
      headers: { "Content-Type": "image/png" },
    });
    expect(betaLogoUp.status).toBe(201);
    const betaLogoId = (await betaLogoUp.json()).asset.id;

    const alphaPkkmUp = await req("/api/m/alpha-mts/assets/pkkm_logo", {
      method: "POST",
      cookie: activeCookie,
      body: makePng(0x55),
      headers: { "Content-Type": "image/png" },
    });
    expect(alphaPkkmUp.status).toBe(201);
    const alphaPkkmLogoId = (await alphaPkkmUp.json()).asset.id;

    for (const badPatch of [
      { school_logo_asset_id: "00000000-0000-4000-8000-000000000099" },
      { school_logo_asset_id: betaLogoId },
      { school_logo_asset_id: alphaPkkmLogoId },
      { pkkm_logo_asset_id: "00000000-0000-4000-8000-000000000098" },
    ]) {
      const res = await req(`/api/m/alpha-mts/periods/${tenantA.period.id}`, {
        method: "PATCH",
        cookie: activeCookie,
        json: badPatch,
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("INVALID_ASSET_ID");
    }

    // Valid same-tenant matching-key logo UUID succeeds
    const okPatch = await req(`/api/m/alpha-mts/periods/${tenantA.period.id}`, {
      method: "PATCH",
      cookie: activeCookie,
      json: { pkkm_logo_asset_id: alphaPkkmLogoId },
    });
    expect(okPatch.status).toBe(200);
    expect((await okPatch.json()).period.pkkm_logo_asset_id).toBe(alphaPkkmLogoId);
  });
});
