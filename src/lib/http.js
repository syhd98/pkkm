export const SECURITY_HEADERS = Object.freeze({
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' https://drive.google.com blob:; connect-src 'self' https://www.googleapis.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
});

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;
const RESERVED_SLUGS = new Set(["api", "superadmin", "privacy", "terms", "assets", "m"]);
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_URL_LENGTH = 2048;
const MAX_PASSWORD_LENGTH = 1024;
const SUPER_ROLES = new Set(["superadmin", "super_admin", "super"]);
const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const fatalDecoder = new TextDecoder("utf-8", { fatal: true });

class HttpBodyError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "HttpBodyError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Returns a new Response with SECURITY_HEADERS applied (safe for immutable ASSETS responses).
 */
export function applySecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function jsonResponse(data, status = 200, headers = {}) {
  const outHeaders = new Headers(headers);
  if (!outHeaders.has("Content-Type")) {
    outHeaders.set("Content-Type", "application/json; charset=utf-8");
  }
  if (!outHeaders.has("X-Content-Type-Options")) {
    outHeaders.set("X-Content-Type-Options", "nosniff");
  }
  if (!outHeaders.has("Cache-Control")) {
    outHeaders.set("Cache-Control", "no-store");
  }
  return new Response(JSON.stringify(data), { status, headers: outHeaders });
}

export function htmlResponse(html, status = 200, headers = {}) {
  const outHeaders = new Headers(headers);
  outHeaders.set("Content-Type", "text/html; charset=utf-8");
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    outHeaders.set(key, value);
  }
  return new Response(String(html), { status, headers: outHeaders });
}

/**
 * Parses a JSON request body with streaming byte-size enforcement.
 * Throws an error carrying `.status` (400 or 413) and `.code`.
 */
export async function readJsonBody(request, maxBytes = MAX_JSON_BYTES) {
  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new HttpBodyError(413, "PAYLOAD_TOO_LARGE", "Payload terlalu besar.");
    }
  }
  if (!request.body) {
    throw new HttpBodyError(400, "BAD_JSON", "Body JSON kosong.");
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new HttpBodyError(413, "PAYLOAD_TOO_LARGE", "Payload terlalu besar.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    throw new HttpBodyError(400, "BAD_JSON", "Body JSON kosong.");
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text;
  try {
    text = fatalDecoder.decode(merged);
  } catch {
    throw new HttpBodyError(400, "BAD_JSON", "Encoding UTF-8 tidak valid.");
  }
  if (!text.trim()) {
    throw new HttpBodyError(400, "BAD_JSON", "Body JSON kosong.");
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpBodyError(400, "BAD_JSON", "Format JSON tidak valid.");
  }
  if (parsed === null || typeof parsed !== "object") {
    throw new HttpBodyError(400, "BAD_JSON", "Body JSON harus berupa objek atau array.");
  }
  return parsed;
}

export function isValidSlug(slug) {
  return typeof slug === "string" && SLUG_RE.test(slug) && !RESERVED_SLUGS.has(slug);
}

export function isValidHttpUrl(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

export function validatePasswordStrength(pw, role = "tenant") {
  const minLength = SUPER_ROLES.has(String(role ?? "").toLowerCase()) ? 12 : 8;
  if (typeof pw !== "string") {
    return { ok: false, minLength, error: "Password harus berupa teks." };
  }
  if (pw.length < minLength) {
    return {
      ok: false,
      minLength,
      error: `Password minimal ${minLength} karakter.`,
    };
  }
  if (pw.length > MAX_PASSWORD_LENGTH) {
    return {
      ok: false,
      minLength,
      error: `Password maksimal ${MAX_PASSWORD_LENGTH} karakter.`,
    };
  }
  return { ok: true, minLength };
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}
