import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/worker.js";
import { hashPassword } from "../src/lib/auth.js";
import { encryptSecret } from "../src/lib/crypto.js";

const ORIGIN = "https://pkkm-test.example";
const DRIVE_UPLOAD_PREFIX = "https://www.googleapis.com/upload/drive/v3/files";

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
  let body = opts.body;
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.json);
  }
  if (!headers.has("CF-Connecting-IP")) {
    headers.set("CF-Connecting-IP", opts.ip || "203.0.113.77");
  }
  const init = {
    method: opts.method || "GET",
    headers,
    body,
    redirect: "manual",
  };
  if (opts.env) {
    return worker.fetch(new Request(`${ORIGIN}${path}`, init), opts.env);
  }
  return SELF.fetch(`${ORIGIN}${path}`, init);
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

async function seedTenant({
  slug = "madrasah-a",
  name = "MTs Negeri Contoh A",
  publicPreview = 0,
  subscriptionUntil = null,
  gdriveConnected = true,
  gdriveEmail = "drive-a@yayasan.example",
  rootFolderId = "",
  pkkmMode = "tahunan",
} = {}) {
  const now = new Date().toISOString();
  const tenantId = crypto.randomUUID();
  const periodId = crypto.randomUUID();
  const adminId = crypto.randomUUID();
  const assessorId = crypto.randomUUID();
  const adminHashed = await hashPassword("AdminPass!1");
  const assessorHashed = await hashPassword("AsesorPass!1");
  const encToken = gdriveConnected
    ? await encryptSecret(`1//refresh-${slug}`, env.TOKEN_ENCRYPTION_KEY)
    : "";

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO tenants (
        id, slug, name, level, public_preview, status, subscription_until,
        gdrive_status, gdrive_email, gdrive_refresh_token_enc, gdrive_root_folder_id,
        gdrive_connected_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'MTs', ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      tenantId,
      slug,
      name,
      publicPreview,
      subscriptionUntil,
      gdriveConnected ? "connected" : "disconnected",
      gdriveConnected ? gdriveEmail : "",
      encToken,
      rootFolderId || `root-${slug}`,
      gdriveConnected ? now : "",
      now,
      now
    ),
    env.DB.prepare(
      `INSERT INTO assessment_periods (
        id, tenant_id, template_version, label, year_label, pkkm_mode,
        madrasah_name_snapshot, is_active, is_locked, gdrive_folder_id, created_at, updated_at
      ) VALUES (?, ?, 'juknis_1111_2019_v1', 'PKKM 2026', '2026', ?, ?, 1, 0, ?, ?, ?)`
    ).bind(periodId, tenantId, pkkmMode, name, `period-folder-${slug}`, now, now),
    env.DB.prepare(
      `INSERT INTO users (
        id, tenant_id, username, display_name, role, password_salt, password_hash,
        session_version, is_active, created_at, updated_at
      ) VALUES (?, ?, 'admin', 'Admin Utama', 'admin', ?, ?, 1, 1, ?, ?)`
    ).bind(adminId, tenantId, adminHashed.salt, adminHashed.hash, now, now),
    env.DB.prepare(
      `INSERT INTO users (
        id, tenant_id, username, display_name, role, password_salt, password_hash,
        session_version, is_active, created_at, updated_at
      ) VALUES (?, ?, 'asesor', 'Asesor Satu', 'assessor', ?, ?, 1, 1, ?, ?)`
    ).bind(assessorId, tenantId, assessorHashed.salt, assessorHashed.hash, now, now),
  ]);

  return { tenantId, slug, name, periodId, adminId, assessorId, gdriveEmail };
}

async function seedExtraPeriod(
  tenantId,
  { label = "PKKM 2025", yearLabel = "2025", pkkmMode = "tahunan", isActive = 0, isLocked = 0, deletedAt = null } = {}
) {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO assessment_periods (
      id, tenant_id, template_version, label, year_label, pkkm_mode,
      madrasah_name_snapshot, is_active, is_locked, deleted_at, gdrive_folder_id, created_at, updated_at
    ) VALUES (?, ?, 'juknis_1111_2019_v1', ?, ?, ?, 'MTs', ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, tenantId, label, yearLabel, pkkmMode, isActive, isLocked, deletedAt, `pf-${id}`, now, now)
    .run();
  return id;
}

async function loginTenant(slug, username, password) {
  const res = await req(`/api/m/${slug}/login`, {
    method: "POST",
    json: { username, password },
  });
  expect(res.status).toBe(200);
  const pairs = parseSetCookiePairs(res);
  const cookieName = `pkkm_sess_${slug}`;
  return `${cookieName}=${pairs[cookieName]}`;
}

