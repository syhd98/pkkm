import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:workers";
import {
  getTenantBySlug,
  getTenantById,
  isSubscriptionExpired,
  createTenantWithInitialPeriodAndAdmin,
  deleteTenantPermanently,
  saveTenantLogo,
  getTenantAsset,
  cleanupUnusedTenantAssets,
  listPeriods,
  getPeriod,
  getActivePeriod,
  createPeriod,
  updatePeriod,
  setPeriodLocked,
  setActivePeriod,
  softDeletePeriod,
  restorePeriod,
  listUsers,
  getUserById,
  listScores,
  ensurePeriodAssessor,
  countDriveFileRefs,
  insertAuditLog,
} from "../src/db/tenantRepo.js";
import { verifyPassword } from "../src/lib/auth.js";

const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makeLogoBytes(marker) {
  const bytes = new Uint8Array(PNG_HEADER.length + 1);
  bytes.set(PNG_HEADER, 0);
  bytes[PNG_HEADER.length] = marker;
  return bytes;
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
  ]);
}

function tenantInputA(overrides = {}) {
  return {
    slug: "madrasah-a",
    name: "MTs Harapan A",
    level: "MTs",
    npsn: "10000001",
    nsm: "121200000001",
    headmasterName: "H. Ahmad A",
    headmasterNip: "197001011998031001",
    accreditationBadge: "A",
    addressFooter: "Jl. Pendidikan No. 1",
    period: {
      label: "PKKM 2025",
      yearLabel: "2025",
      academicYear: "2024/2025",
      pkkmMode: "tahunan",
      cityDateDefault: "Banyumas, 10 Desember 2025",
    },
    admin: {
      username: "admin_a",
      displayName: "Admin A",
      password: "PasswordA!1",
      defaultNamaPenilai: "Dr. Penilai A",
      defaultNip: "197501012000031001",
    },
    assessor: {
      username: "asesor_a",
      displayName: "Asesor A",
      password: "PasswordAsesorA!1",
      defaultNamaPenilai: "Pengawas A",
      defaultNip: "197601012001031002",
    },
    ...overrides,
  };
}

function tenantInputB(overrides = {}) {
  return {
    slug: "madrasah-b",
    name: "MA Harapan B",
    level: "MA",
    npsn: "10000002",
    nsm: "131200000002",
    headmasterName: "Hj. Fatimah B",
    headmasterNip: "197202021999032002",
    accreditationBadge: "B",
    addressFooter: "Jl. Madrasah No. 2",
    period: {
      label: "PKKM 2025",
      yearLabel: "2025",
      academicYear: "2024/2025",
      pkkmMode: "4_tahunan",
      cityDateDefault: "Cilacap, 12 Desember 2025",
    },
    admin: {
      username: "admin_b",
      displayName: "Admin B",
      password: "PasswordB!1",
      defaultNamaPenilai: "Dr. Penilai B",
      defaultNip: "197701012002031003",
    },
    ...overrides,
  };
}

