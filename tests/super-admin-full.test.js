import { describe, it, expect, beforeEach } from "vitest";
import { SELF, env } from "cloudflare:test";
import { hashPassword } from "../src/lib/auth.js";

const ORIGIN = "https://pkkm-test.example";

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

async function req(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (opts.cookie) headers.set("Cookie", opts.cookie);
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    opts.body = JSON.stringify(opts.json);
  }
  if (!headers.has("CF-Connecting-IP")) {
    headers.set("CF-Connecting-IP", opts.ip || "203.0.113.42");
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
    env.DB.prepare(
      "UPDATE tenants SET current_school_logo_asset_id = NULL, current_pkkm_logo_asset_id = NULL"
    ),
    env.DB.prepare("DELETE FROM tenant_assets"),
    env.DB.prepare("DELETE FROM tenants"),
    env.DB.prepare("DELETE FROM login_rate_limits"),
    env.DB.prepare("DELETE FROM super_admins"),
  ]);
}

async function seedAndLoginSuper() {
  const password = "SuperAdmin#Strong2029";
  const hashed = await hashPassword(password);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO super_admins (id, username, display_name, password_salt, password_hash, session_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
  )
    .bind(id, "superroot", "Super Admin Utama", hashed.salt, hashed.hash, now, now)
    .run();

  const loginRes = await req("/api/super/login", {
    method: "POST",
    json: { username: "superroot", password },
  });
  expect(loginRes.status).toBe(200);
  const jar = makeCookieJar(loginRes);
  return { id, cookie: `pkkm_super_session=${jar.pairs.pkkm_super_session}` };
}

async function createTenantViaApi(superCookie, overrides = {}) {
  const slug = overrides.slug || "madrasah-satu";
  const res = await req("/api/super/tenants", {
    method: "POST",
    cookie: superCookie,
    json: {
      slug,
      name: overrides.name || "MTs Harapan Bangsa",
      level: overrides.level || "MTs",
      npsn: overrides.npsn || "20901001",
      nsm: overrides.nsm || "121233090001",
      headmasterName: overrides.headmasterName || "Drs. Ahmad Fauzi",
      headmasterNip: overrides.headmasterNip || "197505052000031002",
      accreditationBadge: "A",
      addressFooter: "Jl. Pendidikan No. 10",
      subscriptionUntil: overrides.subscriptionUntil ?? null,
      period: {
        label: overrides.periodLabel || "PKKM 2025",
        yearLabel: overrides.yearLabel || "2025",
        academicYear: "2024/2025",
        pkkmMode: overrides.pkkmMode || "tahunan",
        cityDateDefault: "Semarang, 12 Des 2025",
      },
      admin: {
        username: "admin",
        displayName: "Admin Madrasah",
        password: "AdminPass!123",
      },
      assessor: {
        username: "asesor1",
        displayName: "Pengawas Satu",
        password: "AsesorPass!123",
        defaultNamaPenilai: "H. Pengawas M.Pd",
        defaultNip: "196801011995031001",
      },
    },
  });
  expect(res.status).toBe(201);
  return res.json();
}

beforeEach(async () => {
  await resetDb();
});