async function seedEvidenceRow({
  tenantId,
  periodId,
  indicatorCode = "1.1.1",
  slotKey = "s1",
  displayName = "SK Struktur Organisasi 2026-2030",
  originalFilename = "SK_Struktur_Organisasi_2026-2030.pdf",
  mimeType = "application/pdf",
  ext = "PDF",
  fileSizeBytes = 1024,
  driveFileId = "old-drive-id-1",
  driveFolderId = "ind-folder-111",
  ownerGdriveEmail = "drive-a@yayasan.example",
  uploadedByUserId = null,
}) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO evidence_files (
      id, tenant_id, period_id, indicator_code, slot_key, display_name,
      original_filename, mime_type, ext, file_size_bytes, drive_file_id,
      drive_folder_id, owner_gdrive_email, copied_from_evidence_id,
      sort_order, uploaded_by_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?)`
  )
    .bind(
      id,
      tenantId,
      periodId,
      indicatorCode,
      slotKey,
      displayName,
      originalFilename,
      mimeType,
      ext,
      fileSizeBytes,
      driveFileId,
      driveFolderId,
      ownerGdriveEmail,
      uploadedByUserId,
      now,
      now
    )
    .run();
  return id;
}

function createDriveHarness({
  permissionStatus = 200,
  trashStatusById = {},
  defaultTrashStatus = 200,
  filesById = {},
  searchResultBySessionId = {},
  onChunkPut = null,
  onPermission = null,
  onRename = null,
  onTrash = null,
  onInitUpload = null,
} = {}) {
  const files = new Map(Object.entries(filesById));
  const trashedIds = [];
  const renamedCalls = [];
  const permissionCalls = [];
  const chunkPutCalls = [];
  const initUploadCalls = [];
  const externalCalls = [];
  let folderSeq = 0;
  let uploadSeq = 0;

  const mock = vi.fn(async (url, init = {}) => {
    const urlStr = String(url);
    const parsed = new URL(urlStr);
    const method = init.method || "GET";

    if (urlStr === "https://oauth2.googleapis.com/token") {
      return jsonRes({ access_token: "ya29.test-token", token_type: "Bearer" });
    }

    if (parsed.origin !== "https://www.googleapis.com") {
      externalCalls.push({ url: urlStr, method });
      throw new Error(`SSRF BLOCKED: unexpected outbound fetch to ${urlStr}`);
    }

    // Folder search or upload-session orphan search
    if (method === "GET" && parsed.pathname === "/drive/v3/files") {
      const q = parsed.searchParams.get("q") || "";
      const sessionMatch = q.match(/key='uploadSessionId' and value='([^']+)'/);
      if (sessionMatch) {
        const sid = sessionMatch[1];
        const hit = searchResultBySessionId[sid];
        if (hit instanceof Error) throw hit;
        if (typeof hit === "number") {
          return jsonRes({ error: { code: hit, message: "Search error" } }, hit);
        }
        return jsonRes({ files: hit ? [hit] : [] });
      }
      return jsonRes({ files: [] });
    }

    // Create folder
    if (method === "POST" && parsed.pathname === "/drive/v3/files") {
      folderSeq += 1;
      const body = JSON.parse(String(init.body || "{}"));
      return jsonRes({ id: `folder-${folderSeq}`, name: body.name, appProperties: body.appProperties });
    }

    // Init resumable upload
    if (method === "POST" && parsed.pathname === "/upload/drive/v3/files") {
      uploadSeq += 1;
      const body = JSON.parse(String(init.body || "{}"));
      const headers = new Headers(init.headers);
      const uploadUrl = `${DRIVE_UPLOAD_PREFIX}?uploadType=resumable&upload_id=uid-${uploadSeq}`;
      initUploadCalls.push({ body, origin: headers.get("Origin"), uploadUrl });
      if (onInitUpload) {
        onInitUpload({ body, headers, uploadUrl });
      }
      return new Response(null, {
        status: 200,
        headers: { Location: uploadUrl },
      });
    }

    // Chunk PUT
    if (method === "PUT" && parsed.pathname === "/upload/drive/v3/files") {
      const headers = new Headers(init.headers);
      chunkPutCalls.push({
        url: urlStr,
        contentRange: headers.get("Content-Range"),
        contentType: headers.get("Content-Type"),
        byteLength: init.body?.byteLength ?? 0,
      });
      if (onChunkPut) {
        return onChunkPut({ url: urlStr, init, headers });
      }
      return new Response(null, { status: 308 });
    }

    // Set permissions
    if (method === "POST" && parsed.pathname.endsWith("/permissions")) {
      const parts = parsed.pathname.split("/");
      const fileId = parts[parts.length - 2];
      permissionCalls.push({ fileId, body: JSON.parse(String(init.body || "{}")) });
      if (onPermission) return onPermission(fileId);
      if (permissionStatus === 200) {
        return jsonRes({ id: "anyoneWithLink" }, 200);
      }
      return jsonRes({ error: { code: permissionStatus, message: "Forbidden" } }, permissionStatus);
    }

    // GET metadata
    if (method === "GET" && parsed.pathname.startsWith("/drive/v3/files/")) {
      const fileId = parsed.pathname.split("/").pop();
      const meta = files.get(fileId);
      if (!meta) {
        return jsonRes({ error: { code: 404, message: "File not found" } }, 404);
      }
      return jsonRes(meta, 200);
    }

    // PATCH rename or trash
    if (method === "PATCH" && parsed.pathname.startsWith("/drive/v3/files/")) {
      const fileId = parsed.pathname.split("/").pop();
      const body = JSON.parse(String(init.body || "{}"));
      if (body.trashed === true) {
        trashedIds.push(fileId);
        if (onTrash) return onTrash(fileId);
        const status = Object.hasOwn(trashStatusById, fileId)
          ? trashStatusById[fileId]
          : defaultTrashStatus;
        if (status >= 400) {
          return jsonRes({ error: { code: status, message: "Trash error" } }, status);
        }
        return jsonRes({ id: fileId, trashed: true }, 200);
      }
      if (typeof body.name === "string") {
        renamedCalls.push({ fileId, name: body.name });
        if (onRename) return onRename(fileId, body.name);
        return jsonRes({ id: fileId, name: body.name }, 200);
      }
    }

    throw new Error(`Unexpected fetch: ${method} ${urlStr}`);
  });

  function registerFile(id, meta) {
    files.set(id, { id, ...meta });
  }

  return {
    mock,
    files,
    registerFile,
    trashedIds,
    renamedCalls,
    permissionCalls,
    chunkPutCalls,
    initUploadCalls,
    externalCalls,
  };
}

async function initUploadAndRegister(slug, adminCookie, drive, {
  periodId,
  purpose = "create",
  targetEvidenceId,
  indicatorCode = "1.1.1",
  slotKey = "s1",
  displayName,
  filename = "1_SK_Struktur_2026-2030.pdf",
  mimeType = "application/pdf",
  fileSize = 2048,
  driveFileId,
  origin = ORIGIN,
}) {
  const res = await req(`/api/m/${slug}/evidence/init-upload`, {
    method: "POST",
    cookie: adminCookie,
    headers: { Origin: origin },
    json: {
      periodId,
      purpose,
      ...(targetEvidenceId ? { targetEvidenceId } : {}),
      indicatorCode,
      slotKey,
      ...(displayName !== undefined ? { displayName } : {}),
      filename,
      mimeType,
      fileSize,
    },
  });
  expect(res.status).toBe(201);
  const data = await res.json();
  const initCall = drive.initUploadCalls[drive.initUploadCalls.length - 1];
  const sessionRow = await env.DB.prepare("SELECT * FROM upload_sessions WHERE id = ?")
    .bind(data.uploadSessionId)
    .first();

  if (driveFileId) {
    drive.registerFile(driveFileId, {
      name: filename,
      mimeType,
      size: String(fileSize),
      parents: [sessionRow.drive_folder_id],
      trashed: false,
      appProperties: initCall.body.appProperties,
    });
  }

  return { data, sessionRow, initCall };
}

async function runScheduled() {
  const pending = [];
  await worker.scheduled({}, env, {
    waitUntil(p) {
      pending.push(p);
    },
  });
  await Promise.all(pending);
}

describe("Evidence API & scheduled cleanup", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDb();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe("auth, active-period-only public preview, RBAC, and cross-tenant isolation", () => {
    it("blocks unauthenticated GET when public_preview=0, and allows ONLY active non-deleted period when public_preview=1", async () => {
      const privateTenant = await seedTenant({ slug: "priv-mts", publicPreview: 0 });
      await seedEvidenceRow({ tenantId: privateTenant.tenantId, periodId: privateTenant.periodId });

      const unauthPriv = await req(`/api/m/${privateTenant.slug}/evidence`);
      expect(unauthPriv.status).toBe(401);

      const pubTenant = await seedTenant({ slug: "pub-mts", publicPreview: 1 });
      const inactivePeriodId = await seedExtraPeriod(pubTenant.tenantId, {
        label: "PKKM 2025",
        yearLabel: "2025",
        isActive: 0,
      });
      const deletedPeriodId = await seedExtraPeriod(pubTenant.tenantId, {
        label: "PKKM Deleted",
        yearLabel: "2024",
        isActive: 0,
        deletedAt: new Date().toISOString(),
      });

      await seedEvidenceRow({
        tenantId: pubTenant.tenantId,
        periodId: pubTenant.periodId,
        driveFileId: "pub-active-file",
        ownerGdriveEmail: "secret-owner@yayasan.example",
      });
      await seedEvidenceRow({
        tenantId: pubTenant.tenantId,
        periodId: inactivePeriodId,
        driveFileId: "pub-inactive-file",
      });
      await seedEvidenceRow({
        tenantId: pubTenant.tenantId,
        periodId: deletedPeriodId,
        driveFileId: "pub-deleted-file",
      });

      // Active period (omitted & explicit) returns 200 without leaking admin-only owner email
      const pubDefault = await req(`/api/m/${pubTenant.slug}/evidence`);
      expect(pubDefault.status).toBe(200);
      const defaultBody = await pubDefault.json();
      expect(defaultBody.periodId).toBe(pubTenant.periodId);
      expect(defaultBody.evidence).toHaveLength(1);
      expect(defaultBody.evidence[0].drive_file_id).toBe("pub-active-file");
      expect(defaultBody.evidence[0].owner_gdrive_email).toBeUndefined();

      const pubExplicit = await req(`/api/m/${pubTenant.slug}/evidence?periodId=${pubTenant.periodId}`);
      expect(pubExplicit.status).toBe(200);

      // Inactive period must return 401 unauthenticated
      const pubInactive = await req(`/api/m/${pubTenant.slug}/evidence?periodId=${inactivePeriodId}`);
      expect(pubInactive.status).toBe(401);

      // Soft-deleted period must return 404 (even if requested by public or admin)
      const pubDeleted = await req(`/api/m/${pubTenant.slug}/evidence?periodId=${deletedPeriodId}`);
      expect(pubDeleted.status).toBe(404);

      // Authenticated admin CAN read inactive period (and receives owner_gdrive_email)
      const adminCookie = await loginTenant(pubTenant.slug, "admin", "AdminPass!1");
      const adminInactive = await req(`/api/m/${pubTenant.slug}/evidence?periodId=${inactivePeriodId}`, {
        cookie: adminCookie,
      });
      expect(adminInactive.status).toBe(200);
      const adminInactiveBody = await adminInactive.json();
      expect(adminInactiveBody.evidence[0].drive_file_id).toBe("pub-inactive-file");

      const adminActive = await req(`/api/m/${pubTenant.slug}/evidence?periodId=${pubTenant.periodId}`, {
        cookie: adminCookie,
      });
      const adminActiveBody = await adminActive.json();
      expect(adminActiveBody.evidence[0].owner_gdrive_email).toBe("secret-owner@yayasan.example");

      const adminDeleted = await req(`/api/m/${pubTenant.slug}/evidence?periodId=${deletedPeriodId}`, {
        cookie: adminCookie,
      });
      expect(adminDeleted.status).toBe(404);
    });

    it("returns 403 for assessor on all bukti write/mutation endpoints", async () => {
      const a = await seedTenant({ slug: "rbac-mts" });
      const evId = await seedEvidenceRow({ tenantId: a.tenantId, periodId: a.periodId });
      const otherPeriodId = await seedExtraPeriod(a.tenantId, { label: "PKKM 2025", yearLabel: "2025" });
      const assessorCookie = await loginTenant(a.slug, "asesor", "AsesorPass!1");

      const rInit = await req(`/api/m/${a.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: assessorCookie,
        json: {
          periodId: a.periodId,
          purpose: "create",
          indicatorCode: "1.1.1",
          slotKey: "s1",
          filename: "test.pdf",
          mimeType: "application/pdf",
          fileSize: 100,
        },
      });
      expect(rInit.status).toBe(403);

      const rChunk = await req(`/api/m/${a.slug}/evidence/upload-chunk?uploadSessionId=fake`, {
        method: "POST",
        cookie: assessorCookie,
        headers: { "Content-Range": "bytes 0-3/4" },
        body: new Uint8Array([1, 2, 3, 4]),
      });
      expect(rChunk.status).toBe(403);

      const rFin = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: assessorCookie,
        json: { uploadSessionId: "fake", driveFileId: "file-1" },
      });
      expect(rFin.status).toBe(403);

      const rRename = await req(`/api/m/${a.slug}/evidence/${evId}`, {
        method: "PATCH",
        cookie: assessorCookie,
        json: { displayName: "Baru" },
      });
      expect(rRename.status).toBe(403);

      const rDelete = await req(`/api/m/${a.slug}/evidence/${evId}`, {
        method: "DELETE",
        cookie: assessorCookie,
      });
      expect(rDelete.status).toBe(403);

      const rCopy = await req(`/api/m/${a.slug}/periods/${a.periodId}/copy-evidence`, {
        method: "POST",
        cookie: assessorCookie,
        json: { sourcePeriodId: otherPeriodId },
      });
      expect(rCopy.status).toBe(403);
    });

    it("enforces strict cross-tenant isolation across list, init-upload, upload-chunk, finalize, rename, delete, and copy", async () => {
      const a = await seedTenant({ slug: "tenant-a" });
      const b = await seedTenant({ slug: "tenant-b" });
      const adminA = await loginTenant(a.slug, "admin", "AdminPass!1");
      const adminB = await loginTenant(b.slug, "admin", "AdminPass!1");

      const evA = await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        driveFileId: "a-file-1",
      });

      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const { data: sessionA } = await initUploadAndRegister(a.slug, adminA, drive, {
        periodId: a.periodId,
        purpose: "create",
        driveFileId: "a-upload-1",
      });

      // B tries to list A's period
      const listRes = await req(`/api/m/${b.slug}/evidence?periodId=${a.periodId}`, {
        cookie: adminB,
      });
      expect(listRes.status).toBe(404);

      // B tries to init-upload replacing A's evidence on B's period
      const initReplace = await req(`/api/m/${b.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: adminB,
        json: {
          periodId: b.periodId,
          purpose: "replace",
          targetEvidenceId: evA,
          indicatorCode: "1.1.1",
          slotKey: "s1",
          filename: "evil.pdf",
          mimeType: "application/pdf",
          fileSize: 100,
        },
      });
      expect(initReplace.status).toBe(404);

      // B tries to init-upload into A's period
      const initIntoA = await req(`/api/m/${b.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: adminB,
        json: {
          periodId: a.periodId,
          purpose: "create",
          indicatorCode: "1.1.1",
          slotKey: "s1",
          filename: "evil.pdf",
          mimeType: "application/pdf",
          fileSize: 100,
        },
      });
      expect(initIntoA.status).toBe(404);

      // B tries to chunk-upload using A's uploadSessionId
      const chunkRes = await req(
        `/api/m/${b.slug}/evidence/upload-chunk?uploadSessionId=${sessionA.uploadSessionId}`,
        {
          method: "POST",
          cookie: adminB,
          headers: { "Content-Range": "bytes 0-3/4" },
          body: new Uint8Array([1, 2, 3, 4]),
        }
      );
      expect(chunkRes.status).toBe(404);

      // B tries to finalize A's uploadSessionId
      const finRes = await req(`/api/m/${b.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminB,
        json: { uploadSessionId: sessionA.uploadSessionId, driveFileId: "a-upload-1" },
      });
      expect(finRes.status).toBe(404);

      // B tries to rename A's evidence
      const renameRes = await req(`/api/m/${b.slug}/evidence/${evA}`, {
        method: "PATCH",
        cookie: adminB,
        json: { displayName: "Hacked" },
      });
      expect(renameRes.status).toBe(404);

      // B tries to delete A's evidence
      const delRes = await req(`/api/m/${b.slug}/evidence/${evA}`, {
        method: "DELETE",
        cookie: adminB,
      });
      expect(delRes.status).toBe(404);

      // B tries to copy from A's period into B's period
      const copyRes = await req(`/api/m/${b.slug}/periods/${b.periodId}/copy-evidence`, {
        method: "POST",
        cookie: adminB,
        json: { sourcePeriodId: a.periodId },
      });
      expect(copyRes.status).toBe(404);

      // Ensure A's evidence row is completely untouched
      const intact = await env.DB.prepare("SELECT display_name FROM evidence_files WHERE id = ?")
        .bind(evA)
        .first();
      expect(intact.display_name).toBe("SK Struktur Organisasi 2026-2030");
      expect(drive.trashedIds).toHaveLength(0);
    });
  });

  describe("init-upload validation & SSRF-safe upload-chunk proxy", () => {
    it("validates file size, MIME, slotKey, mode-scoped indicatorCode, and forwards Origin header", async () => {
      const a = await seedTenant({ pkkmMode: "tahunan" });
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      // Disallowed MIME
      const badMime = await req(`/api/m/${a.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: adminCookie,
        json: {
          periodId: a.periodId,
          purpose: "create",
          indicatorCode: "1.1.1",
          slotKey: "s1",
          filename: "malware.exe",
          mimeType: "application/x-msdownload",
          fileSize: 100,
        },
      });
      expect(badMime.status).toBe(400);

      // Zero size & > 50MB
      const zeroSize = await req(`/api/m/${a.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: adminCookie,
        json: {
          periodId: a.periodId,
          purpose: "create",
          indicatorCode: "1.1.1",
          slotKey: "s1",
          filename: "empty.pdf",
          mimeType: "application/pdf",
          fileSize: 0,
        },
      });
      expect(zeroSize.status).toBe(400);

      const tooBig = await req(`/api/m/${a.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: adminCookie,
        json: {
          periodId: a.periodId,
          purpose: "create",
          indicatorCode: "1.1.1",
          slotKey: "s1",
          filename: "huge.pdf",
          mimeType: "application/pdf",
          fileSize: 50 * 1024 * 1024 + 1,
        },
      });
      expect(tooBig.status).toBe(413);

      // Bagian 5 indicator rejected on tahunan period
      const part5 = await req(`/api/m/${a.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: adminCookie,
        json: {
          periodId: a.periodId,
          purpose: "create",
          indicatorCode: "5.1.1",
          slotKey: "s1",
          filename: "ok.pdf",
          mimeType: "application/pdf",
          fileSize: 100,
        },
      });
      expect(part5.status).toBe(400);

      // Unknown slotKey
      const badSlot = await req(`/api/m/${a.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: adminCookie,
        json: {
          periodId: a.periodId,
          purpose: "create",
          indicatorCode: "1.1.1",
          slotKey: "s99",
          filename: "ok.pdf",
          mimeType: "application/pdf",
          fileSize: 100,
        },
      });
      expect(badSlot.status).toBe(400);

      // Cross-origin mutation must be blocked by centralized CSRF guard
      const evilOriginRes = await req(`/api/m/${a.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: adminCookie,
        headers: { Origin: "https://evil.example" },
        json: {
          periodId: a.periodId,
          purpose: "create",
          indicatorCode: "1.1.1",
          slotKey: "s1",
          filename: "ok.pdf",
          mimeType: "application/pdf",
          fileSize: 100,
        },
      });
      expect(evilOriginRes.status).toBe(403);
      expect((await evilOriginRes.json()).error).toBe("CSRF_ORIGIN_MISMATCH");

      // Valid init forwards verified Origin & auto-formats display_name preserving year range
      const { data, initCall } = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        purpose: "create",
        filename: "1_SK_Struktur_Organisasi_2026-2030.pdf",
        origin: ORIGIN,
      });
      expect(initCall.origin).toBe(ORIGIN);
      expect(data.displayName).toBe("1 SK Struktur Organisasi 2026-2030");
      expect(initCall.body.appProperties).toEqual({
        uploadSessionId: data.uploadSessionId,
        tenantId: a.tenantId,
        periodId: a.periodId,
      });
    });

    it("ignores arbitrary client uploadUrl (SSRF prevention) and enforces 4 MiB chunk cap", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const { data, sessionRow } = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        fileSize: 1024,
      });

      const res = await req(
        `/api/m/${a.slug}/evidence/upload-chunk?uploadSessionId=${data.uploadSessionId}&uploadUrl=${encodeURIComponent("http://169.254.169.254/latest/meta-data/")}`,
        {
          method: "POST",
          cookie: adminCookie,
          headers: {
            "Content-Range": "bytes 0-3/1024",
            "X-Upload-Url": "https://evil.attacker.example/steal",
          },
          body: new Uint8Array([10, 20, 30, 40]),
        }
      );
      expect(res.status).toBe(200);
      expect(drive.externalCalls).toHaveLength(0);
      expect(drive.chunkPutCalls).toHaveLength(1);
      expect(drive.chunkPutCalls[0].url).toBe(sessionRow.drive_upload_url);

      // Chunk exceeding 4 MiB must be rejected with 413
      const oversized = new Uint8Array(4 * 1024 * 1024 + 1);
      const bigRes = await req(
        `/api/m/${a.slug}/evidence/upload-chunk?uploadSessionId=${data.uploadSessionId}`,
        {
          method: "POST",
          cookie: adminCookie,
          headers: { "Content-Range": `bytes 0-${oversized.byteLength - 1}/${oversized.byteLength}` },
          body: oversized,
        }
      );
      expect(bigRes.status).toBe(413);
    });
  });

  describe("Review Focus #1: idempotent finalize & concurrent replace protection", () => {
    it("handles sequential AND concurrent finalize retries idempotently for create", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const { data } = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        purpose: "create",
        driveFileId: "new-create-file-1",
      });

      // Concurrent finalize calls on the SAME create session
      const [r1, r2] = await Promise.all([
        req(`/api/m/${a.slug}/evidence/finalize`, {
          method: "POST",
          cookie: adminCookie,
          json: { uploadSessionId: data.uploadSessionId, driveFileId: "new-create-file-1" },
        }),
        req(`/api/m/${a.slug}/evidence/finalize`, {
          method: "POST",
          cookie: adminCookie,
          json: { uploadSessionId: data.uploadSessionId, driveFileId: "new-create-file-1" },
        }),
      ]);
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      const b1 = await r1.json();
      const b2 = await r2.json();
      expect(b1.ok).toBe(true);
      expect(b2.ok).toBe(true);
      expect(b1.evidence?.id).toBeTruthy();
      expect(b2.evidence?.id).toBe(b1.evidence.id);
      expect(b1.evidence.drive_file_id).toBe("new-create-file-1");
      expect(b2.evidence.drive_file_id).toBe("new-create-file-1");

      // Sequential retry MUST take Step B early shortcut without calling Google Drive
      const fetchCallsBefore = drive.mock.mock.calls.length;
      const r3 = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: data.uploadSessionId, driveFileId: "new-create-file-1" },
      });
      expect(r3.status).toBe(200);
      const b3 = await r3.json();
      expect(b3.idempotent).toBe(true);
      expect(b3.evidence.id).toBe(b1.evidence.id);
      expect(drive.mock.mock.calls.length).toBe(fetchCallsBefore);

      // Exactly 1 evidence row, 1 audit_logs row, and new file NEVER trashed
      const evCount = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM evidence_files WHERE tenant_id = ?")
        .bind(a.tenantId)
        .first();
      expect(Number(evCount.cnt)).toBe(1);

      const auditCount = await env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM audit_logs WHERE tenant_id = ? AND action = 'evidence.create'"
      )
        .bind(a.tenantId)
        .first();
      expect(Number(auditCount.cnt)).toBe(1);
      expect(drive.trashedIds).toHaveLength(0);
    });

    it("handles sequential AND concurrent finalize retries idempotently for replace, trashing old file only once", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const targetId = await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        driveFileId: "old-replace-target",
      });
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const { data } = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        purpose: "replace",
        targetEvidenceId: targetId,
        driveFileId: "new-replace-file-1",
      });

      const [r1, r2] = await Promise.all([
        req(`/api/m/${a.slug}/evidence/finalize`, {
          method: "POST",
          cookie: adminCookie,
          json: { uploadSessionId: data.uploadSessionId, driveFileId: "new-replace-file-1" },
        }),
        req(`/api/m/${a.slug}/evidence/finalize`, {
          method: "POST",
          cookie: adminCookie,
          json: { uploadSessionId: data.uploadSessionId, driveFileId: "new-replace-file-1" },
        }),
      ]);
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      const b1 = await r1.json();
      const b2 = await r2.json();
      expect(b1.evidence.id).toBe(targetId);
      expect(b2.evidence.id).toBe(targetId);
      expect(b1.evidence.drive_file_id).toBe("new-replace-file-1");
      expect(b2.evidence.drive_file_id).toBe("new-replace-file-1");
      expect(b1.evidence.display_name).toBe("SK Struktur Organisasi 2026-2030");

      // Sequential retry returns 200 idempotent without touching Drive
      const fetchCallsBefore = drive.mock.mock.calls.length;
      const r3 = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: data.uploadSessionId, driveFileId: "new-replace-file-1" },
      });
      expect(r3.status).toBe(200);
      const b3 = await r3.json();
      expect(b3.idempotent).toBe(true);
      expect(b3.evidence.id).toBe(targetId);
      expect(drive.mock.mock.calls.length).toBe(fetchCallsBefore);

      // Exactly 1 audit_logs row, old file trashed ONCE, new file untouched
      const auditCount = await env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM audit_logs WHERE tenant_id = ? AND action = 'evidence.replace'"
      )
        .bind(a.tenantId)
        .first();
      expect(Number(auditCount.cnt)).toBe(1);
      expect(drive.trashedIds).toEqual(["old-replace-target"]);
    });

    it("detects concurrent replace conflict using expected_old_drive_file_id, returning 409 TARGET_CHANGED and trashing losing file", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const targetId = await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        driveFileId: "old_id",
      });
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      // Both S1 and S2 capture expected_old_drive_file_id = 'old_id' at init-upload
      const s1 = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        purpose: "replace",
        targetEvidenceId: targetId,
        driveFileId: "new_1",
      });
      const s2 = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        purpose: "replace",
        targetEvidenceId: targetId,
        driveFileId: "new_2",
      });
      expect(s1.sessionRow.expected_old_drive_file_id).toBe("old_id");
      expect(s2.sessionRow.expected_old_drive_file_id).toBe("old_id");

      // Finalize S1 -> succeeds, row now holds new_1, old_id trashed
      const r1 = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: s1.data.uploadSessionId, driveFileId: "new_1" },
      });
      expect(r1.status).toBe(200);

      // Finalize S2 -> old_id !== new_1 -> 409 TARGET_CHANGED, new_2 trashed, new_1 untouched
      const r2 = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: s2.data.uploadSessionId, driveFileId: "new_2" },
      });
      expect(r2.status).toBe(409);
      const errBody = await r2.json();
      expect(errBody.error).toBe("TARGET_CHANGED");

      const row = await env.DB.prepare("SELECT drive_file_id FROM evidence_files WHERE id = ?")
        .bind(targetId)
        .first();
      expect(row.drive_file_id).toBe("new_1");

      const s2Row = await env.DB.prepare("SELECT status FROM upload_sessions WHERE id = ?")
        .bind(s2.data.uploadSessionId)
        .first();
      expect(s2Row.status).toBe("failed");

      expect(drive.trashedIds).toEqual(["old_id", "new_2"]);
      expect(drive.trashedIds).not.toContain("new_1");
    });

    it("returns 409 TARGET_DELETED and trashes verified orphan file when replace target was deleted", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const targetId = await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        driveFileId: "orig-target-id",
      });
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const s1 = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        purpose: "replace",
        targetEvidenceId: targetId,
        driveFileId: "verified-orphan-1",
      });

      // Target deleted before finalize
      await env.DB.prepare("DELETE FROM evidence_files WHERE id = ?").bind(targetId).run();

      const res = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: s1.data.uploadSessionId, driveFileId: "verified-orphan-1" },
      });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe("TARGET_DELETED");
      expect(drive.trashedIds).toEqual(["verified-orphan-1"]);

      const sessionAfter = await env.DB.prepare("SELECT status FROM upload_sessions WHERE id = ?")
        .bind(s1.data.uploadSessionId)
        .first();
      expect(sessionAfter.status).toBe("failed");
    });

    it("returns 403 GDRIVE_RESTRICTED_DOMAIN before touching D1 when Drive denies anyone-reader permission", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness({ permissionStatus: 403 });
      globalThis.fetch = drive.mock;

      const { data } = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        driveFileId: "restricted-file-1",
      });

      const res = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: data.uploadSessionId, driveFileId: "restricted-file-1" },
      });
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("GDRIVE_RESTRICTED_DOMAIN");

      const cnt = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM evidence_files WHERE tenant_id = ?")
        .bind(a.tenantId)
        .first();
      expect(Number(cnt.cnt)).toBe(0);
    });
  });

  describe("finalize security invariant: never trash unverified client driveFileId", () => {
    it("rejects foreign driveFileId with mismatched uploadSessionId on deleted replace target without calling trashDriveFile", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const targetId = await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        driveFileId: "target-to-delete",
      });
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const s1 = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        purpose: "replace",
        targetEvidenceId: targetId,
      });

      // Target deleted AND client tries to supply an attacker-selected foreign Drive file ID
      await env.DB.prepare("DELETE FROM evidence_files WHERE id = ?").bind(targetId).run();
      drive.registerFile("foreign-secret-file", {
        name: "secret.pdf",
        mimeType: "application/pdf",
        size: "2048",
        parents: [s1.sessionRow.drive_folder_id],
        trashed: false,
        appProperties: {
          uploadSessionId: "some-other-session",
          tenantId: a.tenantId,
          periodId: a.periodId,
        },
      });

      const res = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: s1.data.uploadSessionId, driveFileId: "foreign-secret-file" },
      });
      expect([400, 403]).toContain(res.status);
      expect(drive.trashedIds).toHaveLength(0);
      expect(drive.permissionCalls).toHaveLength(0);
    });

    it("rejects wrong parent folder, trashed file, or mismatched mimeType without calling trashDriveFile", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const s = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        mimeType: "application/pdf",
      });

      drive.registerFile("bad-parent", {
        name: "ok.pdf",
        mimeType: "application/pdf",
        size: "2048",
        parents: ["wrong-folder"],
        trashed: false,
        appProperties: s.initCall.body.appProperties,
      });
      const rParent = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: s.data.uploadSessionId, driveFileId: "bad-parent" },
      });
      expect([400, 403]).toContain(rParent.status);

      drive.registerFile("already-trashed", {
        name: "ok.pdf",
        mimeType: "application/pdf",
        size: "2048",
        parents: [s.sessionRow.drive_folder_id],
        trashed: true,
        appProperties: s.initCall.body.appProperties,
      });
      const rTrashed = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: s.data.uploadSessionId, driveFileId: "already-trashed" },
      });
      expect([400, 403]).toContain(rTrashed.status);

      drive.registerFile("wrong-mime", {
        name: "ok.pdf",
        mimeType: "image/png",
        size: "2048",
        parents: [s.sessionRow.drive_folder_id],
        trashed: false,
        appProperties: s.initCall.body.appProperties,
      });
      const rMime = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: s.data.uploadSessionId, driveFileId: "wrong-mime" },
      });
      expect([400, 403]).toContain(rMime.status);

      expect(drive.trashedIds).toHaveLength(0);
    });
  });

  describe("Review Focus #3: archive lock & subscription expiry across all bukti mutations", () => {
    it("returns 423 PERIOD_LOCKED on upload-chunk, finalize (leaving session pending), rename, delete, and copy-evidence", async () => {
      const a = await seedTenant();
      const sourcePeriodId = await seedExtraPeriod(a.tenantId, { label: "PKKM 2025", yearLabel: "2025" });
      const evId = await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        driveFileId: "locked-existing-file",
      });
      await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: sourcePeriodId,
        driveFileId: "source-file-1",
      });

      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const { data } = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        driveFileId: "pending-before-lock",
      });

      // Lock period after init-upload
      await env.DB.prepare("UPDATE assessment_periods SET is_locked = 1 WHERE id = ?")
        .bind(a.periodId)
        .run();

      const rChunk = await req(
        `/api/m/${a.slug}/evidence/upload-chunk?uploadSessionId=${data.uploadSessionId}`,
        {
          method: "POST",
          cookie: adminCookie,
          headers: { "Content-Range": "bytes 0-3/1024" },
          body: new Uint8Array([1, 2, 3, 4]),
        }
      );
      expect(rChunk.status).toBe(423);
      expect((await rChunk.json()).error).toBe("PERIOD_LOCKED");

      const rFin = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: data.uploadSessionId, driveFileId: "pending-before-lock" },
      });
      expect(rFin.status).toBe(423);
      expect((await rFin.json()).error).toBe("PERIOD_LOCKED");

      const sessionAfter = await env.DB.prepare("SELECT status FROM upload_sessions WHERE id = ?")
        .bind(data.uploadSessionId)
        .first();
      expect(sessionAfter.status).toBe("pending");
      expect(drive.trashedIds).toHaveLength(0);

      const rRename = await req(`/api/m/${a.slug}/evidence/${evId}`, {
        method: "PATCH",
        cookie: adminCookie,
        json: { displayName: "Should Fail" },
      });
      expect(rRename.status).toBe(423);

      const rDelete = await req(`/api/m/${a.slug}/evidence/${evId}`, {
        method: "DELETE",
        cookie: adminCookie,
      });
      expect(rDelete.status).toBe(423);

      const rCopy = await req(`/api/m/${a.slug}/periods/${a.periodId}/copy-evidence`, {
        method: "POST",
        cookie: adminCookie,
        json: { sourcePeriodId },
      });
      expect(rCopy.status).toBe(423);
    });

    it("returns 402 SUBSCRIPTION_EXPIRED across all bukti mutations", async () => {
      const a = await seedTenant({ subscriptionUntil: "2020-01-01T00:00:00.000Z" });
      const evId = await seedEvidenceRow({ tenantId: a.tenantId, periodId: a.periodId });
      const srcId = await seedExtraPeriod(a.tenantId, { label: "PKKM 2025", yearLabel: "2025" });
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");

      const rInit = await req(`/api/m/${a.slug}/evidence/init-upload`, {
        method: "POST",
        cookie: adminCookie,
        json: {
          periodId: a.periodId,
          purpose: "create",
          indicatorCode: "1.1.1",
          slotKey: "s1",
          filename: "test.pdf",
          mimeType: "application/pdf",
          fileSize: 100,
        },
      });
      expect(rInit.status).toBe(402);

      const rRename = await req(`/api/m/${a.slug}/evidence/${evId}`, {
        method: "PATCH",
        cookie: adminCookie,
        json: { displayName: "Expired" },
      });
      expect(rRename.status).toBe(402);

      const rDel = await req(`/api/m/${a.slug}/evidence/${evId}`, {
        method: "DELETE",
        cookie: adminCookie,
      });
      expect(rDel.status).toBe(402);

      const rCopy = await req(`/api/m/${a.slug}/periods/${a.periodId}/copy-evidence`, {
        method: "POST",
        cookie: adminCookie,
        json: { sourcePeriodId: srcId },
      });
      expect(rCopy.status).toBe(402);
    });
  });

  describe("expired session (410) & scheduled() cleanup retry semantics", () => {
    it("returns 410 SESSION_EXPIRED on finalize without trashing anything", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const { data } = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        driveFileId: "expired-file-1",
      });

      await env.DB.prepare("UPDATE upload_sessions SET expires_at = ? WHERE id = ?")
        .bind("2020-01-01T00:00:00.000Z", data.uploadSessionId)
        .run();

      const res = await req(`/api/m/${a.slug}/evidence/finalize`, {
        method: "POST",
        cookie: adminCookie,
        json: { uploadSessionId: data.uploadSessionId, driveFileId: "expired-file-1" },
      });
      expect(res.status).toBe(410);
      expect((await res.json()).error).toBe("SESSION_EXPIRED");
      expect(drive.trashedIds).toHaveLength(0);
    });

    it("keeps session pending when Drive trash returns 500, retries on next tick, trashes orphan, and purges stale rows", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness({
        trashStatusById: { "orphan-file-1": 500 },
      });
      globalThis.fetch = drive.mock;

      const { data } = await initUploadAndRegister(a.slug, adminCookie, drive, {
        periodId: a.periodId,
        driveFileId: "orphan-file-1",
      });

      const oldIso = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      const nowMs = Date.now();
      const expiredRecentIso = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString();
      const staleMs = nowMs - 20 * 60 * 1000;

      // Mark session expired 2 hours ago (within 7-day retention) & seed stale + active rows for purge verification
      await env.DB.batch([
        env.DB.prepare("UPDATE upload_sessions SET expires_at = ? WHERE id = ?").bind(
          expiredRecentIso,
          data.uploadSessionId
        ),
        env.DB.prepare(
          `INSERT INTO upload_sessions (
            id, tenant_id, period_id, user_id, purpose, indicator_code, slot_key,
            display_name, original_filename, mime_type, expected_size_bytes,
            drive_folder_id, drive_upload_url, status, expires_at, created_at
          ) VALUES ('old-completed', ?, ?, ?, 'create', '1.1.1', 's1', 'Old', 'old.pdf',
            'application/pdf', 100, 'f1', 'https://www.googleapis.com/upload/old', 'completed', ?, ?)`
        ).bind(a.tenantId, a.periodId, a.adminId, oldIso, oldIso),
        env.DB.prepare(
          `INSERT INTO oauth_states (nonce, tenant_id, slug, user_id, expires_at, created_at)
           VALUES ('expired-nonce', ?, ?, ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`
        ).bind(a.tenantId, a.slug, a.adminId),
        env.DB.prepare(
          `INSERT INTO oauth_states (nonce, tenant_id, slug, user_id, expires_at, created_at)
           VALUES ('fresh-nonce', ?, ?, ?, ?, ?)`
        ).bind(
          a.tenantId,
          a.slug,
          a.adminId,
          new Date(nowMs + 600_000).toISOString(),
          new Date(nowMs).toISOString()
        ),
        env.DB.prepare(
          `INSERT INTO login_rate_limits (rate_key, attempts, window_started_at, locked_until)
           VALUES ('stale-rl', 5, ?, ?)`
        ).bind(staleMs, staleMs),
        env.DB.prepare(
          `INSERT INTO login_rate_limits (rate_key, attempts, window_started_at, locked_until)
           VALUES ('active-rl', 5, ?, ?)`
        ).bind(nowMs, nowMs + 60_000),
      ]);

      // First cron tick: Drive trash returns 500 -> session MUST stay pending
      const driveFail = createDriveHarness({
        searchResultBySessionId: { [data.uploadSessionId]: { id: "orphan-file-1", trashed: false } },
        trashStatusById: { "orphan-file-1": 500 },
      });
      globalThis.fetch = driveFail.mock;
      await runScheduled();

      const afterFail = await env.DB.prepare("SELECT status FROM upload_sessions WHERE id = ?")
        .bind(data.uploadSessionId)
        .first();
      expect(afterFail.status).toBe("pending");
      expect(driveFail.trashedIds).toEqual(["orphan-file-1"]);

      // Verify purge already removed expired oauth_states, stale rate limits, and 8-day-old completed session
      expect(
        await env.DB.prepare("SELECT id FROM upload_sessions WHERE id = 'old-completed'").first()
      ).toBeNull();
      expect(
        await env.DB.prepare("SELECT nonce FROM oauth_states WHERE nonce = 'expired-nonce'").first()
      ).toBeNull();
      expect(
        await env.DB.prepare("SELECT nonce FROM oauth_states WHERE nonce = 'fresh-nonce'").first()
      ).toBeTruthy();
      expect(
        await env.DB.prepare("SELECT rate_key FROM login_rate_limits WHERE rate_key = 'stale-rl'").first()
      ).toBeNull();
      expect(
        await env.DB.prepare("SELECT rate_key FROM login_rate_limits WHERE rate_key = 'active-rl'").first()
      ).toBeTruthy();

      // Second cron tick: Drive trash succeeds -> orphan trashed, session flips to 'expired'
      const driveOk = createDriveHarness({
        searchResultBySessionId: { [data.uploadSessionId]: { id: "orphan-file-1", trashed: false } },
        trashStatusById: { "orphan-file-1": 200 },
      });
      globalThis.fetch = driveOk.mock;
      await runScheduled();

      const afterOk = await env.DB.prepare("SELECT status FROM upload_sessions WHERE id = ?")
        .bind(data.uploadSessionId)
        .first();
      expect(afterOk.status).toBe("expired");
      expect(driveOk.trashedIds).toEqual(["orphan-file-1"]);
    });

    it("returns 410 SESSION_EXPIRED without writing evidence or trashing when session expires mid-finalize during Drive calls", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");

      let fakeNow = Date.now();
      const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
      try {
        const drive = createDriveHarness({
          onPermission: async () => {
            // Advance clock past session.expires_at while external Drive call is in flight
            fakeNow += 10_000;
            return jsonRes({ id: "anyoneWithLink" }, 200);
          },
        });
        globalThis.fetch = drive.mock;

        const { data } = await initUploadAndRegister(a.slug, adminCookie, drive, {
          periodId: a.periodId,
          purpose: "create",
          driveFileId: "mid-expire-file-1",
        });

        await env.DB.prepare("UPDATE upload_sessions SET expires_at = ? WHERE id = ?")
          .bind(new Date(fakeNow + 5_000).toISOString(), data.uploadSessionId)
          .run();

        const res = await req(`/api/m/${a.slug}/evidence/finalize`, {
          method: "POST",
          cookie: adminCookie,
          json: { uploadSessionId: data.uploadSessionId, driveFileId: "mid-expire-file-1" },
        });
        expect(res.status).toBe(410);
        expect((await res.json()).error).toBe("SESSION_EXPIRED");

        const evCount = await env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM evidence_files WHERE tenant_id = ?"
        )
          .bind(a.tenantId)
          .first();
        expect(Number(evCount.cnt)).toBe(0);

        const auditCount = await env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM audit_logs WHERE tenant_id = ? AND action = 'evidence.create'"
        )
          .bind(a.tenantId)
          .first();
        expect(Number(auditCount.cnt)).toBe(0);
        expect(drive.trashedIds).toHaveLength(0);
      } finally {
        nowSpy.mockRestore();
      }
    });

    it("marks expired session as 'expired' on permanent Drive 403 while still retrying on 500", async () => {
      const a = await seedTenant();
      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const driveInit = createDriveHarness();
      globalThis.fetch = driveInit.mock;

      const s403 = await initUploadAndRegister(a.slug, adminCookie, driveInit, {
        periodId: a.periodId,
        driveFileId: "orphan-403",
      });
      const s500 = await initUploadAndRegister(a.slug, adminCookie, driveInit, {
        periodId: a.periodId,
        driveFileId: "orphan-500",
      });

      const expiredRecentIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      await env.DB.batch([
        env.DB.prepare("UPDATE upload_sessions SET expires_at = ? WHERE id = ?").bind(
          expiredRecentIso,
          s403.data.uploadSessionId
        ),
        env.DB.prepare("UPDATE upload_sessions SET expires_at = ? WHERE id = ?").bind(
          expiredRecentIso,
          s500.data.uploadSessionId
        ),
      ]);

      const driveCron = createDriveHarness({
        searchResultBySessionId: {
          [s403.data.uploadSessionId]: { id: "orphan-403", trashed: false },
          [s500.data.uploadSessionId]: { id: "orphan-500", trashed: false },
        },
        trashStatusById: {
          "orphan-403": 403,
          "orphan-500": 500,
        },
      });
      globalThis.fetch = driveCron.mock;
      await runScheduled();

      const row403 = await env.DB.prepare("SELECT status FROM upload_sessions WHERE id = ?")
        .bind(s403.data.uploadSessionId)
        .first();
      const row500 = await env.DB.prepare("SELECT status FROM upload_sessions WHERE id = ?")
        .bind(s500.data.uploadSessionId)
        .first();

      expect(row403.status).toBe("expired");
      expect(row500.status).toBe("pending");
    });
  });

  describe("copy-from-period, ref-count Trash protection, and rename", () => {
    it("copies non-duplicate evidence with copied_from_evidence_id, protects shared Drive files on delete, and trashes once ref-count reaches 0", async () => {
      const a = await seedTenant();
      const period2Id = await seedExtraPeriod(a.tenantId, {
        label: "PKKM 2027",
        yearLabel: "2027",
      });

      const p1Ev1 = await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        indicatorCode: "1.1.1",
        slotKey: "s1",
        driveFileId: "shared-drive-id-1",
      });
      await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        indicatorCode: "2.1.1",
        slotKey: "s1",
        driveFileId: "part2-drive-id",
      });
      // Pre-existing duplicate in Period 2
      await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: period2Id,
        indicatorCode: "2.1.1",
        slotKey: "s1",
        driveFileId: "part2-drive-id",
      });

      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      // Copy from Period 1 -> Period 2 (only part 1 & 2, skips duplicate)
      const copyRes = await req(`/api/m/${a.slug}/periods/${period2Id}/copy-evidence`, {
        method: "POST",
        cookie: adminCookie,
        json: { sourcePeriodId: a.periodId, parts: ["1", "2"] },
      });
      expect(copyRes.status).toBe(200);
      const copyBody = await copyRes.json();
      expect(copyBody.copiedCount).toBe(1);
      expect(copyBody.skippedCount).toBe(1);

      const p2Rows = await env.DB.prepare(
        "SELECT id, indicator_code, drive_file_id, copied_from_evidence_id FROM evidence_files WHERE period_id = ? AND drive_file_id = 'shared-drive-id-1'"
      )
        .bind(period2Id)
        .all();
      expect(p2Rows.results).toHaveLength(1);
      const p2EvId = p2Rows.results[0].id;
      expect(p2Rows.results[0].copied_from_evidence_id).toBe(p1Ev1);

      // Copy audit log recorded
      const copyAudit = await env.DB.prepare(
        "SELECT action FROM audit_logs WHERE tenant_id = ? AND action = 'evidence.copy_period'"
      )
        .bind(a.tenantId)
        .first();
      expect(copyAudit).toBeTruthy();

      // Delete Period 2's copy -> Period 1 still references shared-drive-id-1 -> MUST NOT trash!
      const delP2 = await req(`/api/m/${a.slug}/evidence/${p2EvId}`, {
        method: "DELETE",
        cookie: adminCookie,
      });
      expect(delP2.status).toBe(200);
      const delP2Body = await delP2.json();
      expect(delP2Body.remainingRefs).toBe(1);
      expect(delP2Body.driveTrashed).toBe(false);
      expect(drive.trashedIds).toHaveLength(0);

      // Delete Period 1's original -> ref-count reaches 0 -> MUST trash!
      const delP1 = await req(`/api/m/${a.slug}/evidence/${p1Ev1}`, {
        method: "DELETE",
        cookie: adminCookie,
      });
      expect(delP1.status).toBe(200);
      const delP1Body = await delP1.json();
      expect(delP1Body.remainingRefs).toBe(0);
      expect(delP1Body.driveTrashed).toBe(true);
      expect(drive.trashedIds).toEqual(["shared-drive-id-1"]);
    });

    it("renames evidence in D1 + Drive when owned by current Google account, and logs evidence.rename", async () => {
      const a = await seedTenant({ gdriveEmail: "owner@yayasan.example" });
      const evOwned = await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        driveFileId: "owned-file-1",
        ownerGdriveEmail: "owner@yayasan.example",
      });
      const evOldAccount = await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        driveFileId: "other-owner-file",
        ownerGdriveEmail: "previous@yayasan.example",
      });

      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");
      const drive = createDriveHarness();
      globalThis.fetch = drive.mock;

      const r1 = await req(`/api/m/${a.slug}/evidence/${evOwned}`, {
        method: "PATCH",
        cookie: adminCookie,
        json: { displayName: "SK Struktur Revisi 2026" },
      });
      expect(r1.status).toBe(200);
      const b1 = await r1.json();
      expect(b1.evidence.display_name).toBe("SK Struktur Revisi 2026");
      expect(b1.driveRenamed).toBe(true);
      expect(drive.renamedCalls).toEqual([
        { fileId: "owned-file-1", name: "SK Struktur Revisi 2026" },
      ]);

      const r2 = await req(`/api/m/${a.slug}/evidence/${evOldAccount}`, {
        method: "PATCH",
        cookie: adminCookie,
        json: { displayName: "Rename D1 Saja" },
      });
      expect(r2.status).toBe(200);
      const b2 = await r2.json();
      expect(b2.evidence.display_name).toBe("Rename D1 Saja");
      expect(b2.driveRenamed).toBe(false);
      expect(drive.renamedCalls).toHaveLength(1);

      const audits = await env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM audit_logs WHERE tenant_id = ? AND action = 'evidence.rename'"
      )
        .bind(a.tenantId)
        .first();
      expect(Number(audits.cnt)).toBe(2);
    });

    it("deduplicates concurrent copy-evidence requests without creating duplicate rows", async () => {
      const a = await seedTenant();
      const period2Id = await seedExtraPeriod(a.tenantId, {
        label: "PKKM 2027 Concurrent",
        yearLabel: "2027",
      });

      await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        indicatorCode: "1.1.1",
        slotKey: "s1",
        driveFileId: "concurrent-copy-drive-1",
      });
      await seedEvidenceRow({
        tenantId: a.tenantId,
        periodId: a.periodId,
        indicatorCode: "1.1.2",
        slotKey: "s1",
        driveFileId: "concurrent-copy-drive-2",
      });

      const adminCookie = await loginTenant(a.slug, "admin", "AdminPass!1");

      const [r1, r2] = await Promise.all([
        req(`/api/m/${a.slug}/periods/${period2Id}/copy-evidence`, {
          method: "POST",
          cookie: adminCookie,
          json: { sourcePeriodId: a.periodId },
        }),
        req(`/api/m/${a.slug}/periods/${period2Id}/copy-evidence`, {
          method: "POST",
          cookie: adminCookie,
          json: { sourcePeriodId: a.periodId },
        }),
      ]);

      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      const b1 = await r1.json();
      const b2 = await r2.json();
      expect(b1.copiedCount + b2.copiedCount).toBe(2);

      const copiedRows = await env.DB.prepare(
        "SELECT indicator_code, slot_key, drive_file_id FROM evidence_files WHERE tenant_id = ? AND period_id = ?"
      )
        .bind(a.tenantId, period2Id)
        .all();
      expect(copiedRows.results).toHaveLength(2);
    });
  });
});
