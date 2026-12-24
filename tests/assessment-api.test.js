import { describe, it, expect, beforeEach } from "vitest";
import { SELF, env } from "cloudflare:test";
import { hashPassword } from "../src/lib/auth.js";
import { ANNUAL_CODES, FOUR_YEAR_CODES } from "../public/js/shared/templateIndex.js";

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
  let body = opts.body;
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.json);
  }
  if (!headers.has("CF-Connecting-IP")) {
    headers.set("CF-Connecting-IP", opts.ip || "203.0.113.20");
  }
  return SELF.fetch(`${ORIGIN}${path}`, {
    method: opts.method || "GET",
    headers,
    body,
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

async function seedFixture() {
  const superPw = "SuperPassword!123";
  const superHash = await hashPassword(superPw);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO super_admins (id, username, display_name, password_salt, password_hash, session_version, created_at, updated_at)
     VALUES (?, 'rootadmin', 'Root Super Admin', ?, ?, 1, ?, ?)`
  )
    .bind(crypto.randomUUID(), superHash.salt, superHash.hash, now, now)
    .run();

  const superLogin = await req("/api/super/login", {
    method: "POST",
    json: { username: "rootadmin", password: superPw },
  });
  const superCookie = `pkkm_super_session=${makeCookieJar(superLogin).pairs.pkkm_super_session}`;

  const createA = await req("/api/super/tenants", {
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
      period: {
        label: "PKKM 2025",
        yearLabel: "2025",
        academicYear: "2024/2025",
        pkkmMode: "tahunan",
        cityDateDefault: "Purwokerto, 12 Des 2025",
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
        defaultNamaPenilai: "Dr. Ahmad Fauzi",
        defaultNip: "196901011995031002",
      },
    },
  });
  const tenantA = await createA.json();

  const createB = await req("/api/super/tenants", {
    method: "POST",
    cookie: superCookie,
    json: {
      slug: "beta-ma",
      name: "MA Beta Cendekia",
      level: "MA",
      period: {
        label: "PKKM 2025",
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
  const tenantB = await createB.json();

  const loginAdminA = await req("/api/m/alpha-mts/login", {
    method: "POST",
    json: { username: "admin", password: "AdminAlpha!1" },
  });
  const adminACookie = `pkkm_sess_alpha-mts=${makeCookieJar(loginAdminA).pairs["pkkm_sess_alpha-mts"]}`;

  // Create second assessor in Tenant A
  const createAsesor2 = await req("/api/m/alpha-mts/users", {
    method: "POST",
    cookie: adminACookie,
    json: {
      username: "asesor2",
      displayName: "Asesor Dua",
      role: "assessor",
      password: "AsesorAlpha!2",
      defaultNamaPenilai: "Dra. Siti Aminah",
      defaultNip: "197202021998032001",
    },
  });
  const asesor2 = (await createAsesor2.json()).user;

  const loginAsesor1 = await req("/api/m/alpha-mts/login", {
    method: "POST",
    json: { username: "asesor1", password: "AsesorAlpha!1" },
  });
  const asesor1Cookie = `pkkm_sess_alpha-mts=${makeCookieJar(loginAsesor1).pairs["pkkm_sess_alpha-mts"]}`;

  const loginAsesor2 = await req("/api/m/alpha-mts/login", {
    method: "POST",
    json: { username: "asesor2", password: "AsesorAlpha!2" },
  });
  const asesor2Cookie = `pkkm_sess_alpha-mts=${makeCookieJar(loginAsesor2).pairs["pkkm_sess_alpha-mts"]}`;

  return {
    superCookie,
    tenantA,
    tenantB,
    adminACookie,
    asesor1Cookie,
    asesor2Cookie,
    asesor1: tenantA.assessor,
    asesor2,
    adminA: tenantA.admin,
    periodA: tenantA.period,
    periodB: tenantB.period,
  };
}

function buildScores(codeSet, scoreValue) {
  const out = {};
  for (const code of codeSet) {
    out[code] = scoreValue;
  }
  return out;
}

beforeEach(async () => {
  await resetDb();
});

describe("Assessment API & Portal Route", () => {
  it("always returns 401 for unauthenticated assessment reads/writes even when public_preview = 1", async () => {
    const { adminACookie, periodA } = await seedFixture();

    // Enable public_preview = 1
    const enablePreview = await req("/api/m/alpha-mts/settings", {
      method: "PUT",
      cookie: adminACookie,
      json: { public_preview: 1 },
    });
    expect(enablePreview.status).toBe(200);

    // Bootstrap now shows activePeriod publicly, but assessment endpoints MUST still 401
    const bootRes = await req("/api/m/alpha-mts/bootstrap");
    expect(bootRes.status).toBe(200);
    expect((await bootRes.json()).activePeriod?.id).toBe(periodA.id);

    expect((await req(`/api/m/alpha-mts/assessment?periodId=${periodA.id}`)).status).toBe(401);
    expect((await req(`/api/m/alpha-mts/assessment/combined?periodId=${periodA.id}`)).status).toBe(
      401
    );
    expect(
      (
        await req("/api/m/alpha-mts/assessment/score", {
          method: "PUT",
          json: { periodId: periodA.id, code: "1.1.1", score: 4 },
        })
      ).status
    ).toBe(401);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/note", {
          method: "PUT",
          json: { periodId: periodA.id, code: "1.1.1", note: "Catatan" },
        })
      ).status
    ).toBe(401);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/meta", {
          method: "PUT",
          json: { periodId: periodA.id, namaPenilai: "X" },
        })
      ).status
    ).toBe(401);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/import", {
          method: "POST",
          json: { periodId: periodA.id, version: 3, scores: { "1.1.1": 3 } },
        })
      ).status
    ).toBe(401);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/reset", {
          method: "POST",
          json: { periodId: periodA.id },
        })
      ).status
    ).toBe(401);
  });

  it("enforces assessor privacy (403 on peer read/write and combined) while allowing Admin read-only monitoring", async () => {
    const {
      adminACookie,
      asesor1Cookie,
      asesor2Cookie,
      asesor1,
      asesor2,
      periodA,
    } = await seedFixture();

    // Assessor 1 writes a score and note
    const putScore = await req("/api/m/alpha-mts/assessment/score", {
      method: "PUT",
      cookie: asesor1Cookie,
      json: { periodId: periodA.id, code: "1.1.1", score: 4 },
    });
    expect(putScore.status).toBe(200);

    const putNote = await req("/api/m/alpha-mts/assessment/note", {
      method: "PUT",
      cookie: asesor1Cookie,
      json: { periodId: periodA.id, code: "1.1.1", note: "Struktur lengkap" },
    });
    expect(putNote.status).toBe(200);

    // Assessor 2 CANNOT read Assessor 1
    expect(
      (
        await req(`/api/m/alpha-mts/assessment?periodId=${periodA.id}&target=${asesor1.id}`, {
          cookie: asesor2Cookie,
        })
      ).status
    ).toBe(403);

    // Assessor 2 CANNOT write Assessor 1's score, note, meta, import, or reset
    expect(
      (
        await req("/api/m/alpha-mts/assessment/score", {
          method: "PUT",
          cookie: asesor2Cookie,
          json: { periodId: periodA.id, target: asesor1.id, code: "1.1.1", score: 1 },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/note", {
          method: "PUT",
          cookie: asesor2Cookie,
          json: { periodId: periodA.id, target: asesor1.id, code: "1.1.1", note: "Hack" },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/meta", {
          method: "PUT",
          cookie: asesor2Cookie,
          json: { periodId: periodA.id, target: asesor1.id, namaPenilai: "Hack" },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/import", {
          method: "POST",
          cookie: asesor2Cookie,
          json: { periodId: periodA.id, target: asesor1.id, version: 3, scores: { "1.1.1": 1 } },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/reset", {
          method: "POST",
          cookie: asesor2Cookie,
          json: { periodId: periodA.id, target: asesor1.id },
        })
      ).status
    ).toBe(403);

    // Assessors CANNOT access /assessment/combined
    expect(
      (
        await req(`/api/m/alpha-mts/assessment/combined?periodId=${periodA.id}`, {
          cookie: asesor1Cookie,
        })
      ).status
    ).toBe(403);

    // Admin CAN read Assessor 1 with readOnly: true
    const adminRead = await req(
      `/api/m/alpha-mts/assessment?periodId=${periodA.id}&target=${asesor1.id}`,
      { cookie: adminACookie }
    );
    expect(adminRead.status).toBe(200);
    const adminReadJson = await adminRead.json();
    expect(adminReadJson.readOnly).toBe(true);
    expect(adminReadJson.targetUser.id).toBe(asesor1.id);
    expect(adminReadJson.targetUser.password_hash).toBeUndefined();
    expect(adminReadJson.scores["1.1.1"]).toBe(4);
    expect(adminReadJson.notes["1.1.1"]).toBe("Struktur lengkap");
    expect(adminReadJson.summary.totalScored).toBe(1);
    expect(adminReadJson.summary.totalScore).toBe(4);

    // Admin CAN call /assessment/combined
    const combRes = await req(`/api/m/alpha-mts/assessment/combined?periodId=${periodA.id}`, {
      cookie: adminACookie,
    });
    expect(combRes.status).toBe(200);
    const combJson = await combRes.json();
    expect(combJson.completeAssessors).toHaveLength(0);
    expect(combJson.incompleteAssessors).toHaveLength(1);
    expect(combJson.incompleteAssessors[0].userId).toBe(asesor1.id);
    expect(combJson.canExportCombined).toBe(false);

    // Assessor 2's own view is untouched and writable
    const selfRead = await req(`/api/m/alpha-mts/assessment?periodId=${periodA.id}`, {
      cookie: asesor2Cookie,
    });
    expect(selfRead.status).toBe(200);
    const selfJson = await selfRead.json();
    expect(selfJson.readOnly).toBe(false);
    expect(selfJson.targetUser.id).toBe(asesor2.id);
    expect(selfJson.scores).toEqual({});
  });

  it("auto-creates frozen period_assessors snapshot on first write and supports clearing score with null", async () => {
    const { adminACookie, asesor1Cookie, asesor1, tenantA, periodA } = await seedFixture();

    // Before first write, no period_assessors row exists
    const beforeRow = await env.DB.prepare(
      "SELECT * FROM period_assessors WHERE tenant_id = ? AND period_id = ? AND user_id = ?"
    )
      .bind(tenantA.tenant.id, periodA.id, asesor1.id)
      .first();
    expect(beforeRow).toBeNull();

    // First score write auto-creates period_assessors seeded from user defaults & period city_date_default
    const write1 = await req("/api/m/alpha-mts/assessment/score", {
      method: "PUT",
      cookie: asesor1Cookie,
      json: { periodId: periodA.id, code: "1.1.1", score: 3 },
    });
    expect(write1.status).toBe(200);
    const write1Json = await write1.json();
    expect(write1Json.assessorMeta.nama_penilai).toBe("Dr. Ahmad Fauzi");
    expect(write1Json.assessorMeta.nip).toBe("196901011995031002");
    expect(write1Json.assessorMeta.tempat_tanggal).toBe("Purwokerto, 12 Des 2025");

    // Admin updates user defaults & period city_date_default afterwards
    await req(`/api/m/alpha-mts/users/${asesor1.id}`, {
      method: "PATCH",
      cookie: adminACookie,
      json: { defaultNamaPenilai: "Nama Baru", defaultNip: "999999999" },
    });
    await req(`/api/m/alpha-mts/periods/${periodA.id}`, {
      method: "PATCH",
      cookie: adminACookie,
      json: { cityDateDefault: "Kota Baru, 99 Des 2099" },
    });

    // Next score write MUST preserve frozen snapshot
    const write2 = await req("/api/m/alpha-mts/assessment/score", {
      method: "PUT",
      cookie: asesor1Cookie,
      json: { periodId: periodA.id, code: "1.1.2", score: 4 },
    });
    expect(write2.status).toBe(200);
    const write2Json = await write2.json();
    expect(write2Json.assessorMeta.nama_penilai).toBe("Dr. Ahmad Fauzi");
    expect(write2Json.assessorMeta.nip).toBe("196901011995031002");
    expect(write2Json.assessorMeta.tempat_tanggal).toBe("Purwokerto, 12 Des 2025");

    // Clearing score with null removes it from DB and updates summary
    const clearRes = await req("/api/m/alpha-mts/assessment/score", {
      method: "PUT",
      cookie: asesor1Cookie,
      json: { periodId: periodA.id, code: "1.1.1", score: null },
    });
    expect(clearRes.status).toBe(200);
    const clearJson = await clearRes.json();
    expect(clearJson.summary.totalScored).toBe(1);
    expect(clearJson.summary.totalScore).toBe(4);
    expect(clearJson.score).toBeNull();

    // Assessor can explicitly update their own meta for the period
    const metaRes = await req("/api/m/alpha-mts/assessment/meta", {
      method: "PUT",
      cookie: asesor1Cookie,
      json: {
        periodId: periodA.id,
        namaPenilai: "Dr. Ahmad Fauzi, M.Pd.",
        nip: "196901011995031002",
        tempatTanggal: "Banyumas, 15 Des 2025",
      },
    });
    expect(metaRes.status).toBe(200);
    expect((await metaRes.json()).assessorMeta.nama_penilai).toBe("Dr. Ahmad Fauzi, M.Pd.");
  });

  it("Review Focus #2: mode-filters 5.1.1 when switching 4_tahunan -> tahunan and restores intact on switch back", async () => {
    const { adminACookie, asesor1Cookie, asesor1, periodA } = await seedFixture();

    // Switch period to 4_tahunan
    const to4 = await req(`/api/m/alpha-mts/periods/${periodA.id}`, {
      method: "PATCH",
      cookie: adminACookie,
      json: { pkkm_mode: "4_tahunan" },
    });
    expect(to4.status).toBe(200);

    // Write scores & notes for 1.1.1 and 5.1.1
    expect(
      (
        await req("/api/m/alpha-mts/assessment/score", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, code: "1.1.1", score: 3 },
        })
      ).status
    ).toBe(200);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/score", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, code: "5.1.1", score: 4 },
        })
      ).status
    ).toBe(200);
    expect(
      (
        await req("/api/m/alpha-mts/assessment/note", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, code: "5.1.1", note: "Juara provinsi" },
        })
      ).status
    ).toBe(200);

    const read4 = await (
      await req(`/api/m/alpha-mts/assessment?periodId=${periodA.id}`, { cookie: asesor1Cookie })
    ).json();
    expect(read4.summary.totalIndicators).toBe(108);
    expect(read4.summary.totalScored).toBe(2);
    expect(read4.summary.totalScore).toBe(7);
    expect(read4.scores["5.1.1"]).toBe(4);
    expect(read4.notes["5.1.1"]).toBe("Juara provinsi");

    // Switch back to tahunan (non-destructive)
    const toAnnual = await req(`/api/m/alpha-mts/periods/${periodA.id}`, {
      method: "PATCH",
      cookie: adminACookie,
      json: { pkkm_mode: "tahunan" },
    });
    expect(toAnnual.status).toBe(200);

    // Writing 5.1.1 in tahunan mode MUST be rejected (400)
    expect(
      (
        await req("/api/m/alpha-mts/assessment/score", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, code: "5.1.1", score: 2 },
        })
      ).status
    ).toBe(400);

    // GET /assessment MUST filter out 5.1.1 from totals, completeness, scores & notes
    const readAnnual = await (
      await req(`/api/m/alpha-mts/assessment?periodId=${periodA.id}`, { cookie: asesor1Cookie })
    ).json();
    expect(readAnnual.summary.totalIndicators).toBe(95);
    expect(readAnnual.summary.totalScored).toBe(1);
    expect(readAnnual.summary.totalScore).toBe(3);
    expect(readAnnual.scores["5.1.1"]).toBeUndefined();
    expect(readAnnual.notes["5.1.1"]).toBeUndefined();

    // GET /assessment/combined MUST also filter out 5.1.1
    const combAnnual = await (
      await req(`/api/m/alpha-mts/assessment/combined?periodId=${periodA.id}`, {
        cookie: adminACookie,
      })
    ).json();
    const entry = combAnnual.incompleteAssessors.find((a) => a.userId === asesor1.id);
    expect(entry).toBeTruthy();
    expect(entry.totalScored).toBe(1);
    expect(entry.totalScore).toBe(3);
    expect(entry.byPart["5"]).toBeUndefined();

    // Switch back to 4_tahunan — 5.1.1 MUST be restored intact
    const backTo4 = await req(`/api/m/alpha-mts/periods/${periodA.id}`, {
      method: "PATCH",
      cookie: adminACookie,
      json: { pkkm_mode: "4_tahunan" },
    });
    expect(backTo4.status).toBe(200);

    const read4Again = await (
      await req(`/api/m/alpha-mts/assessment?periodId=${periodA.id}`, { cookie: asesor1Cookie })
    ).json();
    expect(read4Again.summary.totalIndicators).toBe(108);
    expect(read4Again.summary.totalScored).toBe(2);
    expect(read4Again.summary.totalScore).toBe(7);
    expect(read4Again.scores["5.1.1"]).toBe(4);
    expect(read4Again.notes["5.1.1"]).toBe("Juara provinsi");
  });

  it("Review Focus #3: enforces 423 PERIOD_LOCKED and 402 SUBSCRIPTION_EXPIRED while preserving reads", async () => {
    const { superCookie, adminACookie, asesor1Cookie, tenantA, periodA } = await seedFixture();

    // Seed one score first
    expect(
      (
        await req("/api/m/alpha-mts/assessment/score", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, code: "1.1.1", score: 4 },
        })
      ).status
    ).toBe(200);

    // Lock period
    const lockRes = await req(`/api/m/alpha-mts/periods/${periodA.id}/lock`, {
      method: "POST",
      cookie: adminACookie,
      json: { locked: true },
    });
    expect(lockRes.status).toBe(200);

    // All writes return 423 PERIOD_LOCKED
    for (const call of [
      () =>
        req("/api/m/alpha-mts/assessment/score", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, code: "1.1.2", score: 3 },
        }),
      () =>
        req("/api/m/alpha-mts/assessment/note", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, code: "1.1.1", note: "Edit" },
        }),
      () =>
        req("/api/m/alpha-mts/assessment/meta", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, namaPenilai: "Baru" },
        }),
      () =>
        req("/api/m/alpha-mts/assessment/import", {
          method: "POST",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, version: 3, scores: { "1.1.2": 3 } },
        }),
      () =>
        req("/api/m/alpha-mts/assessment/reset", {
          method: "POST",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id },
        }),
    ]) {
      const res = await call();
      expect(res.status).toBe(423);
      expect((await res.json()).error).toBe("PERIOD_LOCKED");
    }

    // Reads remain available with readOnly: true
    const lockedRead = await (
      await req(`/api/m/alpha-mts/assessment?periodId=${periodA.id}`, { cookie: asesor1Cookie })
    ).json();
    expect(lockedRead.readOnly).toBe(true);
    expect(lockedRead.scores["1.1.1"]).toBe(4);
    expect(
      (
        await req(`/api/m/alpha-mts/assessment/combined?periodId=${periodA.id}`, {
          cookie: adminACookie,
        })
      ).status
    ).toBe(200);

    // Unlock period, then expire subscription
    expect(
      (
        await req(`/api/m/alpha-mts/periods/${periodA.id}/lock`, {
          method: "POST",
          cookie: adminACookie,
          json: { locked: false },
        })
      ).status
    ).toBe(200);

    const expireRes = await req(`/api/super/tenants/${tenantA.tenant.id}`, {
      method: "PATCH",
      cookie: superCookie,
      json: { subscriptionUntil: "2020-01-01T00:00:00.000Z" },
    });
    expect(expireRes.status).toBe(200);

    // All writes return 402 SUBSCRIPTION_EXPIRED
    for (const call of [
      () =>
        req("/api/m/alpha-mts/assessment/score", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, code: "1.1.2", score: 3 },
        }),
      () =>
        req("/api/m/alpha-mts/assessment/note", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, code: "1.1.1", note: "Edit" },
        }),
      () =>
        req("/api/m/alpha-mts/assessment/meta", {
          method: "PUT",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, namaPenilai: "Baru" },
        }),
      () =>
        req("/api/m/alpha-mts/assessment/import", {
          method: "POST",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id, version: 3, scores: { "1.1.2": 3 } },
        }),
      () =>
        req("/api/m/alpha-mts/assessment/reset", {
          method: "POST",
          cookie: asesor1Cookie,
          json: { periodId: periodA.id },
        }),
    ]) {
      const res = await call();
      expect(res.status).toBe(402);
      expect((await res.json()).error).toBe("SUBSCRIPTION_EXPIRED");
    }

    // Reads MUST remain available in Grace Mode
    const graceRead = await (
      await req(`/api/m/alpha-mts/assessment?periodId=${periodA.id}`, { cookie: asesor1Cookie })
    ).json();
    expect(graceRead.readOnly).toBe(true);
    expect(graceRead.subscriptionExpired).toBe(true);
    expect(graceRead.scores["1.1.1"]).toBe(4);

    const graceCombined = await req(`/api/m/alpha-mts/assessment/combined?periodId=${periodA.id}`, {
      cookie: adminACookie,
    });
    expect(graceCombined.status).toBe(200);
  });

  it("validates POST /assessment/import for v3/v2 payloads, rejects 5.x.x in tahunan mode, and supports /reset", async () => {
    const { adminACookie, asesor1Cookie, asesor2Cookie, tenantA, periodA } = await seedFixture();

    // Rejects 5.x.x in tahunan mode
    const bad5 = await req("/api/m/alpha-mts/assessment/import", {
      method: "POST",
      cookie: asesor1Cookie,
      json: {
        periodId: periodA.id,
        version: 3,
        templateVersion: "juknis_1111_2019_v1",
        pkkmMode: "4_tahunan",
        scores: { "1.1.1": 4, "5.1.1": 4 },
      },
    });
    expect(bad5.status).toBe(400);

    // Rejects note > 4000 chars
    const badNote = await req("/api/m/alpha-mts/assessment/import", {
      method: "POST",
      cookie: asesor1Cookie,
      json: {
        periodId: periodA.id,
        version: 3,
        scores: { "1.1.1": 4 },
        notes: { "1.1.1": "a".repeat(4001) },
      },
    });
    expect(badNote.status).toBe(400);

    // Accepts valid v3 full annual payload for Assessor 1 (all 4s -> 100.00 Amat Baik)
    const v3Scores = buildScores(ANNUAL_CODES, 4);
    const okV3 = await req("/api/m/alpha-mts/assessment/import", {
      method: "POST",
      cookie: asesor1Cookie,
      json: {
        periodId: periodA.id,
        version: 3,
        templateVersion: "juknis_1111_2019_v1",
        pkkmMode: "tahunan",
        assessor: {
          namaPenilai: "Dr. Ahmad Fauzi",
          nipPenilai: "196901011995031002",
          tempatTanggal: "Banyumas, 10 Des 2025",
        },
        scores: v3Scores,
        notes: { "1.1.1": "Sangat baik ملاحظة عربية" },
      },
    });
    expect(okV3.status).toBe(200);
    const okV3Json = await okV3.json();
    expect(okV3Json.summary.isComplete).toBe(true);
    expect(okV3Json.summary.nilaiAkhir).toBe(100);
    expect(okV3Json.summary.predikat).toBe("Amat Baik");

    // Accepts legacy v2 full annual payload for Assessor 2 (all 3s -> 75.00 Cukup)
    const v2Scores = buildScores(ANNUAL_CODES, 3);
    const okV2 = await req("/api/m/alpha-mts/assessment/import", {
      method: "POST",
      cookie: asesor2Cookie,
      json: {
        periodId: periodA.id,
        version: 2,
        scores: v2Scores,
        notes: { "2.1.1": "Perlu dilengkapi dokumentasi" },
      },
    });
    expect(okV2.status).toBe(200);
    const okV2Json = await okV2.json();
    expect(okV2Json.summary.nilaiAkhir).toBe(75);
    expect(okV2Json.summary.predikat).toBe("Cukup");

    // Combined summary averages ONLY complete assessors -> (100 + 75) / 2 = 87.50 Baik
    const comb = await (
      await req(`/api/m/alpha-mts/assessment/combined?periodId=${periodA.id}`, {
        cookie: adminACookie,
      })
    ).json();
    expect(comb.completeAssessors).toHaveLength(2);
    expect(comb.incompleteAssessors).toHaveLength(0);
    expect(comb.canExportCombined).toBe(true);
    expect(comb.averageNilaiAkhir).toBe(87.5);
    expect(comb.predikat).toBe("Baik");

    // Admin has only 1 score (incomplete) — must NOT affect combined average
    await req("/api/m/alpha-mts/assessment/score", {
      method: "PUT",
      cookie: adminACookie,
      json: { periodId: periodA.id, code: "1.1.1", score: 1 },
    });
    const combWithIncomplete = await (
      await req(`/api/m/alpha-mts/assessment/combined?periodId=${periodA.id}`, {
        cookie: adminACookie,
      })
    ).json();
    expect(combWithIncomplete.completeAssessors).toHaveLength(2);
    expect(combWithIncomplete.incompleteAssessors).toHaveLength(1);
    expect(combWithIncomplete.averageNilaiAkhir).toBe(87.5);

    // Reset clears ONLY caller's own scores/notes and records audit log
    const resetRes = await req("/api/m/alpha-mts/assessment/reset", {
      method: "POST",
      cookie: asesor1Cookie,
      json: { periodId: periodA.id },
    });
    expect(resetRes.status).toBe(200);
    const resetJson = await resetRes.json();
    expect(resetJson.summary.totalScored).toBe(0);

    // Assessor 2 remains intact
    const read2 = await (
      await req(`/api/m/alpha-mts/assessment?periodId=${periodA.id}`, { cookie: asesor2Cookie })
    ).json();
    expect(read2.summary.totalScored).toBe(95);

    // Audit logs recorded assessment.import and assessment.reset
    const audits = await env.DB.prepare(
      "SELECT action FROM audit_logs WHERE tenant_id = ? ORDER BY created_at ASC"
    )
      .bind(tenantA.tenant.id)
      .all();
    const actions = (audits.results || []).map((r) => r.action);
    expect(actions).toContain("assessment.import");
    expect(actions).toContain("assessment.reset");

    // Also verify 4_tahunan accepts 5.x.x import cleanly
    await req(`/api/m/alpha-mts/periods/${periodA.id}`, {
      method: "PATCH",
      cookie: adminACookie,
      json: { pkkm_mode: "4_tahunan" },
    });
    const import4 = await req("/api/m/alpha-mts/assessment/import", {
      method: "POST",
      cookie: asesor1Cookie,
      json: {
        periodId: periodA.id,
        version: 3,
        pkkmMode: "4_tahunan",
        scores: buildScores(FOUR_YEAR_CODES, 4),
      },
    });
    expect(import4.status).toBe(200);
    expect((await import4.json()).summary.totalIndicators).toBe(108);
  });

  it("isolates cross-tenant assessment reads/periodIds and serves /m/:slug portal HTML with strict CSP", async () => {
    const { adminACookie, periodB } = await seedFixture();

    // Cross-tenant cookie rejected
    expect((await req("/api/m/beta-ma/assessment", { cookie: adminACookie })).status).toBe(401);

    // Cross-tenant periodId rejected with 404
    expect(
      (await req(`/api/m/alpha-mts/assessment?periodId=${periodB.id}`, { cookie: adminACookie }))
        .status
    ).toBe(404);

    // Unknown or invalid portal slug returns 404
    expect((await req("/m/nonexistent-madrasah")).status).toBe(404);
    expect((await req("/m/a")).status).toBe(404);

    // Existing tenant portal serves portal.html with strict CSP and zero inline scripts/handlers
    const portalRes = await req("/m/alpha-mts");
    expect(portalRes.status).toBe(200);
    const csp = portalRes.headers.get("Content-Security-Policy") || "";
    expect(csp).toContain("script-src 'self'");
    const html = await portalRes.text();
    expect(html).toContain('type="module"');
    expect(html).toContain("/js/portal.js");
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });
});