describe("Task 12: Full Super Admin API & Console Page", () => {
  it("lists all tenant periods including soft-deleted ones and restores a soft-deleted period with is_active=0 without colliding with an active period", async () => {
    const { cookie: superCookie } = await seedAndLoginSuper();
    const created = await createTenantViaApi(superCookie, { slug: "madrasah-restore" });
    const tenantId = created.tenant.id;
    const activePeriodId = created.period.id;

    // Login as buyer admin to create a second period and soft-delete it
    const adminLoginRes = await req("/api/m/madrasah-restore/login", {
      method: "POST",
      json: { username: "admin", password: "AdminPass!123" },
    });
    expect(adminLoginRes.status).toBe(200);
    const adminJar = makeCookieJar(adminLoginRes);
    const adminCookie = `pkkm_sess_madrasah-restore=${adminJar.pairs["pkkm_sess_madrasah-restore"]}`;

    const createPeriod2Res = await req("/api/m/madrasah-restore/periods", {
      method: "POST",
      cookie: adminCookie,
      json: {
        label: "PKKM 4 Tahunan 2028",
        yearLabel: "2028",
        academicYear: "2027/2028",
        pkkmMode: "4_tahunan",
        isActive: false,
      },
    });
    expect(createPeriod2Res.status).toBe(201);
    const { period: period2 } = await createPeriod2Res.json();

    // Soft-delete period2 while period1 remains active (is_active = 1)
    const delRes = await req(`/api/m/madrasah-restore/periods/${period2.id}`, {
      method: "DELETE",
      cookie: adminCookie,
    });
    expect(delRes.status).toBe(200);

    // Unauthenticated access to Super Admin periods list & restore must fail with 401
    expect((await req(`/api/super/tenants/${tenantId}/periods`)).status).toBe(401);
    expect(
      (
        await req(`/api/super/tenants/${tenantId}/periods/${period2.id}/restore`, {
          method: "POST",
        })
      ).status
    ).toBe(401);

    // Super Admin lists periods including soft-deleted ones
    const listBefore = await req(`/api/super/tenants/${tenantId}/periods`, {
      cookie: superCookie,
    });
    expect(listBefore.status).toBe(200);
    const listBeforeJson = await listBefore.json();
    expect(listBeforeJson.periods).toHaveLength(2);
    const deletedRow = listBeforeJson.periods.find((p) => p.id === period2.id);
    expect(deletedRow.deleted_at).toBeTruthy();

    // Restore soft-deleted period while activePeriodId is still is_active = 1
    const restoreRes = await req(
      `/api/super/tenants/${tenantId}/periods/${period2.id}/restore`,
      {
        method: "POST",
        cookie: superCookie,
      }
    );
    expect(restoreRes.status).toBe(200);
    const restoreJson = await restoreRes.json();
    expect(restoreJson.ok).toBe(true);
    expect(restoreJson.period.id).toBe(period2.id);
    expect(restoreJson.period.deleted_at).toBeNull();
    expect(restoreJson.period.is_active).toBe(0);

    // Confirm active period stayed active without colliding with idx_one_active_period
    const listAfter = await req(`/api/super/tenants/${tenantId}/periods`, {
      cookie: superCookie,
    });
    expect(listAfter.status).toBe(200);
    const listAfterJson = await listAfter.json();
    const p1 = listAfterJson.periods.find((p) => p.id === activePeriodId);
    const p2 = listAfterJson.periods.find((p) => p.id === period2.id);
    expect(p1.is_active).toBe(1);
    expect(p1.deleted_at).toBeNull();
    expect(p2.is_active).toBe(0);
    expect(p2.deleted_at).toBeNull();

    // Confirm audit log recorded period.restore
    const auditRes = await req(`/api/super/audit-logs?tenantId=${tenantId}`, {
      cookie: superCookie,
    });
    expect(auditRes.status).toBe(200);
    const auditJson = await auditRes.json();
    const restoreAudits = auditJson.auditLogs.filter(
      (a) => a.action === "period.restore" && a.target_id === period2.id
    );
    expect(restoreAudits).toHaveLength(1);

    // Repeating restore on already-restored period is idempotent without duplicate audit rows
    const restoreAgain = await req(
      `/api/super/tenants/${tenantId}/periods/${period2.id}/restore`,
      { method: "POST", cookie: superCookie }
    );
    expect(restoreAgain.status).toBe(200);
    const auditAfterAgain = await (
      await req(`/api/super/audit-logs?tenantId=${tenantId}`, { cookie: superCookie })
    ).json();
    expect(
      auditAfterAgain.auditLogs.filter(
        (a) => a.action === "period.restore" && a.target_id === period2.id
      )
    ).toHaveLength(1);

    // Non-existent tenant or period returns 404
    expect(
      (await req("/api/super/tenants/nonexistent-tenant/periods", { cookie: superCookie })).status
    ).toBe(404);
    expect(
      (
        await req(`/api/super/tenants/${tenantId}/periods/nonexistent-period/restore`, {
          method: "POST",
          cookie: superCookie,
        })
      ).status
    ).toBe(404);
  });

  it("exports full tenant profile, periods, users, scores, notes, and evidence manifest while strictly excluding secrets", async () => {
    const { cookie: superCookie } = await seedAndLoginSuper();
    const created = await createTenantViaApi(superCookie, { slug: "madrasah-export" });
    const tenantId = created.tenant.id;
    const periodId = created.period.id;
    const assessorId = created.assessor.id;
    const now = new Date().toISOString();

    // Store an encrypted refresh token on tenant to prove it is never leaked
    const secretTokenCipher = "iv-secret-00112233:ciphertext-top-secret-refresh-token";
    await env.DB.prepare(
      `UPDATE tenants
       SET gdrive_status = 'connected',
           gdrive_email = 'drive-owner@madrasah.example',
           gdrive_refresh_token_enc = ?,
           gdrive_root_folder_id = 'root-folder-xyz',
           gdrive_connected_at = ?
       WHERE id = ?`
    )
      .bind(secretTokenCipher, now, tenantId)
      .run();

    // Insert assessor metadata, score, note, and evidence file
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO period_assessors (tenant_id, period_id, user_id, nama_penilai, nip, tempat_tanggal, updated_at)
         VALUES (?, ?, ?, 'H. Pengawas M.Pd', '196801011995031001', 'Semarang, 12 Des 2025', ?)`
      ).bind(tenantId, periodId, assessorId, now),
      env.DB.prepare(
        `INSERT INTO indicator_scores (tenant_id, period_id, user_id, code, score, updated_at)
         VALUES (?, ?, ?, '1.1.1', 4, ?)`
      ).bind(tenantId, periodId, assessorId, now),
      env.DB.prepare(
        `INSERT INTO indicator_notes (tenant_id, period_id, user_id, code, note, updated_at)
         VALUES (?, ?, ?, '1.1.1', 'Dokumen struktur organisasi lengkap dan terbaru.', ?)`
      ).bind(tenantId, periodId, assessorId, now),
      env.DB.prepare(
        `INSERT INTO evidence_files (
          id, tenant_id, period_id, indicator_code, slot_key, display_name,
          original_filename, mime_type, ext, file_size_bytes, drive_file_id,
          drive_folder_id, owner_gdrive_email, sort_order, uploaded_by_user_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, '1.1.1', 's1', 'SK Struktur Organisasi', 'SK_Struktur.pdf',
          'application/pdf', 'PDF', 24576, 'drive-file-001', 'folder-ind-111',
          'drive-owner@madrasah.example', 0, ?, ?, ?)`
      ).bind(crypto.randomUUID(), tenantId, periodId, created.admin.id, now, now),
    ]);

    const exportRes = await req(`/api/super/tenants/${tenantId}/export`, {
      cookie: superCookie,
    });
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("Content-Disposition")).toContain(
      'filename="pkkm-export-madrasah-export.json"'
    );

    const rawText = await exportRes.text();
    // Strict secret exclusion check across entire serialized response
    expect(rawText).not.toContain("gdrive_refresh_token_enc");
    expect(rawText).not.toContain(secretTokenCipher);
    expect(rawText).not.toContain("password_hash");
    expect(rawText).not.toContain("password_salt");

    const payload = JSON.parse(rawText);
    expect(payload.tenant.id).toBe(tenantId);
    expect(payload.tenant.slug).toBe("madrasah-export");
    expect(payload.tenant.name).toBe("MTs Harapan Bangsa");
    expect(payload.tenant.gdrive_refresh_token_enc).toBeUndefined();

    expect(payload.periods).toHaveLength(1);
    expect(payload.periods[0].id).toBe(periodId);

    expect(payload.users).toHaveLength(2);
    for (const u of payload.users) {
      expect(u.password_hash).toBeUndefined();
      expect(u.password_salt).toBeUndefined();
    }

    expect(payload.periodAssessors).toHaveLength(1);
    expect(payload.scores).toHaveLength(1);
    expect(payload.scores[0]).toMatchObject({ code: "1.1.1", score: 4 });
    expect(payload.notes).toHaveLength(1);
    expect(payload.notes[0]).toMatchObject({
      code: "1.1.1",
      note: "Dokumen struktur organisasi lengkap dan terbaru.",
    });
    expect(payload.evidenceFiles).toHaveLength(1);
    expect(payload.evidenceFiles[0]).toMatchObject({
      indicator_code: "1.1.1",
      slot_key: "s1",
      display_name: "SK Struktur Organisasi",
      drive_file_id: "drive-file-001",
    });
  });

  it("filters Super Admin audit logs strictly by tenantId", async () => {
    const { cookie: superCookie } = await seedAndLoginSuper();
    const tenantA = await createTenantViaApi(superCookie, {
      slug: "madrasah-audit-a",
      name: "MTs Audit A",
    });
    const tenantB = await createTenantViaApi(superCookie, {
      slug: "madrasah-audit-b",
      name: "MA Audit B",
    });

    // Perform distinct audited actions on A and B
    const suspendA = await req(`/api/super/tenants/${tenantA.tenant.id}`, {
      method: "PATCH",
      cookie: superCookie,
      json: { status: "suspended" },
    });
    expect(suspendA.status).toBe(200);

    const resetB = await req(`/api/super/tenants/${tenantB.tenant.id}/reset-admin-password`, {
      method: "POST",
      cookie: superCookie,
      json: { password: "NewPassword!987" },
    });
    expect(resetB.status).toBe(200);

    // Filter by Tenant A
    const logsARes = await req(`/api/super/audit-logs?tenantId=${tenantA.tenant.id}`, {
      cookie: superCookie,
    });
    expect(logsARes.status).toBe(200);
    const logsA = (await logsARes.json()).auditLogs;
    expect(logsA.length).toBeGreaterThanOrEqual(2);
    expect(logsA.every((entry) => entry.tenant_id === tenantA.tenant.id)).toBe(true);
    expect(logsA.some((entry) => entry.action === "tenant.suspend")).toBe(true);
    expect(logsA.some((entry) => entry.action === "user.password_reset")).toBe(false);

    // Filter by Tenant B
    const logsBRes = await req(`/api/super/audit-logs?tenantId=${tenantB.tenant.id}`, {
      cookie: superCookie,
    });
    expect(logsBRes.status).toBe(200);
    const logsB = (await logsBRes.json()).auditLogs;
    expect(logsB.length).toBeGreaterThanOrEqual(2);
    expect(logsB.every((entry) => entry.tenant_id === tenantB.tenant.id)).toBe(true);
    expect(logsB.some((entry) => entry.action === "user.password_reset")).toBe(true);
    expect(logsB.some((entry) => entry.action === "tenant.suspend")).toBe(false);

    // Unfiltered includes both tenants
    const allLogsRes = await req("/api/super/audit-logs", { cookie: superCookie });
    expect(allLogsRes.status).toBe(200);
    const allLogs = (await allLogsRes.json()).auditLogs;
    expect(allLogs.some((e) => e.tenant_id === tenantA.tenant.id)).toBe(true);
    expect(allLogs.some((e) => e.tenant_id === tenantB.tenant.id)).toBe(true);
  });

  it("serves GET /superadmin with strict CSP headers and zero inline scripts or inline event handlers", async () => {
    const res = await req("/superadmin");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");

    const csp = res.headers.get("Content-Security-Policy") || "";
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");

    const html = await res.text();
    expect(html).toContain('<script type="module" src="/js/superadmin.js"></script>');
    // Zero inline <script> blocks (every <script must have a src attribute)
    const scriptTags = html.match(/<script\b[^>]*>/gi) || [];
    expect(scriptTags.length).toBeGreaterThan(0);
    for (const tag of scriptTags) {
      expect(tag).toMatch(/\bsrc\s*=/i);
    }
    // Zero inline on*= event attributes
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it("exposes subscription Grace Mode status and supports permanent deletion with global audit log", async () => {
    const { cookie: superCookie } = await seedAndLoginSuper();
    const created = await createTenantViaApi(superCookie, {
      slug: "madrasah-grace-del",
      name: "MI Nusantara Grace",
      subscriptionUntil: "2020-01-01T23:59:59.000Z",
    });
    const tenantId = created.tenant.id;

    // List tenants shows subscriptionExpired = true (Grace Mode)
    const listRes = await req("/api/super/tenants?q=madrasah-grace-del", {
      cookie: superCookie,
    });
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.tenants).toHaveLength(1);
    expect(listJson.tenants[0].subscriptionExpired).toBe(true);

    // Clear subscription_until -> subscriptionExpired becomes false
    const patchRes = await req(`/api/super/tenants/${tenantId}`, {
      method: "PATCH",
      cookie: superCookie,
      json: { subscription_until: null },
    });
    expect(patchRes.status).toBe(200);
    const patchJson = await patchRes.json();
    expect(patchJson.tenant.subscription_until).toBeNull();
    expect(patchJson.tenant.subscriptionExpired).toBe(false);

    // Permanent delete returns driveNote and records global super_admin deletion audit row
    const delRes = await req(`/api/super/tenants/${tenantId}`, {
      method: "DELETE",
      cookie: superCookie,
    });
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json();
    expect(delJson.deleted).toBe(true);
    expect(delJson.driveNote).toBeTruthy();

    const globalLogsRes = await req("/api/super/audit-logs?q=delete_permanent", {
      cookie: superCookie,
    });
    expect(globalLogsRes.status).toBe(200);
    const globalLogs = (await globalLogsRes.json()).auditLogs;
    expect(
      globalLogs.some(
        (entry) =>
          entry.action === "tenant.delete_permanent" &&
          entry.tenant_id === null &&
          entry.target_id === tenantId
      )
    ).toBe(true);
  });

  it("supports Super Admin password change via PUT /api/super/password with session revocation and audit logging", async () => {
    // Unauthenticated rejected
    const unauthRes = await req("/api/super/password", {
      method: "PUT",
      json: { currentPassword: "SuperAdmin#Strong2029", newPassword: "NewSuperAdmin#Password2030" },
    });
    expect(unauthRes.status).toBe(401);

    // Wrong method rejected
    const { id: superId, cookie: oldCookie } = await seedAndLoginSuper();
    const methodRes = await req("/api/super/password", {
      method: "POST",
      cookie: oldCookie,
      json: { currentPassword: "SuperAdmin#Strong2029", newPassword: "NewSuperAdmin#Password2030" },
    });
    expect(methodRes.status).toBe(405);

    // Weak new password (< 12 chars) rejected
    const weakRes = await req("/api/super/password", {
      method: "PUT",
      cookie: oldCookie,
      json: { currentPassword: "SuperAdmin#Strong2029", newPassword: "short123" },
    });
    expect(weakRes.status).toBe(400);
    expect((await weakRes.json()).error).toBe("WEAK_PASSWORD");

    // Wrong current password rejected without revoking active session
    const wrongRes = await req("/api/super/password", {
      method: "PUT",
      cookie: oldCookie,
      json: { currentPassword: "WrongCurrentPassword123", newPassword: "NewSuperAdmin#Password2030" },
    });
    expect(wrongRes.status).toBe(401);
    expect((await wrongRes.json()).error).toBe("INVALID_CREDENTIALS");

    const stillActiveRes = await req("/api/super/me", { cookie: oldCookie });
    expect(stillActiveRes.status).toBe(200);

    // Valid password change rotates session cookie and increments session_version
    const newPassword = "NewSuperAdmin#Password2030";
    const okRes = await req("/api/super/password", {
      method: "PUT",
      cookie: oldCookie,
      json: { currentPassword: "SuperAdmin#Strong2029", newPassword },
    });
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson.ok).toBe(true);
    expect(okJson.superAdmin.session_version).toBe(2);
    expect(okJson.superAdmin).not.toHaveProperty("password_hash");
    expect(okJson.superAdmin).not.toHaveProperty("password_salt");

    const newJar = makeCookieJar(okRes);
    expect(newJar.pairs.pkkm_super_session).toBeTruthy();
    const newCookie = `pkkm_super_session=${newJar.pairs.pkkm_super_session}`;

    // Old cookie immediately invalidated, new cookie works
    expect((await req("/api/super/me", { cookie: oldCookie })).status).toBe(401);
    expect((await req("/api/super/me", { cookie: newCookie })).status).toBe(200);

    // Old password rejected, new password accepted on login
    expect(
      (
        await req("/api/super/login", {
          method: "POST",
          json: { username: "superroot", password: "SuperAdmin#Strong2029" },
        })
      ).status
    ).toBe(401);
    expect(
      (
        await req("/api/super/login", {
          method: "POST",
          json: { username: "superroot", password: newPassword },
        })
      ).status
    ).toBe(200);

    // Global audit log recorded without leaking secrets
    const auditRes = await req("/api/super/audit-logs?q=super_admin.password_change", {
      cookie: newCookie,
    });
    expect(auditRes.status).toBe(200);
    const auditText = await auditRes.text();
    expect(auditText).not.toContain(newPassword);
    expect(auditText).not.toContain("SuperAdmin#Strong2029");
    const auditJson = JSON.parse(auditText);
    expect(
      auditJson.auditLogs.some(
        (entry) =>
          entry.action === "super_admin.password_change" &&
          entry.tenant_id === null &&
          entry.actor_kind === "super_admin" &&
          entry.target_id === superId
      )
    ).toBe(true);

    // UI button exists in /superadmin HTML with strict CSP intact
    const pageRes = await req("/superadmin");
    const html = await pageRes.text();
    expect(html).toContain('id="sa-change-pw-btn"');
    expect(html).toContain("Ganti Password");
  });

  it("rate limits repeated wrong currentPassword attempts on PUT /api/super/password", async () => {
    const { cookie } = await seedAndLoginSuper();
    const headers = { "CF-Connecting-IP": "198.51.100.42" };

    for (let i = 0; i < 10; i += 1) {
      const res = await req("/api/super/password", {
        method: "PUT",
        cookie,
        headers,
        json: { currentPassword: `WrongPassword#${i}`, newPassword: "ValidNewPassword#2030" },
      });
      expect(res.status).toBe(401);
    }

    const blocked = await req("/api/super/password", {
      method: "PUT",
      cookie,
      headers,
      json: { currentPassword: "WrongPassword#11", newPassword: "ValidNewPassword#2030" },
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await blocked.json()).error).toBe("RATE_LIMITED");
  });
});
