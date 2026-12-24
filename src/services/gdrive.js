import { decryptSecret } from "../lib/crypto.js";

export const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file openid email";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const GOOGLE_DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const GOOGLE_API_URL_PREFIX = "https://www.googleapis.com/";
const GOOGLE_API_ORIGIN = "https://www.googleapis.com";
const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

const APP_PROP_VALUE_RE = /^[a-zA-Z0-9._-]+$/;
const DRIVE_FILE_ID_RE = /^[a-zA-Z0-9_-]+$/;

export class GDriveError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = "GDriveError";
    this.code = code;
    this.status = status;
  }
}

function assertNonEmptyString(value, fieldName) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new GDriveError("INVALID_INPUT", `${fieldName} wajib diisi.`, 400);
  }
  return value.trim();
}

function assertSafeAppPropValue(value, fieldName) {
  if (typeof value !== "string" || !APP_PROP_VALUE_RE.test(value)) {
    throw new GDriveError(
      "INVALID_INPUT",
      `${fieldName} mengandung karakter tidak valid untuk appProperties.`,
      400
    );
  }
  return value;
}

function assertSafeDriveId(value, fieldName) {
  if (typeof value !== "string" || !DRIVE_FILE_ID_RE.test(value)) {
    throw new GDriveError("INVALID_INPUT", `${fieldName} tidak valid.`, 400);
  }
  return value;
}

function assertGoogleUploadUrl(uploadUrl, errorStatus = 400) {
  if (typeof uploadUrl !== "string" || !uploadUrl.startsWith(GOOGLE_API_URL_PREFIX)) {
    throw new GDriveError(
      "GDRIVE_INVALID_UPLOAD_URL",
      "URL upload Google Drive tidak valid.",
      errorStatus
    );
  }
  let parsed;
  try {
    parsed = new URL(uploadUrl);
  } catch {
    throw new GDriveError(
      "GDRIVE_INVALID_UPLOAD_URL",
      "URL upload Google Drive tidak valid.",
      errorStatus
    );
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.origin !== GOOGLE_API_ORIGIN ||
    parsed.username ||
    parsed.password ||
    !parsed.pathname.startsWith("/upload/")
  ) {
    throw new GDriveError(
      "GDRIVE_INVALID_UPLOAD_URL",
      "URL upload Google Drive tidak valid.",
      errorStatus
    );
  }
  return uploadUrl;
}

function validateAppProperties(appProperties) {
  if (!appProperties || typeof appProperties !== "object" || Array.isArray(appProperties)) {
    throw new GDriveError("INVALID_INPUT", "appProperties tidak valid.", 400);
  }
  const clean = {};
  for (const [key, value] of Object.entries(appProperties)) {
    clean[assertSafeAppPropValue(key, "appProperties key")] = assertSafeAppPropValue(
      value,
      `appProperties.${key}`
    );
  }
  return clean;
}

function buildAppPropClause(key, value) {
  const safeKey = assertSafeAppPropValue(key, "appProperties key");
  const safeVal = assertSafeAppPropValue(value, `appProperties.${key}`);
  return `appProperties has { key='${safeKey}' and value='${safeVal}' }`;
}

async function readJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function extractGoogleErrorMessage(data, fallback) {
  if (typeof data?.error_description === "string" && data.error_description.trim()) {
    return data.error_description.trim();
  }
  if (typeof data?.error?.message === "string" && data.error.message.trim()) {
    return data.error.message.trim();
  }
  if (typeof data?.error === "string" && data.error.trim()) {
    return data.error.trim();
  }
  return fallback;
}

