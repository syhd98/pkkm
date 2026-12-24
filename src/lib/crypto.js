const AES_KEY_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const HEX_PAIR_RE = /^(?:[0-9a-f]{2})+$/i;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const BASE64_ANY_RE = /^[A-Za-z0-9+/=_-]+$/;

const encoder = new TextEncoder();
const fatalDecoder = new TextDecoder("utf-8", { fatal: true });

export function bytesToHex(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (let i = 0; i < view.byteLength; i += 1) {
    out += view[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex) {
  if (typeof hex !== "string" || !HEX_PAIR_RE.test(hex)) {
    throw new Error("Invalid hex string.");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.byteLength; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64Url(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < view.byteLength; i += chunkSize) {
    const chunk = view.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Normalized(input, allowStandardAndPadding) {
  if (typeof input !== "string" || input.length === 0) {
    throw new Error("Invalid base64 string.");
  }
  if (allowStandardAndPadding) {
    if (!BASE64_ANY_RE.test(input)) {
      throw new Error("Invalid base64 characters.");
    }
  } else if (!BASE64URL_RE.test(input)) {
    throw new Error("Invalid base64url characters.");
  }

  let normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  if (!allowStandardAndPadding) {
    normalized = normalized.replace(/=+$/, "");
  } else {
    const unpadded = normalized.replace(/=+$/, "");
    if (unpadded.includes("=")) {
      throw new Error("Invalid base64 padding.");
    }
    normalized = unpadded;
  }

  const mod = normalized.length % 4;
  if (mod === 1) {
    throw new Error("Invalid base64 length.");
  }
  if (mod > 0) {
    normalized += "=".repeat(4 - mod);
  }

  const binary = atob(normalized);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  if (!allowStandardAndPadding && bytesToBase64Url(out) !== input) {
    throw new Error("Non-canonical base64url encoding.");
  }
  return out;
}

export function base64UrlToBytes(str) {
  return decodeBase64Normalized(str, false);
}

/**
 * Constant-time byte array comparison (uses Web Crypto timingSafeEqual in Workers).
 */
export function timingSafeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.byteLength !== b.byteLength) return false;
  if (typeof crypto !== "undefined" && typeof crypto.subtle?.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function importAesKey(keyB64, usages) {
  const keyBytes = decodeBase64Normalized(keyB64, true);
  if (keyBytes.byteLength !== AES_KEY_BYTES) {
    throw new Error(`Encryption key must decode to ${AES_KEY_BYTES} bytes.`);
  }
  return crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, usages);
}

/**
 * Encrypts a UTF-8 string using AES-256-GCM with a random 12-byte IV.
 * Output format: "<iv_base64url>:<ciphertext_with_tag_base64url>".
 */
export async function encryptSecret(plaintext, keyB64) {
  if (typeof plaintext !== "string") {
    throw new TypeError("Plaintext must be a string.");
  }
  const key = await importAesKey(keyB64, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(GCM_IV_BYTES));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    encoder.encode(plaintext)
  );
  return `${bytesToBase64Url(iv)}:${bytesToBase64Url(new Uint8Array(encrypted))}`;
}

/**
 * Decrypts a secret produced by encryptSecret, throwing on invalid format, key, or tampering.
 */
export async function decryptSecret(encoded, keyB64) {
  if (typeof encoded !== "string") {
    throw new TypeError("Encrypted value must be a string.");
  }
  const parts = encoded.split(":");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error("Invalid encrypted secret format.");
  }
  const iv = base64UrlToBytes(parts[0]);
  if (iv.byteLength !== GCM_IV_BYTES) {
    throw new Error("Invalid GCM IV length.");
  }
  const ciphertext = base64UrlToBytes(parts[1]);
  if (ciphertext.byteLength < GCM_TAG_BYTES) {
    throw new Error("Invalid GCM ciphertext length.");
  }
  const key = await importAesKey(keyB64, ["decrypt"]);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    ciphertext
  );
  return fatalDecoder.decode(decrypted);
}

/**
 * Returns the lowercase hex SHA-256 digest of a UTF-8 string.
 */
export async function sha256Hex(str) {
  if (typeof str !== "string") {
    throw new TypeError("Input to sha256Hex must be a string.");
  }
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(str));
  return bytesToHex(new Uint8Array(digest));
}
