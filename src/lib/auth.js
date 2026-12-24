import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  hexToBytes,
  timingSafeEqualBytes,
} from "./crypto.js";

export const PBKDF2_ITERATIONS = 100000;
export const SUPER_COOKIE_NAME = "pkkm_super_session";
export const OAUTH_NONCE_COOKIE = "pkkm_oauth_nonce";

const SALT_BYTES = 16;
const HASH_BYTES = 32;
const HMAC_SIG_BYTES = 32;
const COOKIE_SLUG_RE = /^[a-z0-9-]+$/;
const COOKIE_NAME_RE = /^[A-Za-z0-9_.-]+$/;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const ALLOWED_SAMESITE = new Set(["Lax", "Strict", "None"]);
const FORBIDDEN_COOKIE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const encoder = new TextEncoder();
const fatalDecoder = new TextDecoder("utf-8", { fatal: true });

export function tenantCookieName(slug) {
  const clean = String(slug ?? "").trim().toLowerCase();
  if (!clean || !COOKIE_SLUG_RE.test(clean)) {
    throw new Error("Invalid slug for tenant cookie name.");
  }
  return `pkkm_sess_${clean}`;
}

async function derivePbkdf2Bits(password, saltBytes) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    HASH_BYTES * 8
  );
  return new Uint8Array(derived);
}

/**
 * Hashes a password with PBKDF2-HMAC-SHA256 (100,000 iterations).
 * Returns lowercase hex salt (32 chars) and hash (64 chars), matching scripts/seed-superadmin.mjs.
 */
export async function hashPassword(pw, saltHex) {
  if (typeof pw !== "string") {
    throw new TypeError("Password must be a string.");
  }
  const saltBytes =
    saltHex === undefined || saltHex === null
      ? crypto.getRandomValues(new Uint8Array(SALT_BYTES))
      : hexToBytes(saltHex);
  const derivedBytes = await derivePbkdf2Bits(pw, saltBytes);
  return {
    salt: bytesToHex(saltBytes),
    hash: bytesToHex(derivedBytes),
  };
}

/**
 * Verifies a password against lowercase-hex salt and 32-byte hash in constant time.
 */
export async function verifyPassword(pw, saltHex, hashHex) {
  if (typeof pw !== "string" || typeof saltHex !== "string" || typeof hashHex !== "string") {
    return false;
  }
  let saltBytes;
  let expectedBytes;
  try {
    saltBytes = hexToBytes(saltHex);
    expectedBytes = hexToBytes(hashHex);
  } catch {
    return false;
  }
  if (expectedBytes.byteLength !== HASH_BYTES) {
    return false;
  }
  const computedBytes = await derivePbkdf2Bits(pw, saltBytes);
  return timingSafeEqualBytes(computedBytes, expectedBytes);
}

async function importHmacKey(secret, usages) {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new Error("Signing secret must be a non-empty string.");
  }
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages
  );
}

/**
 * Signs a JSON claims object using HMAC-SHA256.
 * `claims.exp`, if present, uses Unix epoch seconds.
 */
export async function signToken(claims, secret) {
  if (!claims || typeof claims !== "object" || Array.isArray(claims)) {
    throw new TypeError("Token claims must be a plain object.");
  }
  const key = await importHmacKey(secret, ["sign"]);
  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
  return `${payloadB64}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

/**
 * Verifies an HMAC-SHA256 token in constant time, enforcing expectedKind,
 * positive integer session_version (`sv`), and unexpired Unix-seconds `exp`.
 */
export async function verifyToken(token, secret, expectedKind) {
  if (
    typeof token !== "string" ||
    typeof secret !== "string" ||
    secret.length === 0 ||
    typeof expectedKind !== "string" ||
    expectedKind.length === 0
  ) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }
  const [payloadB64, sigB64] = parts;

  let providedSig;
  try {
    providedSig = base64UrlToBytes(sigB64);
  } catch {
    return null;
  }
  if (providedSig.byteLength !== HMAC_SIG_BYTES) {
    return null;
  }

  let expectedSig;
  try {
    const key = await importHmacKey(secret, ["sign"]);
    const rawSig = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
    expectedSig = new Uint8Array(rawSig);
  } catch {
    return null;
  }
  if (!timingSafeEqualBytes(expectedSig, providedSig)) {
    return null;
  }

  let claims;
  try {
    const payloadBytes = base64UrlToBytes(payloadB64);
    claims = JSON.parse(fatalDecoder.decode(payloadBytes));
  } catch {
    return null;
  }
  if (!claims || typeof claims !== "object" || Array.isArray(claims)) {
    return null;
  }
  if (claims.kind !== expectedKind) {
    return null;
  }
  if (!Number.isInteger(claims.sv) || claims.sv < 1) {
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp <= nowSec) {
    return null;
  }
  return claims;
}

export function parseCookies(header) {
  const cookies = {};
  if (!header || typeof header !== "string") {
    return cookies;
  }
  for (const segment of header.split(";")) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = trimmed.slice(0, eqIdx).trim();
    if (!name || FORBIDDEN_COOKIE_KEYS.has(name)) continue;
    const rawValue = trimmed.slice(eqIdx + 1);
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

export function buildCookie(name, val, opts = {}) {
  if (typeof name !== "string" || !COOKIE_NAME_RE.test(name)) {
    throw new Error("Invalid cookie name.");
  }
  const rawValue = String(val ?? "");
  if (CONTROL_CHAR_RE.test(rawValue)) {
    throw new Error("Invalid control character in cookie value.");
  }
  const path = opts.path ?? "/";
  if (typeof path !== "string" || CONTROL_CHAR_RE.test(path) || path.includes(";")) {
    throw new Error("Invalid cookie path.");
  }
  const sameSite = opts.sameSite ?? "Lax";
  if (!ALLOWED_SAMESITE.has(sameSite)) {
    throw new Error("Invalid SameSite attribute.");
  }
  const useSecure = opts.secure !== undefined ? Boolean(opts.secure) : opts.isHttps !== false;

  const parts = [`${name}=${encodeURIComponent(rawValue)}`, `Path=${path}`];
  if (opts.httpOnly !== false) {
    parts.push("HttpOnly");
  }
  parts.push(`SameSite=${sameSite}`);
  if (useSecure) {
    parts.push("Secure");
  }
  if (opts.maxAge !== undefined && Number.isFinite(opts.maxAge)) {
    parts.push(`Max-Age=${Math.floor(opts.maxAge)}`);
  }
  if (opts.expires !== undefined && opts.expires !== null) {
    const expiresStr =
      opts.expires instanceof Date ? opts.expires.toUTCString() : String(opts.expires);
    if (CONTROL_CHAR_RE.test(expiresStr) || expiresStr.includes(";")) {
      throw new Error("Invalid Expires attribute.");
    }
    parts.push(`Expires=${expiresStr}`);
  }
  return parts.join("; ");
}

export function clearCookie(name, isHttps = true) {
  return buildCookie(name, "", {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    isHttps: Boolean(isHttps),
    maxAge: 0,
    expires: new Date(0),
  });
}