async function findFolderByAppProps(accessToken, appProperties, parentFolderId = null) {
  const clauses = [`mimeType='${FOLDER_MIME_TYPE}'`, "trashed=false"];
  for (const [key, value] of Object.entries(appProperties)) {
    clauses.push(buildAppPropClause(key, value));
  }
  if (parentFolderId !== null && parentFolderId !== undefined) {
    const safeParent = assertSafeDriveId(parentFolderId, "parentFolderId");
    clauses.push(`'${safeParent}' in parents`);
  }

  const params = new URLSearchParams({
    q: clauses.join(" and "),
    fields: "files(id,name,appProperties,parents)",
    pageSize: "1",
    spaces: "drive",
  });
  const res = await fetch(`${GOOGLE_DRIVE_API_BASE}/files?${params.toString()}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw new GDriveError(
      "GDRIVE_API_ERROR",
      extractGoogleErrorMessage(data, "Gagal mencari folder Google Drive."),
      res.status || 502
    );
  }
  return data.files?.[0]?.id ?? null;
}

async function createDriveFolder(accessToken, { name, parents, appProperties }) {
  const body = {
    name,
    mimeType: FOLDER_MIME_TYPE,
    appProperties,
  };
  if (Array.isArray(parents) && parents.length > 0) {
    body.parents = parents;
  }

  const res = await fetch(`${GOOGLE_DRIVE_API_BASE}/files?fields=id,name,appProperties,parents`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify(body),
  });
  const data = await readJsonSafe(res);
  if (!res.ok || typeof data?.id !== "string" || !data.id) {
    throw new GDriveError(
      "GDRIVE_API_ERROR",
      extractGoogleErrorMessage(data, "Gagal membuat folder Google Drive."),
      res.ok ? 502 : res.status || 502
    );
  }
  return data.id;
}

async function ensureFolder(accessToken, { name, appProperties, parentFolderId = null }) {
  const token = assertNonEmptyString(accessToken, "accessToken");
  const safeProps = validateAppProperties(appProperties);
  const existingId = await findFolderByAppProps(token, safeProps, parentFolderId);
  if (existingId) {
    return existingId;
  }
  const parents = parentFolderId ? [assertSafeDriveId(parentFolderId, "parentFolderId")] : [];
  return createDriveFolder(token, { name, parents, appProperties: safeProps });
}

/**
 * Builds the Google OAuth 2.0 authorization URL with strictly limited drive.file + identity scopes.
 */
export function buildGoogleAuthUrl({ clientId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: assertNonEmptyString(clientId, "clientId"),
    redirect_uri: assertNonEmptyString(redirectUri, "redirectUri"),
    response_type: "code",
    scope: GOOGLE_DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state: assertNonEmptyString(state, "state"),
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

/**
 * Exchanges an OAuth authorization code for tokens and fetches the connected Google account email.
 */
export async function exchangeAuthCode({ code, clientId, clientSecret, redirectUri }) {
  const body = new URLSearchParams({
    code: assertNonEmptyString(code, "code"),
    client_id: assertNonEmptyString(clientId, "clientId"),
    client_secret: assertNonEmptyString(clientSecret, "clientSecret"),
    redirect_uri: assertNonEmptyString(redirectUri, "redirectUri"),
    grant_type: "authorization_code",
  });

  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const tokenData = await readJsonSafe(tokenRes);
  if (!tokenRes.ok || typeof tokenData?.access_token !== "string" || !tokenData.access_token) {
    throw new GDriveError(
      "GDRIVE_AUTH_ERROR",
      extractGoogleErrorMessage(tokenData, "Gagal menukar kode otorisasi Google Drive."),
      tokenRes.ok ? 502 : tokenRes.status || 502
    );
  }

  const infoRes = await fetch(GOOGLE_USERINFO_URL, {
    method: "GET",
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const infoData = await readJsonSafe(infoRes);
  if (!infoRes.ok || typeof infoData?.email !== "string" || !infoData.email.trim()) {
    throw new GDriveError(
      "GDRIVE_AUTH_ERROR",
      extractGoogleErrorMessage(infoData, "Gagal membaca email akun Google."),
      infoRes.ok ? 502 : infoRes.status || 502
    );
  }

  return {
    accessToken: tokenData.access_token,
    refreshToken: typeof tokenData.refresh_token === "string" ? tokenData.refresh_token : "",
    email: infoData.email.trim(),
  };
}

/**
 * Decrypts the tenant's refresh token and exchanges it for a short-lived Google Drive access token.
 * Marks tenants.gdrive_status = 'error' when Google returns invalid_grant.
 */
export async function getTenantAccessToken(db, env, tenant) {
  if (!tenant?.id || !tenant?.gdrive_refresh_token_enc) {
    throw new GDriveError("GDRIVE_NOT_CONNECTED", "Google Drive belum terhubung.", 400);
  }
  if (!env?.TOKEN_ENCRYPTION_KEY || !env?.GOOGLE_CLIENT_ID || !env?.GOOGLE_CLIENT_SECRET) {
    throw new GDriveError(
      "GDRIVE_CONFIG_ERROR",
      "Konfigurasi OAuth Google Drive belum lengkap.",
      500
    );
  }

  const refreshToken = await decryptSecret(
    tenant.gdrive_refresh_token_enc,
    env.TOKEN_ENCRYPTION_KEY
  );
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = await readJsonSafe(res);

  if (data?.error === "invalid_grant") {
    const now = new Date().toISOString();
    await db
      .prepare("UPDATE tenants SET gdrive_status = 'error', updated_at = ? WHERE id = ?")
      .bind(now, tenant.id)
      .run();
    throw new GDriveError(
      "GDRIVE_INVALID_GRANT",
      "Akses Google Drive telah dicabut atau kedaluwarsa. Silakan hubungkan kembali.",
      401
    );
  }

  if (!res.ok || typeof data?.access_token !== "string" || !data.access_token) {
    throw new GDriveError(
      "GDRIVE_AUTH_ERROR",
      extractGoogleErrorMessage(data, "Gagal memperbarui token akses Google Drive."),
      res.ok ? 502 : res.status || 502
    );
  }

  return data.access_token;
}

/**
 * Ensures the tenant root folder exists, matching strictly by appProperties (never folder name).
 */
export async function ensureTenantRootFolder(accessToken, tenant) {
  const tenantId = assertSafeAppPropValue(tenant?.id, "tenantId");
  const displayName = String(tenant?.name ?? "").trim() || tenantId;
  return ensureFolder(accessToken, {
    name: `PKKM - ${displayName}`,
    appProperties: {
      pkkmRole: "tenant_root",
      tenantId,
    },
  });
}

/**
 * Ensures the assessment period subfolder exists under rootFolderId, matching strictly by appProperties.
 */
export async function ensurePeriodFolder(accessToken, tenant, period, rootFolderId) {
  const tenantId = assertSafeAppPropValue(tenant?.id, "tenantId");
  const periodId = assertSafeAppPropValue(period?.id, "periodId");
  const displayName = String(period?.label ?? "").trim() || periodId;
  return ensureFolder(accessToken, {
    name: displayName,
    parentFolderId: rootFolderId,
    appProperties: {
      pkkmRole: "period",
      tenantId,
      periodId,
    },
  });
}

/**
 * Ensures the indicator subfolder exists under periodFolderId, matching strictly by appProperties.
 */
export async function ensureIndicatorFolder(
  accessToken,
  tenant,
  period,
  indicatorCode,
  indicatorTag,
  periodFolderId
) {
  const tenantId = assertSafeAppPropValue(tenant?.id, "tenantId");
  const periodId = assertSafeAppPropValue(period?.id, "periodId");
  const safeCode = assertSafeAppPropValue(indicatorCode, "indicatorCode");
  const cleanTag = String(indicatorTag ?? "").trim();
  const escapedCode = safeCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const strippedTag = cleanTag
    .replace(new RegExp(`^${escapedCode}(?:[\\s\\-\\u2013\\u2014]+|$)`), "")
    .trim();
  const displayName = strippedTag ? `${safeCode} - ${strippedTag}` : safeCode;
  return ensureFolder(accessToken, {
    name: displayName,
    parentFolderId: periodFolderId,
    appProperties: {
      pkkmRole: "indicator",
      tenantId,
      periodId,
      indicatorCode: safeCode,
    },
  });
}

/**
 * Initiates a Google Drive resumable upload session, forwarding the request Origin header for CORS.
 */
export async function initResumableUpload({
  accessToken,
  folderId,
  filename,
  mimeType,
  fileSize,
  origin,
  appProperties,
}) {
  const token = assertNonEmptyString(accessToken, "accessToken");
  const safeFolderId = assertSafeDriveId(folderId, "folderId");
  const safeFilename = assertNonEmptyString(filename, "filename");
  const safeMime = assertNonEmptyString(mimeType, "mimeType");
  if (!Number.isInteger(fileSize) || fileSize < 0) {
    throw new GDriveError("INVALID_INPUT", "fileSize harus berupa bilangan bulat >= 0.", 400);
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json; charset=UTF-8",
    "X-Upload-Content-Type": safeMime,
    "X-Upload-Content-Length": String(fileSize),
  };
  if (typeof origin === "string" && origin.trim().length > 0) {
    headers.Origin = origin.trim();
  }

  const body = {
    name: safeFilename,
    parents: [safeFolderId],
  };
  if (appProperties !== undefined && appProperties !== null) {
    body.appProperties = validateAppProperties(appProperties);
  }

  const res = await fetch(
    `${GOOGLE_DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size,parents,appProperties`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) {
    const data = await readJsonSafe(res);
    throw new GDriveError(
      "GDRIVE_API_ERROR",
      extractGoogleErrorMessage(data, "Gagal memulai sesi upload Google Drive."),
      res.status || 502
    );
  }

  const location = res.headers.get("Location");
  await res.body?.cancel?.().catch(() => {});
  return assertGoogleUploadUrl(location, 502);
}

/**
 * Proxies a single chunk PUT to a server-stored Google Drive resumable upload URL.
 */
export async function proxyUploadChunk({ uploadUrl, contentRange, chunkBytes, mimeType }) {
  const safeUrl = assertGoogleUploadUrl(uploadUrl, 400);
  const safeRange = assertNonEmptyString(contentRange, "contentRange");
  const safeMime = assertNonEmptyString(mimeType, "mimeType");

  const res = await fetch(safeUrl, {
    method: "PUT",
    headers: {
      "Content-Range": safeRange,
      "Content-Type": safeMime,
    },
    body: chunkBytes,
    redirect: "manual",
  });

  if (res.status === 308) {
    await res.body?.cancel?.().catch(() => {});
    return { status: 308, done: false };
  }
  if (res.status === 200 || res.status === 201) {
    const data = await readJsonSafe(res);
    if (typeof data?.id !== "string" || !data.id) {
      throw new GDriveError(
        "GDRIVE_API_ERROR",
        "Respons selesai upload Google Drive tidak memuat ID berkas.",
        502
      );
    }
    return { status: res.status, done: true, driveFileId: data.id };
  }

  const data = await readJsonSafe(res);
  throw new GDriveError(
    "GDRIVE_API_ERROR",
    extractGoogleErrorMessage(data, "Gagal mengirim potongan berkas ke Google Drive."),
    res.status || 502
  );
}

/**
 * Fetches verification metadata for a Google Drive file.
 */
export async function getDriveFileMetadata(accessToken, driveFileId) {
  const token = assertNonEmptyString(accessToken, "accessToken");
  const safeId = assertSafeDriveId(driveFileId, "driveFileId");

  const res = await fetch(
    `${GOOGLE_DRIVE_API_BASE}/files/${safeId}?fields=id,name,mimeType,size,parents,trashed,appProperties`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw new GDriveError(
      "GDRIVE_API_ERROR",
      extractGoogleErrorMessage(data, "Gagal membaca metadata berkas Google Drive."),
      res.status || 502
    );
  }
  return {
    id: data.id,
    name: data.name,
    mimeType: data.mimeType,
    size: data.size,
    parents: Array.isArray(data.parents) ? data.parents : [],
    trashed: Boolean(data.trashed),
    appProperties:
      data.appProperties && typeof data.appProperties === "object" ? data.appProperties : {},
  };
}

/**
 * Finds a non-trashed Drive file tagged with uploadSessionId + tenantId appProperties.
 */
export async function findFileByUploadSessionId(accessToken, uploadSessionId, tenantId) {
  const token = assertNonEmptyString(accessToken, "accessToken");
  const q = [
    "trashed=false",
    buildAppPropClause("uploadSessionId", uploadSessionId),
    buildAppPropClause("tenantId", tenantId),
  ].join(" and ");

  const params = new URLSearchParams({
    q,
    fields: "files(id,trashed)",
    pageSize: "1",
    spaces: "drive",
  });
  const res = await fetch(`${GOOGLE_DRIVE_API_BASE}/files?${params.toString()}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw new GDriveError(
      "GDRIVE_API_ERROR",
      extractGoogleErrorMessage(data, "Gagal mencari berkas upload pada Google Drive."),
      res.status || 502
    );
  }
  const match = data.files?.[0];
  return match ? { id: match.id, trashed: Boolean(match.trashed) } : null;
}

/**
 * Grants "anyone with the link can view" permission and detects Workspace 403 restrictions.
 */
export async function setAnyoneReaderPermission(accessToken, driveFileId) {
  const token = assertNonEmptyString(accessToken, "accessToken");
  const safeId = assertSafeDriveId(driveFileId, "driveFileId");

  const res = await fetch(`${GOOGLE_DRIVE_API_BASE}/files/${safeId}/permissions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({ role: "reader", type: "anyone" }),
  });
  await res.body?.cancel?.().catch(() => {});
  if (res.ok) {
    return { ok: true };
  }
  if (res.status === 403) {
    return { ok: false, restrictedDomain: true, status: 403 };
  }
  return { ok: false, restrictedDomain: false, status: res.status };
}

/**
 * Renames an existing Google Drive file.
 */
export async function renameDriveFile(accessToken, driveFileId, newName) {
  const token = assertNonEmptyString(accessToken, "accessToken");
  const safeId = assertSafeDriveId(driveFileId, "driveFileId");
  const cleanName = assertNonEmptyString(newName, "newName");

  const res = await fetch(`${GOOGLE_DRIVE_API_BASE}/files/${safeId}?fields=id,name`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({ name: cleanName }),
  });
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw new GDriveError(
      "GDRIVE_API_ERROR",
      extractGoogleErrorMessage(data, "Gagal mengubah nama berkas Google Drive."),
      res.status || 502
    );
  }
  return { id: data.id, name: data.name };
}

/**
 * Moves a Google Drive file to Trash and returns HTTP status so callers can distinguish 404 vs 5xx.
 */
export async function trashDriveFile(accessToken, driveFileId) {
  const token = assertNonEmptyString(accessToken, "accessToken");
  const safeId = assertSafeDriveId(driveFileId, "driveFileId");

  const res = await fetch(`${GOOGLE_DRIVE_API_BASE}/files/${safeId}?fields=id,trashed`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({ trashed: true }),
  });
  await res.body?.cancel?.().catch(() => {});
  return { trashed: res.ok, status: res.status };
}

/**
 * Uploads a tiny temporary text probe file into folderId for Drive link-sharing capability checks.
 */
export async function uploadProbeFile(accessToken, folderId) {
  const token = assertNonEmptyString(accessToken, "accessToken");
  const safeFolderId = assertSafeDriveId(folderId, "folderId");
  const boundary = `pkkm-probe-${crypto.randomUUID()}`;
  const metadata = JSON.stringify({
    name: ".pkkm-probe.txt",
    mimeType: "text/plain",
    parents: [safeFolderId],
    appProperties: { pkkmRole: "probe" },
  });
  const body =
    `--${boundary}\r\n` +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    "Content-Type: text/plain; charset=UTF-8\r\n\r\n" +
    "pkkm-drive-probe\r\n" +
    `--${boundary}--`;

  const res = await fetch(`${GOOGLE_DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  const data = await readJsonSafe(res);
  if (!res.ok || typeof data?.id !== "string" || !data.id) {
    throw new GDriveError(
      "GDRIVE_API_ERROR",
      extractGoogleErrorMessage(data, "Gagal mengunggah berkas uji ke Google Drive."),
      res.ok ? 502 : res.status || 502
    );
  }
  return { id: data.id };
}
