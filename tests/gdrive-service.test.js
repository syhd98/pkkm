import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "../src/lib/crypto.js";
import {
  buildGoogleAuthUrl,
  ensureIndicatorFolder,
  ensurePeriodFolder,
  ensureTenantRootFolder,
  exchangeAuthCode,
  findFileByUploadSessionId,
  getDriveFileMetadata,
  getTenantAccessToken,
  initResumableUpload,
  proxyUploadChunk,
  renameDriveFile,
  setAnyoneReaderPermission,
  trashDriveFile,
  uploadProbeFile,
} from "../src/services/gdrive.js";

function jsonRes(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function getHeader(headers, name) {
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}

describe("Google Drive service", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe("buildGoogleAuthUrl", () => {
    it("strictly limits OAuth scope to drive.file openid email with offline consent", () => {
      const urlStr = buildGoogleAuthUrl({
        clientId: "client-123.apps.googleusercontent.com",
        redirectUri: "https://pkkm-test.example/api/oauth/google/callback",
        state: "nonce-abc-123",
      });
      const url = new URL(urlStr);
      expect(url.origin).toBe("https://accounts.google.com");
      expect(url.pathname).toBe("/o/oauth2/v2/auth");
      expect(url.searchParams.get("client_id")).toBe("client-123.apps.googleusercontent.com");
      expect(url.searchParams.get("redirect_uri")).toBe(
        "https://pkkm-test.example/api/oauth/google/callback"
      );
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("scope")).toBe(
        "https://www.googleapis.com/auth/drive.file openid email"
      );
      expect(url.searchParams.get("access_type")).toBe("offline");
      expect(url.searchParams.get("prompt")).toBe("consent");
      expect(url.searchParams.get("state")).toBe("nonce-abc-123");
    });
  });

  describe("exchangeAuthCode", () => {
    it("exchanges auth code for tokens and fetches connected email", async () => {
      const calls = [];
      globalThis.fetch = vi.fn(async (url, init) => {
        calls.push({ url: String(url), init });
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return jsonRes({
            access_token: "ya29.access",
            refresh_token: "1//refresh-token",
            token_type: "Bearer",
          });
        }
        if (String(url) === "https://openidconnect.googleapis.com/v1/userinfo") {
          return jsonRes({ email: "operator.yayasan@example.com" });
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      const result = await exchangeAuthCode({
        code: "auth-code-xyz",
        clientId: "cid",
        clientSecret: "csec",
        redirectUri: "https://pkkm-test.example/api/oauth/google/callback",
      });

      expect(result).toEqual({
        accessToken: "ya29.access",
        refreshToken: "1//refresh-token",
        email: "operator.yayasan@example.com",
      });
      expect(calls).toHaveLength(2);
      expect(calls[0].init.method).toBe("POST");
      const tokenBody = new URLSearchParams(String(calls[0].init.body));
      expect(tokenBody.get("grant_type")).toBe("authorization_code");
      expect(tokenBody.get("code")).toBe("auth-code-xyz");
      expect(tokenBody.get("client_id")).toBe("cid");
      expect(tokenBody.get("client_secret")).toBe("csec");
      expect(getHeader(calls[1].init.headers, "Authorization")).toBe("Bearer ya29.access");
    });

    it("throws GDRIVE_AUTH_ERROR when Google token exchange fails", async () => {
      globalThis.fetch = vi.fn(async () =>
        jsonRes({ error: "invalid_grant", error_description: "Code expired" }, 400)
      );

      await expect(
        exchangeAuthCode({
          code: "bad",
          clientId: "cid",
          clientSecret: "csec",
          redirectUri: "https://pkkm-test.example/api/oauth/google/callback",
        })
      ).rejects.toMatchObject({ code: "GDRIVE_AUTH_ERROR" });
    });
  });

  describe("getTenantAccessToken", () => {
    const testEnv = {
      ...env,
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
    };

    async function insertTenant(id, slug, refreshEnc, gdriveStatus = "connected") {
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO tenants (
          id, slug, name, gdrive_status, gdrive_email, gdrive_refresh_token_enc,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'drive@example.com', ?, ?, ?)`
      )
        .bind(id, slug, "MTs Uji", gdriveStatus, refreshEnc, now, now)
        .run();
      return env.DB.prepare("SELECT * FROM tenants WHERE id = ?").bind(id).first();
    }

    it("decrypts refresh token and exchanges for a fresh access token", async () => {
      const enc = await encryptSecret("1//my-refresh-secret", env.TOKEN_ENCRYPTION_KEY);
      const tenant = await insertTenant("gd-t-ok", "gd-ok", enc);

      globalThis.fetch = vi.fn(async (url, init) => {
        expect(String(url)).toBe("https://oauth2.googleapis.com/token");
        const params = new URLSearchParams(String(init.body));
        expect(params.get("grant_type")).toBe("refresh_token");
        expect(params.get("refresh_token")).toBe("1//my-refresh-secret");
        expect(params.get("client_id")).toBe("test-client-id");
        expect(params.get("client_secret")).toBe("test-client-secret");
        return jsonRes({ access_token: "ya29.fresh-token" });
      });

      const token = await getTenantAccessToken(env.DB, testEnv, tenant);
      expect(token).toBe("ya29.fresh-token");
    });

    it("sets tenants.gdrive_status = 'error' and throws GDRIVE_INVALID_GRANT on invalid_grant", async () => {
      const enc = await encryptSecret("1//revoked-token", env.TOKEN_ENCRYPTION_KEY);
      const tenant = await insertTenant("gd-t-revoked", "gd-revoked", enc);

      globalThis.fetch = vi.fn(async () =>
        jsonRes(
          { error: "invalid_grant", error_description: "Token has been expired or revoked." },
          400
        )
      );

      await expect(getTenantAccessToken(env.DB, testEnv, tenant)).rejects.toMatchObject({
        code: "GDRIVE_INVALID_GRANT",
      });

      const updated = await env.DB.prepare("SELECT gdrive_status FROM tenants WHERE id = ?")
        .bind("gd-t-revoked")
        .first();
      expect(updated.gdrive_status).toBe("error");
    });

    it("keeps gdrive_status unchanged on transient 500 token errors", async () => {
      const enc = await encryptSecret("1//temp-fail", env.TOKEN_ENCRYPTION_KEY);
      const tenant = await insertTenant("gd-t-500", "gd-500", enc);

      globalThis.fetch = vi.fn(async () => jsonRes({ error: "temporarily_unavailable" }, 500));

      await expect(getTenantAccessToken(env.DB, testEnv, tenant)).rejects.toMatchObject({
        code: "GDRIVE_AUTH_ERROR",
      });

      const updated = await env.DB.prepare("SELECT gdrive_status FROM tenants WHERE id = ?")
        .bind("gd-t-500")
        .first();
      expect(updated.gdrive_status).toBe("connected");
    });

    it("throws GDRIVE_NOT_CONNECTED when refresh token is empty", async () => {
      const tenant = await insertTenant("gd-t-empty", "gd-empty", "", "disconnected");
      await expect(getTenantAccessToken(env.DB, testEnv, tenant)).rejects.toMatchObject({
        code: "GDRIVE_NOT_CONNECTED",
      });
    });
  });

  describe("appProperties folder isolation (Review Focus #5)", () => {
    it("isolates two same-name madrasahs containing apostrophes without ever querying name='...'", async () => {
      const foldersByKey = new Map();
      const queries = [];
      let nextId = 1;

      globalThis.fetch = vi.fn(async (url, init = {}) => {
        const parsed = new URL(String(url));
        const method = init.method ?? "GET";

        if (method === "GET" && parsed.pathname === "/drive/v3/files") {
          const q = parsed.searchParams.get("q") ?? "";
          queries.push(q);
          expect(q).not.toMatch(/\bname\s*=/i);
          expect(q).not.toContain("Al-Ma'arif");
          expect(q).toContain("mimeType='application/vnd.google-apps.folder'");
          expect(q).toContain("trashed=false");

          const roleMatch = q.match(/key='pkkmRole' and value='([^']+)'/);
          const tenantMatch = q.match(/key='tenantId' and value='([^']+)'/);
          const periodMatch = q.match(/key='periodId' and value='([^']+)'/);
          const indMatch = q.match(/key='indicatorCode' and value='([^']+)'/);
          const lookupKey = [
            roleMatch?.[1] ?? "",
            tenantMatch?.[1] ?? "",
            periodMatch?.[1] ?? "",
            indMatch?.[1] ?? "",
          ].join("|");

          const existing = foldersByKey.get(lookupKey);
          return jsonRes({ files: existing ? [existing] : [] });
        }

        if (method === "POST" && parsed.pathname === "/drive/v3/files") {
          const body = JSON.parse(String(init.body));
          const ap = body.appProperties;
          const id = `folder-${nextId++}`;
          const record = { id, name: body.name, parents: body.parents ?? [], appProperties: ap };
          const lookupKey = [
            ap.pkkmRole ?? "",
            ap.tenantId ?? "",
            ap.periodId ?? "",
            ap.indicatorCode ?? "",
          ].join("|");
          foldersByKey.set(lookupKey, record);
          return jsonRes(record, 200);
        }

        throw new Error(`Unexpected call: ${method} ${url}`);
      });

      const t1 = { id: "t1", name: "MTs Al-Ma'arif" };
      const t2 = { id: "t2", name: "MTs Al-Ma'arif" };
      const p1 = { id: "p1", label: "PKKM 2026" };
      const p2 = { id: "p2", label: "PKKM 2026" };

      const root1 = await ensureTenantRootFolder("tok", t1);
      const root2 = await ensureTenantRootFolder("tok", t2);
      expect(root1).not.toBe(root2);
      expect(await ensureTenantRootFolder("tok", t1)).toBe(root1);

      const per1 = await ensurePeriodFolder("tok", t1, p1, root1);
      const per2 = await ensurePeriodFolder("tok", t2, p2, root2);
      expect(per1).not.toBe(per2);
      expect(await ensurePeriodFolder("tok", t1, p1, root1)).toBe(per1);

      const ind1 = await ensureIndicatorFolder("tok", t1, p1, "1.1.1", "Struktur Organisasi", per1);
      const ind2 = await ensureIndicatorFolder("tok", t2, p2, "1.1.1", "Struktur Organisasi", per2);
      expect(ind1).not.toBe(ind2);
      expect(
        await ensureIndicatorFolder("tok", t1, p1, "1.1.1", "Struktur Organisasi", per1)
      ).toBe(ind1);

      expect(queries.some((q) => q.includes("key='pkkmRole' and value='tenant_root'"))).toBe(true);
      expect(queries.some((q) => q.includes("key='tenantId' and value='t1'"))).toBe(true);
      expect(queries.some((q) => q.includes("key='tenantId' and value='t2'"))).toBe(true);
      expect(queries.some((q) => q.includes(`'${root1}' in parents`))).toBe(true);
      expect(queries.some((q) => q.includes(`'${per1}' in parents`))).toBe(true);
      expect(queries.some((q) => q.includes("key='indicatorCode' and value='1.1.1'"))).toBe(true);
    });

    it("strips duplicated indicator code prefix from indicatorTag when creating indicator folder", async () => {
      const createdNames = [];
      let nextId = 1;

      globalThis.fetch = vi.fn(async (url, init = {}) => {
        const parsed = new URL(String(url));
        const method = init.method ?? "GET";
        if (method === "GET" && parsed.pathname === "/drive/v3/files") {
          return jsonRes({ files: [] });
        }
        if (method === "POST" && parsed.pathname === "/drive/v3/files") {
          const body = JSON.parse(String(init.body));
          createdNames.push(body.name);
          return jsonRes({ id: `ind-folder-${nextId++}`, name: body.name }, 200);
        }
        throw new Error(`Unexpected call: ${method} ${url}`);
      });

      await ensureIndicatorFolder(
        "tok",
        { id: "t1" },
        { id: "p1" },
        "1.1.1",
        "1.1.1 Struktur Organisasi",
        "per1"
      );
      await ensureIndicatorFolder(
        "tok",
        { id: "t1" },
        { id: "p1" },
        "1.1.2",
        "1.1.2 \u2013 Dokumen RKJM",
        "per1"
      );
      await ensureIndicatorFolder("tok", { id: "t1" }, { id: "p1" }, "1.1.3", "1.1.3", "per1");

      expect(createdNames).toEqual([
        "1.1.1 - Struktur Organisasi",
        "1.1.2 - Dokumen RKJM",
        "1.1.3",
      ]);
    });

    it("rejects unsafe appProperties values before calling fetch", async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy;

      await expect(
        ensureTenantRootFolder("tok", { id: "t1' or name='x", name: "Evil" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        ensureIndicatorFolder("tok", { id: "t1" }, { id: "p1" }, "1.1.1' or '1'='1", "Tag", "per1")
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe("resumable upload", () => {
    it("initResumableUpload forwards Origin header and sends appProperties metadata", async () => {
      let captured;
      const sessionUploadUrl =
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc123";

      globalThis.fetch = vi.fn(async (url, init) => {
        captured = { url: String(url), init };
        return new Response(null, {
          status: 200,
          headers: { Location: sessionUploadUrl },
        });
      });

      const result = await initResumableUpload({
        accessToken: "tok-1",
        folderId: "folder-ind-1",
        filename: "SK_2026.pdf",
        mimeType: "application/pdf",
        fileSize: 2048,
        origin: "https://pkkm-test.example",
        appProperties: {
          uploadSessionId: "sess-uuid-1",
          tenantId: "tenant-uuid-1",
          periodId: "period-uuid-1",
        },
      });

      expect(result).toBe(sessionUploadUrl);
      expect(captured.url).toBe(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,parents,appProperties"
      );
      expect(getHeader(captured.init.headers, "Origin")).toBe("https://pkkm-test.example");
      expect(getHeader(captured.init.headers, "X-Upload-Content-Type")).toBe("application/pdf");
      expect(getHeader(captured.init.headers, "X-Upload-Content-Length")).toBe("2048");
      expect(getHeader(captured.init.headers, "Authorization")).toBe("Bearer tok-1");
      expect(JSON.parse(String(captured.init.body))).toEqual({
        name: "SK_2026.pdf",
        parents: ["folder-ind-1"],
        appProperties: {
          uploadSessionId: "sess-uuid-1",
          tenantId: "tenant-uuid-1",
          periodId: "period-uuid-1",
        },
      });
    });

    it("initResumableUpload rejects non-Google or non-/upload/ Location headers with status 502", async () => {
      for (const badLocation of [
        "https://www.googleapis.com.evil.example/upload",
        "https://www.googleapis.com/drive/v3/files",
      ]) {
        globalThis.fetch = vi.fn(
          async () =>
            new Response(null, {
              status: 200,
              headers: { Location: badLocation },
            })
        );

        await expect(
          initResumableUpload({
            accessToken: "tok-1",
            folderId: "folder-1",
            filename: "test.pdf",
            mimeType: "application/pdf",
            fileSize: 100,
            appProperties: { uploadSessionId: "s1", tenantId: "t1", periodId: "p1" },
          })
        ).rejects.toMatchObject({ code: "GDRIVE_INVALID_UPLOAD_URL", status: 502 });
      }
    });

    it("proxyUploadChunk handles 308 (with redirect: 'manual' and body cancel) and 200 complete responses", async () => {
      const uploadUrl = "https://www.googleapis.com/upload/drive/v3/files?upload_id=u1";
      const chunk = new Uint8Array([1, 2, 3, 4]);
      const cancel308 = vi.fn(async () => {});

      globalThis.fetch = vi.fn(async (url, init) => {
        expect(String(url)).toBe(uploadUrl);
        expect(init.method).toBe("PUT");
        expect(init.redirect).toBe("manual");
        expect(getHeader(init.headers, "Content-Range")).toBe("bytes 0-3/8");
        expect(getHeader(init.headers, "Content-Type")).toBe("application/pdf");
        return {
          status: 308,
          ok: false,
          body: { cancel: cancel308 },
        };
      });

      const res308 = await proxyUploadChunk({
        uploadUrl,
        contentRange: "bytes 0-3/8",
        chunkBytes: chunk,
        mimeType: "application/pdf",
      });
      expect(res308).toEqual({ status: 308, done: false });
      expect(cancel308).toHaveBeenCalledTimes(1);

      globalThis.fetch = vi.fn(async () => jsonRes({ id: "drive-file-99" }, 200));

      const res200 = await proxyUploadChunk({
        uploadUrl,
        contentRange: "bytes 4-7/8",
        chunkBytes: chunk,
        mimeType: "application/pdf",
      });
      expect(res200).toEqual({ status: 200, done: true, driveFileId: "drive-file-99" });
    });

    it("proxyUploadChunk rejects SSRF and non-/upload/ uploadUrl values with status 400 without calling fetch", async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy;

      for (const badUrl of [
        "https://internal.service.local/metadata",
        "https://www.googleapis.com/drive/v3/files",
      ]) {
        await expect(
          proxyUploadChunk({
            uploadUrl: badUrl,
            contentRange: "bytes 0-3/4",
            chunkBytes: new Uint8Array([1, 2, 3, 4]),
            mimeType: "application/pdf",
          })
        ).rejects.toMatchObject({ code: "GDRIVE_INVALID_UPLOAD_URL", status: 400 });
      }

      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe("file metadata, lookup, permissions, rename, trash, and probe", () => {
    it("getDriveFileMetadata fetches normalized fields and rejects invalid file IDs", async () => {
      const fetchSpy = vi.fn(async (url) => {
        expect(String(url)).toBe(
          "https://www.googleapis.com/drive/v3/files/file_abc-123?fields=id,name,mimeType,size,parents,trashed,appProperties"
        );
        return jsonRes({
          id: "file_abc-123",
          name: "SK.pdf",
          mimeType: "application/pdf",
          size: "1234",
          parents: ["folder-1"],
          trashed: false,
          appProperties: { uploadSessionId: "s1", tenantId: "t1", periodId: "p1" },
        });
      });
      globalThis.fetch = fetchSpy;

      const meta = await getDriveFileMetadata("tok", "file_abc-123");
      expect(meta).toEqual({
        id: "file_abc-123",
        name: "SK.pdf",
        mimeType: "application/pdf",
        size: "1234",
        parents: ["folder-1"],
        trashed: false,
        appProperties: { uploadSessionId: "s1", tenantId: "t1", periodId: "p1" },
      });

      fetchSpy.mockClear();
      await expect(getDriveFileMetadata("tok", "../evil")).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("findFileByUploadSessionId queries appProperties and returns match or null", async () => {
      globalThis.fetch = vi.fn(async (url) => {
        const parsed = new URL(String(url));
        const q = parsed.searchParams.get("q") ?? "";
        expect(q).toContain("trashed=false");
        expect(q).toContain("appProperties has { key='uploadSessionId' and value='sess-1' }");
        expect(q).toContain("appProperties has { key='tenantId' and value='t-1' }");
        return jsonRes({ files: [{ id: "orphan-file-1", trashed: false }] });
      });

      expect(await findFileByUploadSessionId("tok", "sess-1", "t-1")).toEqual({
        id: "orphan-file-1",
        trashed: false,
      });

      globalThis.fetch = vi.fn(async () => jsonRes({ files: [] }));
      expect(await findFileByUploadSessionId("tok", "sess-2", "t-1")).toBeNull();
    });

    it("setAnyoneReaderPermission handles 200, 403 restricted domain, and 500 and cancels unread bodies", async () => {
      const cancel200 = vi.fn(async () => {});
      globalThis.fetch = vi.fn(async (url, init) => {
        expect(String(url)).toBe("https://www.googleapis.com/drive/v3/files/f1/permissions");
        expect(init.method).toBe("POST");
        expect(JSON.parse(String(init.body))).toEqual({ role: "reader", type: "anyone" });
        return { ok: true, status: 200, body: { cancel: cancel200 } };
      });
      expect(await setAnyoneReaderPermission("tok", "f1")).toEqual({ ok: true });
      expect(cancel200).toHaveBeenCalledTimes(1);

      const cancel403 = vi.fn(async () => {});
      globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403, body: { cancel: cancel403 } }));
      expect(await setAnyoneReaderPermission("tok", "f1")).toEqual({
        ok: false,
        restrictedDomain: true,
        status: 403,
      });
      expect(cancel403).toHaveBeenCalledTimes(1);

      const cancel500 = vi.fn(async () => {});
      globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500, body: { cancel: cancel500 } }));
      expect(await setAnyoneReaderPermission("tok", "f1")).toEqual({
        ok: false,
        restrictedDomain: false,
        status: 500,
      });
      expect(cancel500).toHaveBeenCalledTimes(1);
    });

    it("renameDriveFile patches file name", async () => {
      globalThis.fetch = vi.fn(async (url, init) => {
        expect(String(url)).toBe("https://www.googleapis.com/drive/v3/files/f1?fields=id,name");
        expect(init.method).toBe("PATCH");
        expect(JSON.parse(String(init.body))).toEqual({ name: "Nama Baru.pdf" });
        return jsonRes({ id: "f1", name: "Nama Baru.pdf" });
      });

      expect(await renameDriveFile("tok", "f1", "Nama Baru.pdf")).toEqual({
        id: "f1",
        name: "Nama Baru.pdf",
      });
    });

    it("trashDriveFile reports status clearly for 200, 404, and 500 and cancels unread bodies", async () => {
      const cancel200 = vi.fn(async () => {});
      globalThis.fetch = vi.fn(async (url, init) => {
        expect(String(url)).toBe("https://www.googleapis.com/drive/v3/files/f1?fields=id,trashed");
        expect(init.method).toBe("PATCH");
        expect(JSON.parse(String(init.body))).toEqual({ trashed: true });
        return { ok: true, status: 200, body: { cancel: cancel200 } };
      });
      expect(await trashDriveFile("tok", "f1")).toEqual({ trashed: true, status: 200 });
      expect(cancel200).toHaveBeenCalledTimes(1);

      const cancel404 = vi.fn(async () => {});
      globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404, body: { cancel: cancel404 } }));
      expect(await trashDriveFile("tok", "f1")).toEqual({ trashed: false, status: 404 });
      expect(cancel404).toHaveBeenCalledTimes(1);

      const cancel500 = vi.fn(async () => {});
      globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500, body: { cancel: cancel500 } }));
      expect(await trashDriveFile("tok", "f1")).toEqual({ trashed: false, status: 500 });
      expect(cancel500).toHaveBeenCalledTimes(1);
    });

    it("uploadProbeFile uploads a tiny multipart probe into folderId", async () => {
      let captured;
      globalThis.fetch = vi.fn(async (url, init) => {
        captured = { url: String(url), init };
        return jsonRes({ id: "probe-file-id-1" }, 200);
      });

      const result = await uploadProbeFile("tok", "root-folder-1");
      expect(result).toEqual({ id: "probe-file-id-1" });
      expect(captured.url).toBe(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id"
      );
      expect(captured.init.method).toBe("POST");
      expect(getHeader(captured.init.headers, "Authorization")).toBe("Bearer tok");
      expect(getHeader(captured.init.headers, "Content-Type")).toMatch(
        /^multipart\/related; boundary=/
      );
      const bodyText = String(captured.init.body);
      expect(bodyText).toContain('"parents":["root-folder-1"]');
      expect(bodyText).toContain("text/plain");
    });
  });
});
