import { describe, it, expect, beforeEach } from "vitest";
import { SELF, env } from "cloudflare:test";

const ORIGIN = "https://pkkm-test.example";

async function resetTenants() {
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
  ]);
}

async function seedTenant(slug = "madrasah-harapan") {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO tenants (id, slug, name, level, npsn, nsm, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
  )
    .bind(id, slug, "MTs Harapan Nusantara", "MTs", "20901122", "121233090099", now, now)
    .run();
  return id;
}

function assertSecurityHeaders(res) {
  const csp = res.headers.get("Content-Security-Policy") || "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("object-src 'none'");
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  expect(res.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
  expect(res.headers.get("Strict-Transport-Security")).toBe("max-age=31536000; includeSubDomains");
  expect(res.headers.get("Permissions-Policy")).toBe(
    "camera=(), microphone=(), geolocation=(), payment=()"
  );
}

function fetchManual(path, init = {}) {
  return SELF.fetch(`${ORIGIN}${path}`, {
    redirect: "manual",
    ...init,
  });
}

describe("E2E public routes, clean URLs, security headers & OAuth verification pages", () => {
  beforeEach(async () => {
    await resetTenants();
  });

  const directHtmlAndCleanRoutes = [
    "/",
    "/index.html",
    "/privacy",
    "/privacy/",
    "/privacy.html",
    "/terms",
    "/terms/",
    "/terms.html",
    "/superadmin",
    "/superadmin/",
    "/superadmin.html",
    "/portal.html",
  ];

  it.each(directHtmlAndCleanRoutes)(
    "GET %s returns 200 with zero 307 redirects and strict CSP + nosniff headers",
    async (routePath) => {
      const res = await fetchManual(routePath);
      expect(res.status).toBe(200);
      expect(res.headers.get("Location")).toBeNull();
      expect(res.headers.get("Content-Type") || "").toContain("text/html");
      assertSecurityHeaders(res);
      const html = await res.text();
      expect(html.toLowerCase()).toContain("<!doctype html>");
    }
  );

  it("GET /m/valid-slug and /m/valid-slug/ return 200 with portal HTML and security headers", async () => {
    await seedTenant("valid-slug");

    for (const routePath of ["/m/valid-slug", "/m/valid-slug/"]) {
      const res = await fetchManual(routePath);
      expect(res.status).toBe(200);
      expect(res.headers.get("Location")).toBeNull();
      assertSecurityHeaders(res);
      const html = await res.text();
      expect(html).toContain('id="portal-shell"');
    }
  });

  it("GET /m/unknown-slug and invalid slug return 404 cleanly with security headers", async () => {
    for (const routePath of ["/m/unknown-slug", "/m/bad_slug!", "/m/superadmin"]) {
      const res = await fetchManual(routePath);
      expect(res.status).toBe(404);
      expect(res.headers.get("Location")).toBeNull();
      assertSecurityHeaders(res);
      const html = await res.text();
      expect(html).toContain("Portal Madrasah Tidak Ditemukan");
    }
  });

  it("GET / serves generic PKKM SaaS landing page with workspace launcher and /privacy + /terms links", async () => {
    const res = await fetchManual("/");
    expect(res.status).toBe(200);
    const html = await res.text();

    expect(html).toContain("PKKM SaaS");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    expect(html).toContain('src="/js/landing.js"');
    expect(html).toContain('href="/css/public.css"');
    expect(html).toContain('id="workspace-launcher-form"');
    expect(html).toContain('id="workspace-slug-input"');
  });

  it("GET /privacy contains Google OAuth Limited Use, drive.file, AES-256-GCM, export, public-link & D1 Time Travel disclosures", async () => {
    const res = await fetchManual("/privacy");
    expect(res.status).toBe(200);
    const html = await res.text();

    expect(html).toContain("https://www.googleapis.com/auth/drive.file");
    expect(html).toContain("openid");
    expect(html).toContain("email");
    expect(html).toMatch(/Google API Services User Data Policy/i);
    expect(html).toMatch(/Limited Use/i);
    expect(html).toMatch(/AES-256-GCM/i);
    expect(html).toMatch(/TOKEN_ENCRYPTION_KEY/);
    expect(html).toMatch(/JSON/i);
    expect(html).toMatch(/anyone with the link/i);
    expect(html).toContain("PKKM - &lt;Nama Madrasah&gt;");
    expect(html).toMatch(/Cloudflare D1 Time Travel/i);
    expect(html).toMatch(/30\s*(hari|days)/i);
  });

  it("GET /terms renders Terms of Service with links to / and /privacy and subscription grace mode notice", async () => {
    const res = await fetchManual("/terms");
    expect(res.status).toBe(200);
    const html = await res.text();

    expect(html).toContain("PKKM SaaS");
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/privacy"');
    expect(html).toMatch(/Read-Only/i);
    expect(html).toMatch(/Google Drive/i);
  });

  it("rejects non-GET/HEAD methods on static HTML routes with 405", async () => {
    for (const routePath of ["/", "/privacy", "/terms", "/superadmin"]) {
      const res = await fetchManual(routePath, { method: "POST" });
      expect(res.status).toBe(405);
    }
  });

  it("enforces centralized CSRF Origin, Sec-Fetch-Site, and form Content-Type guards on mutating /api/* routes", async () => {
    const evilOrigin = await fetchManual("/api/super/logout", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });
    expect(evilOrigin.status).toBe(403);
    expect((await evilOrigin.json()).error).toBe("CSRF_ORIGIN_MISMATCH");

    const crossSite = await fetchManual("/api/super/logout", {
      method: "POST",
      headers: { "Sec-Fetch-Site": "cross-site" },
    });
    expect(crossSite.status).toBe(403);
    expect((await crossSite.json()).error).toBe("CSRF_FORBIDDEN");

    const sameSite = await fetchManual("/api/super/logout", {
      method: "POST",
      headers: { "Sec-Fetch-Site": "same-site" },
    });
    expect(sameSite.status).toBe(403);
    expect((await sameSite.json()).error).toBe("CSRF_FORBIDDEN");

    const formUrlEncoded = await fetchManual("/api/super/logout", {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" },
      body: "foo=bar",
    });
    expect(formUrlEncoded.status).toBe(415);
    expect((await formUrlEncoded.json()).error).toBe("UNSUPPORTED_MEDIA_TYPE");

    const textPlain = await fetchManual("/api/super/logout", {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "text/plain; charset=utf-8" },
      body: "{}",
    });
    expect(textPlain.status).toBe(415);
    expect((await textPlain.json()).error).toBe("UNSUPPORTED_MEDIA_TYPE");

    const sameOriginOk = await fetchManual("/api/super/logout", {
      method: "POST",
      headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
    });
    expect(sameOriginOk.status).toBe(200);
    expect(sameOriginOk.headers.get("Cache-Control")).toBe("no-store");
  });
});