describe("tenantRepo.js", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("evaluates isSubscriptionExpired cleanly for empty, invalid, future, and past timestamps", () => {
    const nowIso = "2026-06-01T12:00:00.000Z";
    expect(isSubscriptionExpired(null, nowIso)).toBe(false);
    expect(isSubscriptionExpired({ subscription_until: null }, nowIso)).toBe(false);
    expect(isSubscriptionExpired({ subscription_until: "" }, nowIso)).toBe(false);
    expect(isSubscriptionExpired({ subscription_until: "not-a-date" }, nowIso)).toBe(false);
    expect(isSubscriptionExpired({ subscription_until: "2026-06-01T12:00:00.000Z" }, nowIso)).toBe(false);
    expect(isSubscriptionExpired({ subscription_until: "2026-06-01T12:00:01.000Z" }, nowIso)).toBe(false);
    expect(isSubscriptionExpired({ subscription_until: "2026-06-01T11:59:59.000Z" }, nowIso)).toBe(true);
  });

  it("creates tenants atomically with initial active snapshot period and hashed users (defaulting public_preview = 0)", async () => {
    const created = await createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputA());
    expect(created.tenant.slug).toBe("madrasah-a");
    expect(created.tenant.public_preview).toBe(0);
    expect(created.tenant.status).toBe("active");
    expect(created.period.is_active).toBe(1);
    expect(created.period.is_locked).toBe(0);
    expect(created.period.template_version).toBe("juknis_1111_2019_v1");
    expect(created.period.madrasah_name_snapshot).toBe("MTs Harapan A");
    expect(created.period.headmaster_name_snapshot).toBe("H. Ahmad A");
    expect(created.period.headmaster_nip_snapshot).toBe("197001011998031001");
    expect(created.period.npsn_snapshot).toBe("10000001");
    expect(created.period.nsm_snapshot).toBe("121200000001");
    expect(created.period.accreditation_badge_snapshot).toBe("A");
    expect(created.period.address_footer_snapshot).toBe("Jl. Pendidikan No. 1");

    // Safe user objects must exclude password hashes/salts
    expect(created.admin).not.toHaveProperty("password_hash");
    expect(created.admin).not.toHaveProperty("password_salt");
    expect(created.assessor?.role).toBe("assessor");

    // Stored hash verifies with PBKDF2 100k
    const adminRow = await env.DB.prepare("SELECT password_salt, password_hash FROM users WHERE id = ?")
      .bind(created.admin.id)
      .first();
    expect(await verifyPassword("PasswordA!1", adminRow.password_salt, adminRow.password_hash)).toBe(true);

    expect((await getTenantBySlug(env.DB, "MADRASAH-A"))?.id).toBe(created.tenant.id);
    expect((await getTenantById(env.DB, created.tenant.id))?.slug).toBe("madrasah-a");
    expect(await getTenantBySlug(env.DB, "missing-tenant")).toBeNull();

    // Reject weak password, invalid slug, duplicate slug, and colliding assessor username without partial rows
    await expect(
      createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputB({ slug: "api" }))
    ).rejects.toMatchObject({ code: "INVALID_SLUG" });
    await expect(
      createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputB({ slug: "madrasah-a" }))
    ).rejects.toMatchObject({ code: "SLUG_EXISTS", status: 409 });
    await expect(
      createTenantWithInitialPeriodAndAdmin(
        env.DB,
        tenantInputB({ admin: { username: "adm", displayName: "A", password: "short" } })
      )
    ).rejects.toMatchObject({ code: "WEAK_PASSWORD" });
    await expect(
      createTenantWithInitialPeriodAndAdmin(
        env.DB,
        tenantInputB({
          assessor: { username: "admin_b", displayName: "Dup", password: "PasswordDup!1" },
        })
      )
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    const countTenants = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM tenants").first();
    const countPeriods = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM assessment_periods").first();
    const countUsers = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM users").first();
    expect(countTenants.cnt).toBe(1);
    expect(countPeriods.cnt).toBe(1);
    expect(countUsers.cnt).toBe(2);
  });

  it("strictly isolates Tenant A and Tenant B periods, users, scores, assets, and Drive ref counts", async () => {
    const a = await createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputA());
    const b = await createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputB());

    const logoB = await saveTenantLogo(env.DB, b.tenant.id, "school_logo", "image/png", makeLogoBytes(2), true);
    const now = new Date().toISOString();

    await env.DB.prepare(
      "INSERT INTO indicator_scores (tenant_id, period_id, user_id, code, score, updated_at) VALUES (?, ?, ?, '1.1.1', 4, ?)"
    )
      .bind(a.tenant.id, a.period.id, a.admin.id, now)
      .run();
    await env.DB.prepare(
      "INSERT INTO indicator_scores (tenant_id, period_id, user_id, code, score, updated_at) VALUES (?, ?, ?, '1.1.1', 2, ?)"
    )
      .bind(b.tenant.id, b.period.id, b.admin.id, now)
      .run();

    await env.DB.prepare(
      `INSERT INTO evidence_files (id, tenant_id, period_id, indicator_code, slot_key, display_name, original_filename, mime_type, ext, drive_file_id, created_at, updated_at)
       VALUES ('ev-b1', ?, ?, '1.1.1', 's1', 'Dok B', 'dok.pdf', 'application/pdf', 'PDF', 'shared-drv-id', ?, ?)`
    )
      .bind(b.tenant.id, b.period.id, now, now)
      .run();

    // Periods isolation
    const aPeriods = await listPeriods(env.DB, a.tenant.id);
    expect(aPeriods.map((p) => p.id)).toEqual([a.period.id]);
    expect(await getPeriod(env.DB, a.tenant.id, b.period.id)).toBeNull();
    expect((await getActivePeriod(env.DB, a.tenant.id))?.id).toBe(a.period.id);
    await expect(setActivePeriod(env.DB, a.tenant.id, b.period.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updatePeriod(env.DB, a.tenant.id, b.period.id, { label: "Hacked" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(softDeletePeriod(env.DB, a.tenant.id, b.period.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Users isolation
    const aUsers = await listUsers(env.DB, a.tenant.id);
    expect(aUsers).toHaveLength(2);
    expect(aUsers.every((u) => u.tenant_id === a.tenant.id)).toBe(true);
    expect(await getUserById(env.DB, a.tenant.id, b.admin.id)).toBeNull();

    // Scores isolation
    expect(await listScores(env.DB, a.tenant.id, b.period.id, b.admin.id)).toEqual([]);
    const aScores = await listScores(env.DB, a.tenant.id, a.period.id, a.admin.id);
    expect(aScores).toHaveLength(1);
    expect(aScores[0].score).toBe(4);

    // Assets & Drive ref count isolation
    expect(await getTenantAsset(env.DB, a.tenant.id, logoB.id)).toBeNull();
    expect((await getTenantAsset(env.DB, b.tenant.id, logoB.id))?.data).toBeInstanceOf(Uint8Array);
    expect(await countDriveFileRefs(env.DB, a.tenant.id, "shared-drv-id")).toBe(0);
    expect(await countDriveFileRefs(env.DB, b.tenant.id, "shared-drv-id")).toBe(1);
  });

  it("Review Focus #5: logo GC deletes unreferenced logos while protecting current_* and locked/soft-deleted period logos without NOT NULL errors", async () => {
    const a = await createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputA());
    const b = await createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputB());

    // Upload unused logo for Tenant B to ensure Tenant A GC never touches Tenant B
    const bLogo1 = await saveTenantLogo(env.DB, b.tenant.id, "school_logo", "image/png", makeLogoBytes(90), false);
    const bLogo2 = await saveTenantLogo(env.DB, b.tenant.id, "school_logo", "image/png", makeLogoBytes(91), false);

    // L1: attached to Period 1 & current
    const l1 = await saveTenantLogo(env.DB, a.tenant.id, "school_logo", "image/png", makeLogoBytes(1), true);
    expect((await getPeriod(env.DB, a.tenant.id, a.period.id)).school_logo_asset_id).toBe(l1.id);
    expect((await getTenantById(env.DB, a.tenant.id)).current_school_logo_asset_id).toBe(l1.id);

    // L2: applyToActivePeriod = false -> attached to current only; Period 1 keeps L1
    const l2 = await saveTenantLogo(env.DB, a.tenant.id, "school_logo", "image/png", makeLogoBytes(2), false);
    expect((await getPeriod(env.DB, a.tenant.id, a.period.id)).school_logo_asset_id).toBe(l1.id);
    expect((await getTenantById(env.DB, a.tenant.id)).current_school_logo_asset_id).toBe(l2.id);

    // Verify GC keeps BOTH L1 (Period 1) and L2 (current)
    const gcMid = await cleanupUnusedTenantAssets(env.DB, a.tenant.id);
    expect(gcMid.deletedCount).toBe(0);
    expect(await getTenantAsset(env.DB, a.tenant.id, l1.id)).not.toBeNull();
    expect(await getTenantAsset(env.DB, a.tenant.id, l2.id)).not.toBeNull();

    // L3: applyToActivePeriod = true -> replaces current AND unlocked Period 1; L1 & L2 now unreferenced
    const l3 = await saveTenantLogo(env.DB, a.tenant.id, "school_logo", "image/png", makeLogoBytes(3), true);
    const gcAfterL3 = await cleanupUnusedTenantAssets(env.DB, a.tenant.id);
    expect(gcAfterL3.deletedCount).toBe(2);
    expect(await getTenantAsset(env.DB, a.tenant.id, l1.id)).toBeNull();
    expect(await getTenantAsset(env.DB, a.tenant.id, l2.id)).toBeNull();
    const l3Asset = await getTenantAsset(env.DB, a.tenant.id, l3.id);
    expect(l3Asset).not.toBeNull();
    expect(l3Asset.data).toEqual(makeLogoBytes(3));

    // Tenant B's unreferenced bLogo1 was untouched by Tenant A's GC
    expect(await getTenantAsset(env.DB, b.tenant.id, bLogo1.id)).not.toBeNull();
    expect(await getTenantAsset(env.DB, b.tenant.id, bLogo2.id)).not.toBeNull();

    // Lock Period 1 while it references L3, then upload L4 (applyToActivePeriod = true)
    await setPeriodLocked(env.DB, a.tenant.id, a.period.id, true);
    const l4 = await saveTenantLogo(env.DB, a.tenant.id, "school_logo", "image/png", makeLogoBytes(4), true);
    expect(l4.appliedToActivePeriod).toBe(false);
    // Locked Period 1 still points to L3; current points to L4
    expect((await getPeriod(env.DB, a.tenant.id, a.period.id)).school_logo_asset_id).toBe(l3.id);
    expect((await getTenantById(env.DB, a.tenant.id)).current_school_logo_asset_id).toBe(l4.id);

    // Upload L5 without applying to active period -> L4 becomes unreferenced; L3 (locked P1) & L5 (current) MUST survive
    const l5 = await saveTenantLogo(env.DB, a.tenant.id, "school_logo", "image/png", makeLogoBytes(5), false);
    const gcLocked = await cleanupUnusedTenantAssets(env.DB, a.tenant.id);
    expect(gcLocked.deletedCount).toBe(1);
    expect(await getTenantAsset(env.DB, a.tenant.id, l4.id)).toBeNull();
    expect(await getTenantAsset(env.DB, a.tenant.id, l3.id)).not.toBeNull();
    expect(await getTenantAsset(env.DB, a.tenant.id, l5.id)).not.toBeNull();

    // Soft-deleted period also protects its referenced logo
    await setPeriodLocked(env.DB, a.tenant.id, a.period.id, false);
    await softDeletePeriod(env.DB, a.tenant.id, a.period.id);
    const p2 = await createPeriod(env.DB, a.tenant.id, {
      label: "PKKM 2026",
      yearLabel: "2026",
      pkkmMode: "tahunan",
      isActive: true,
    });
    expect(p2.school_logo_asset_id).toBe(l5.id); // snapshotted from current L5
    const gcSoftDeleted = await cleanupUnusedTenantAssets(env.DB, a.tenant.id);
    expect(gcSoftDeleted.deletedCount).toBe(0);
    expect(await getTenantAsset(env.DB, a.tenant.id, l3.id)).not.toBeNull();

    // Rejects invalid / prototype asset keys, mime type, and > 512 KB payloads
    await expect(
      saveTenantLogo(env.DB, a.tenant.id, "bad_key", "image/png", makeLogoBytes(1), false)
    ).rejects.toMatchObject({ code: "INVALID_ASSET_KEY" });
    await expect(
      saveTenantLogo(env.DB, a.tenant.id, "toString", "image/png", makeLogoBytes(1), false)
    ).rejects.toMatchObject({ code: "INVALID_ASSET_KEY" });
    await expect(
      saveTenantLogo(env.DB, a.tenant.id, "constructor", "image/png", makeLogoBytes(1), false)
    ).rejects.toMatchObject({ code: "INVALID_ASSET_KEY" });
    await expect(
      saveTenantLogo(env.DB, a.tenant.id, "pkkm_logo", "image/svg+xml", makeLogoBytes(1), false)
    ).rejects.toMatchObject({ code: "INVALID_MIME_TYPE" });
    await expect(
      saveTenantLogo(env.DB, a.tenant.id, "pkkm_logo", "image/png", new Uint8Array(512 * 1024 + 1), false)
    ).rejects.toMatchObject({ code: "ASSET_TOO_LARGE", status: 413 });
  });

  it("deletes a tenant permanently in one atomic batch with all child rows while leaving Tenant B untouched and writing 1 global audit entry", async () => {
    const a = await createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputA());
    const b = await createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputB());
    const now = new Date().toISOString();

    await saveTenantLogo(env.DB, a.tenant.id, "school_logo", "image/png", makeLogoBytes(10), true);
    await saveTenantLogo(env.DB, a.tenant.id, "pkkm_logo", "image/jpeg", makeLogoBytes(11), true);
    await ensurePeriodAssessor(env.DB, a.tenant.id, a.period.id, a.assessor, a.period);

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO indicator_scores (tenant_id, period_id, user_id, code, score, updated_at) VALUES (?, ?, ?, '1.1.1', 4, ?)"
      ).bind(a.tenant.id, a.period.id, a.assessor.id, now),
      env.DB.prepare(
        "INSERT INTO indicator_notes (tenant_id, period_id, user_id, code, note, updated_at) VALUES (?, ?, ?, '1.1.1', 'Bagus', ?)"
      ).bind(a.tenant.id, a.period.id, a.assessor.id, now),
      env.DB.prepare(
        `INSERT INTO evidence_files (id, tenant_id, period_id, indicator_code, slot_key, display_name, original_filename, mime_type, ext, drive_file_id, created_at, updated_at)
         VALUES ('ev-a1', ?, ?, '1.1.1', 's1', 'SK A', 'sk.pdf', 'application/pdf', 'PDF', 'drv-a1', ?, ?)`
      ).bind(a.tenant.id, a.period.id, now, now),
      env.DB.prepare(
        `INSERT INTO upload_sessions (id, tenant_id, period_id, user_id, purpose, indicator_code, slot_key, display_name, original_filename, mime_type, expected_size_bytes, drive_folder_id, drive_upload_url, status, expires_at, created_at)
         VALUES ('up-a1', ?, ?, ?, 'create', '1.1.1', 's1', 'SK A', 'sk.pdf', 'application/pdf', 100, 'fld-1', 'https://www.googleapis.com/upload', 'pending', ?, ?)`
      ).bind(a.tenant.id, a.period.id, a.admin.id, now, now),
      env.DB.prepare(
        "INSERT INTO oauth_states (nonce, tenant_id, slug, user_id, expires_at, created_at) VALUES ('nonce-a1', ?, 'madrasah-a', ?, ?, ?)"
      ).bind(a.tenant.id, a.admin.id, now, now),
      env.DB.prepare(
        "INSERT INTO tenant_drive_folders (tenant_id, period_id, folder_key, drive_folder_id, updated_at) VALUES (?, ?, '1.1.1', 'fld-1', ?)"
      ).bind(a.tenant.id, a.period.id, now),
    ]);
    await insertAuditLog(env.DB, {
      tenantId: a.tenant.id,
      periodId: a.period.id,
      actorKind: "tenant_user",
      actorId: a.admin.id,
      actorLabel: a.admin.display_name,
      action: "evidence.create",
      targetType: "evidence",
      targetId: "ev-a1",
      details: { name: "SK A" },
    });
    await insertAuditLog(env.DB, {
      tenantId: b.tenant.id,
      periodId: b.period.id,
      actorKind: "tenant_user",
      actorId: b.admin.id,
      actorLabel: b.admin.display_name,
      action: "period.create",
      targetType: "period",
      targetId: b.period.id,
    });

    const delResult = await deleteTenantPermanently(env.DB, a.tenant.id, {
      id: "sa-1",
      displayName: "Super Owner",
    });
    expect(delResult.deleted).toBe(true);
    expect(delResult.slug).toBe("madrasah-a");

    const tenantTables = [
      ["tenants", "id"],
      ["tenant_assets", "tenant_id"],
      ["assessment_periods", "tenant_id"],
      ["users", "tenant_id"],
      ["period_assessors", "tenant_id"],
      ["indicator_scores", "tenant_id"],
      ["indicator_notes", "tenant_id"],
      ["evidence_files", "tenant_id"],
      ["upload_sessions", "tenant_id"],
      ["oauth_states", "tenant_id"],
      ["tenant_drive_folders", "tenant_id"],
      ["audit_logs", "tenant_id"],
    ];
    for (const [table, col] of tenantTables) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE ${col} = ?`)
        .bind(a.tenant.id)
        .first();
      expect(row.cnt, `${table} should have 0 rows for deleted tenant`).toBe(0);
    }

    // Exactly 1 global deletion audit entry
    const globalAudits = await env.DB.prepare("SELECT * FROM audit_logs WHERE tenant_id IS NULL").all();
    expect(globalAudits.results).toHaveLength(1);
    expect(globalAudits.results[0].actor_kind).toBe("super_admin");
    expect(globalAudits.results[0].actor_id).toBe("sa-1");
    expect(globalAudits.results[0].action).toBe("tenant.delete_permanent");
    expect(JSON.parse(globalAudits.results[0].details_json)).toMatchObject({
      slug: "madrasah-a",
      deletedTenantId: a.tenant.id,
    });

    // Tenant B untouched
    expect(await getTenantById(env.DB, b.tenant.id)).not.toBeNull();
    const bAudits = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM audit_logs WHERE tenant_id = ?")
      .bind(b.tenant.id)
      .first();
    expect(bAudits.cnt).toBe(1);
  });

  it("enforces archive lock on updatePeriod and softDeletePeriod until explicitly unlocked, and swaps active periods atomically", async () => {
    const a = await createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputA());
    const p2 = await createPeriod(env.DB, a.tenant.id, {
      label: "PKKM 2026",
      yearLabel: "2026",
      pkkmMode: "tahunan",
      isActive: true,
    });
    expect(p2.is_active).toBe(1);
    expect((await getPeriod(env.DB, a.tenant.id, a.period.id)).is_active).toBe(0);

    // Swap active period back to period 1
    await setActivePeriod(env.DB, a.tenant.id, a.period.id);
    expect((await getActivePeriod(env.DB, a.tenant.id)).id).toBe(a.period.id);

    // Lock period 1
    const locked = await setPeriodLocked(env.DB, a.tenant.id, a.period.id, true);
    expect(locked.is_locked).toBe(1);

    // Idempotent lock remains allowed
    expect((await setPeriodLocked(env.DB, a.tenant.id, a.period.id, true)).is_locked).toBe(1);

    // Locked blocks pkkm_mode, snapshot updates, mixed unlock+edit, and soft delete
    await expect(
      updatePeriod(env.DB, a.tenant.id, a.period.id, { pkkm_mode: "4_tahunan" })
    ).rejects.toMatchObject({ code: "PERIOD_LOCKED", status: 423 });
    await expect(
      updatePeriod(env.DB, a.tenant.id, a.period.id, { headmaster_name_snapshot: "New Name" })
    ).rejects.toMatchObject({ code: "PERIOD_LOCKED", status: 423 });
    await expect(
      updatePeriod(env.DB, a.tenant.id, a.period.id, { is_locked: 0, pkkm_mode: "4_tahunan" })
    ).rejects.toMatchObject({ code: "PERIOD_LOCKED", status: 423 });
    await expect(
      softDeletePeriod(env.DB, a.tenant.id, a.period.id)
    ).rejects.toMatchObject({ code: "PERIOD_LOCKED", status: 423 });

    // Explicit unlock succeeds, then updates succeed
    const unlocked = await updatePeriod(env.DB, a.tenant.id, a.period.id, { is_locked: 0 });
    expect(unlocked.is_locked).toBe(0);
    const updated = await updatePeriod(env.DB, a.tenant.id, a.period.id, {
      pkkm_mode: "4_tahunan",
      headmaster_name_snapshot: "Kepala Baru",
    });
    expect(updated.pkkm_mode).toBe("4_tahunan");
    expect(updated.headmaster_name_snapshot).toBe("Kepala Baru");

    // Soft-delete clears is_active and hides from listPeriods
    await softDeletePeriod(env.DB, a.tenant.id, a.period.id);
    expect(await getPeriod(env.DB, a.tenant.id, a.period.id)).toBeNull();
    expect(await getActivePeriod(env.DB, a.tenant.id)).toBeNull();
    expect((await listPeriods(env.DB, a.tenant.id)).map((p) => p.id)).toEqual([p2.id]);

    // Activate p2, then confirm setActivePeriod on soft-deleted/nonexistent period preserves p2 atomically
    await setActivePeriod(env.DB, a.tenant.id, p2.id);
    expect((await getActivePeriod(env.DB, a.tenant.id))?.id).toBe(p2.id);
    await expect(setActivePeriod(env.DB, a.tenant.id, a.period.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
    await expect(setActivePeriod(env.DB, a.tenant.id, "nonexistent-period")).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
    expect((await getActivePeriod(env.DB, a.tenant.id))?.id).toBe(p2.id);

    // restorePeriod on an already active non-deleted period preserves is_active = 1
    expect((await restorePeriod(env.DB, a.tenant.id, p2.id)).is_active).toBe(1);
    expect((await getActivePeriod(env.DB, a.tenant.id))?.id).toBe(p2.id);

    // restorePeriod on soft-deleted period clears deleted_at and keeps is_active = 0
    const restored = await restorePeriod(env.DB, a.tenant.id, a.period.id);
    expect(restored.deleted_at).toBeNull();
    expect(restored.is_active).toBe(0);
    expect((await getActivePeriod(env.DB, a.tenant.id))?.id).toBe(p2.id);
  });

  it("seeds period_assessors once on first write and freezes it against later user default changes", async () => {
    const a = await createTenantWithInitialPeriodAndAdmin(env.DB, tenantInputA());
    const first = await ensurePeriodAssessor(env.DB, a.tenant.id, a.period.id, a.assessor, a.period);
    expect(first.nama_penilai).toBe("Pengawas A");
    expect(first.nip).toBe("197601012001031002");
    expect(first.tempat_tanggal).toBe("Banyumas, 10 Desember 2025");

    // Mutate user defaults & period city_date_default
    await env.DB.prepare(
      "UPDATE users SET default_nama_penilai = 'Pengawas Baru', default_nip = '999999999999999999' WHERE id = ?"
    )
      .bind(a.assessor.id)
      .run();
    const updatedUser = await getUserById(env.DB, a.tenant.id, a.assessor.id);
    const updatedPeriod = { ...a.period, city_date_default: "Purwokerto, 1 Januari 2027" };

    const second = await ensurePeriodAssessor(env.DB, a.tenant.id, a.period.id, updatedUser, updatedPeriod);
    expect(second.nama_penilai).toBe("Pengawas A");
    expect(second.nip).toBe("197601012001031002");
    expect(second.tempat_tanggal).toBe("Banyumas, 10 Desember 2025");
  });
});
