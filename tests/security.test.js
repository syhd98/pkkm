import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:workers";
import {
  PBKDF2_ITERATIONS,
  SUPER_COOKIE_NAME,
  OAUTH_NONCE_COOKIE,
  tenantCookieName,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  parseCookies,
  buildCookie,
  clearCookie,
} from "../src/lib/auth.js";
import {
  encryptSecret,
  decryptSecret,
  sha256Hex,
} from "../src/lib/crypto.js";
import {
  checkLoginAllowed,
  recordLoginFailure,
  clearLoginFailures,
  checkAndConsumeActionLimit,
} from "../src/lib/rateLimit.js";
import {
  SECURITY_HEADERS,
  applySecurityHeaders,
  jsonResponse,
  htmlResponse,
  readJsonBody,
  isValidSlug,
  isValidHttpUrl,
  validatePasswordStrength,
  escapeHtml,
} from "../src/lib/http.js";

function randomKeyBase64(urlSafe = false) {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(bin);
  if (!urlSafe) return b64;
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("auth.js", () => {
  it("exports expected constants and slug-keyed cookie names", () => {
    expect(PBKDF2_ITERATIONS).toBe(100000);
    expect(SUPER_COOKIE_NAME).toBe("pkkm_super_session");
    expect(OAUTH_NONCE_COOKIE).toBe("pkkm_oauth_nonce");
    expect(tenantCookieName("mts-a")).toBe("pkkm_sess_mts-a");
    expect(tenantCookieName("mts-b")).toBe("pkkm_sess_mts-b");
    expect(tenantCookieName("mts-a")).not.toBe(tenantCookieName("mts-b"));
    expect(() => tenantCookieName("bad;slug\r\n")).toThrow();
  });

  it("hashes passwords with PBKDF2 100k lowercase hex matching seed-superadmin.mjs and verifies in constant time", async () => {
    const fixedSalt = "00112233445566778899aabbccddeeff";
    const { salt, hash } = await hashPassword("Rahasia-1234", fixedSalt);
    expect(salt).toBe(fixedSalt);
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    // Verify independent Web Crypto derivation matches byte-for-byte
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode("Rahasia-1234"),
      "PBKDF2",
      false,
      ["deriveBits"]
    );
    const saltBytes = new Uint8Array(fixedSalt.match(/../g).map((h) => parseInt(h, 16)));
    const expectedBits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: saltBytes, iterations: 100000, hash: "SHA-256" },
      keyMaterial,
      256
    );
    const expectedHex = [...new Uint8Array(expectedBits)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    expect(hash).toBe(expectedHex);

    // Random salt path
    const auto = await hashPassword("PasswordKuat!1");
    expect(auto.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(auto.hash).toMatch(/^[0-9a-f]{64}$/);

    expect(await verifyPassword("PasswordKuat!1", auto.salt, auto.hash)).toBe(true);
    expect(await verifyPassword("PasswordSalah!1", auto.salt, auto.hash)).toBe(false);
    expect(await verifyPassword("PasswordKuat!1", auto.salt, "zz".repeat(32))).toBe(false);
    expect(await verifyPassword("PasswordKuat!1", auto.salt, auto.hash.slice(0, 62))).toBe(false);
    expect(await verifyPassword("PasswordKuat!1", "not-hex", auto.hash)).toBe(false);
    expect(await verifyPassword(null, auto.salt, auto.hash)).toBe(false);
  });

  it("signs and verifies HMAC tokens enforcing kind, session_version (sv), exp, and signature", async () => {
    const secret = "super-secret-signing-key-for-tests";
    const nowSec = Math.floor(Date.now() / 1000);

    const superToken = await signToken(
      { kind: "super", sub: "sa-1", sv: 2, exp: nowSec + 3600 },
      secret
    );
    const tenantToken = await signToken(
      {
        kind: "tenant",
        sub: "u-1",
        tenantId: "t-1",
        slug: "mts-a",
        role: "admin",
        sv: 1,
        exp: nowSec + 3600,
      },
      secret
    );

    expect(await verifyToken(superToken, secret, "super")).toMatchObject({
      kind: "super",
      sub: "sa-1",
      sv: 2,
    });
    expect(await verifyToken(tenantToken, secret, "tenant")).toMatchObject({
      kind: "tenant",
      sub: "u-1",
      tenantId: "t-1",
      slug: "mts-a",
      role: "admin",
      sv: 1,
    });

    // Cross-kind rejection
    expect(await verifyToken(superToken, secret, "tenant")).toBeNull();
    expect(await verifyToken(tenantToken, secret, "super")).toBeNull();
    // Missing expectedKind fails closed
    expect(await verifyToken(superToken, secret, "")).toBeNull();
    expect(await verifyToken(superToken, secret)).toBeNull();

    // Missing / invalid sv rejection
    const noSv = await signToken({ kind: "super", sub: "sa-1", exp: nowSec + 3600 }, secret);
    const zeroSv = await signToken({ kind: "super", sub: "sa-1", sv: 0, exp: nowSec + 3600 }, secret);
    const strSv = await signToken({ kind: "super", sub: "sa-1", sv: "1", exp: nowSec + 3600 }, secret);
    expect(await verifyToken(noSv, secret, "super")).toBeNull();
    expect(await verifyToken(zeroSv, secret, "super")).toBeNull();
    expect(await verifyToken(strSv, secret, "super")).toBeNull();

    // Expired / missing exp rejection
    const expired = await signToken({ kind: "super", sub: "sa-1", sv: 1, exp: nowSec - 1 }, secret);
    const noExp = await signToken({ kind: "super", sub: "sa-1", sv: 1 }, secret);
    expect(await verifyToken(expired, secret, "super")).toBeNull();
    expect(await verifyToken(noExp, secret, "super")).toBeNull();

    // Wrong secret / tampering rejection
    expect(await verifyToken(superToken, "wrong-secret", "super")).toBeNull();
    const [payload, sig] = superToken.split(".");
    const tamperedSig = `${sig.startsWith("A") ? "B" : "A"}${sig.slice(1)}`;
    expect(await verifyToken(`${payload}.${tamperedSig}`, secret, "super")).toBeNull();
    // Non-canonical trailing base64url bit tampering (unused padding bit set on 32-byte HMAC)
    const sigBytes = new Uint8Array(
      atob(sig.replace(/-/g, "+").replace(/_/g, "/") + "=")
        .split("")
        .map((c) => c.charCodeAt(0))
    );
    const canonChar = sig[sig.length - 1];
    const b64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const flippedTrailingIdx = b64Alphabet.indexOf(canonChar) ^ 1;
    expect(sigBytes.byteLength).toBe(32);
    const nonCanonSig = `${sig.slice(0, -1)}${b64Alphabet[flippedTrailingIdx]}`;
    expect(await verifyToken(`${payload}.${nonCanonSig}`, secret, "super")).toBeNull();
    const tamperedPayload = btoa(JSON.stringify({ kind: "super", sub: "sa-2", sv: 2, exp: nowSec + 3600 }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(await verifyToken(`${tamperedPayload}.${sig}`, secret, "super")).toBeNull();
    expect(await verifyToken("not-a-valid-token", secret, "super")).toBeNull();
    expect(await verifyToken(`${payload}.${sig}.extra`, secret, "super")).toBeNull();
  });

  it("parses, builds, and clears cookies safely", () => {
    const parsed = parseCookies(
      "pkkm_super_session=abc.def; pkkm_sess_mts-a=foo%3Dbar; eq=a=b=c; __proto__=evil; constructor=bad"
    );
    expect(parsed.pkkm_super_session).toBe("abc.def");
    expect(parsed["pkkm_sess_mts-a"]).toBe("foo=bar");
    expect(parsed.eq).toBe("a=b=c");
    expect(Object.prototype.hasOwnProperty.call(parsed, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(parsed, "constructor")).toBe(false);
    expect(parseCookies(null)).toEqual({});

    const httpsCookie = buildCookie("pkkm_sess_mts-a", "tok.sig", {
      maxAge: 3600,
      isHttps: true,
    });
    expect(httpsCookie).toContain("pkkm_sess_mts-a=tok.sig");
    expect(httpsCookie).toContain("HttpOnly");
    expect(httpsCookie).toContain("SameSite=Lax");
    expect(httpsCookie).toContain("Path=/");
    expect(httpsCookie).toContain("Secure");
    expect(httpsCookie).toContain("Max-Age=3600");

    const httpCookie = buildCookie("pkkm_sess_mts-a", "tok.sig", {
      maxAge: 3600,
      isHttps: false,
    });
    expect(httpCookie).toContain("HttpOnly");
    expect(httpCookie).toContain("SameSite=Lax");
    expect(httpCookie).toContain("Path=/");
    expect(httpCookie).not.toContain("Secure");

    const clearedHttps = clearCookie("pkkm_super_session", true);
    expect(clearedHttps).toContain("pkkm_super_session=");
    expect(clearedHttps).toContain("Max-Age=0");
    expect(clearedHttps).toContain("HttpOnly");
    expect(clearedHttps).toContain("SameSite=Lax");
    expect(clearedHttps).toContain("Path=/");
    expect(clearedHttps).toContain("Secure");

    const clearedHttp = clearCookie("pkkm_super_session", false);
    expect(clearedHttp).toContain("Max-Age=0");
    expect(clearedHttp).not.toContain("Secure");
  });
});

describe("crypto.js", () => {
  it("encrypts and decrypts secrets with AES-256-GCM using base64 and base64url keys", async () => {
    const keyB64 = randomKeyBase64(false);
    const keyB64Url = randomKeyBase64(true);
    const plaintext = "1//0gRefreshToken_Madrasah-ÅÉÍ";

    const enc1 = await encryptSecret(plaintext, keyB64);
    const enc2 = await encryptSecret(plaintext, keyB64);
    expect(enc1).toMatch(/^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
    expect(enc1).not.toBe(enc2); // random 12-byte IV each time
    expect(await decryptSecret(enc1, keyB64)).toBe(plaintext);

    const encUrl = await encryptSecret(plaintext, keyB64Url);
    expect(await decryptSecret(encUrl, keyB64Url)).toBe(plaintext);
  });

  it("rejects tampered ciphertext, wrong key, malformed payload, and invalid key lengths", async () => {
    const key1 = randomKeyBase64(false);
    const key2 = randomKeyBase64(false);
    const enc = await encryptSecret("top-secret-token", key1);
    const [ivB64, ctB64] = enc.split(":");
    const flippedCt = `${ctB64.startsWith("A") ? "B" : "A"}${ctB64.slice(1)}`;
    const flippedIv = `${ivB64.startsWith("A") ? "B" : "A"}${ivB64.slice(1)}`;
    const b64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const nonCanonCt = `${ctB64.slice(0, -1)}${b64Alphabet[b64Alphabet.indexOf(ctB64[ctB64.length - 1]) ^ 1]}`;

    await expect(decryptSecret(`${ivB64}:${flippedCt}`, key1)).rejects.toThrow();
    await expect(decryptSecret(`${ivB64}:${nonCanonCt}`, key1)).rejects.toThrow();
    await expect(decryptSecret(`${flippedIv}:${ctB64}`, key1)).rejects.toThrow();
    await expect(decryptSecret(enc, key2)).rejects.toThrow();
    await expect(decryptSecret("missing-colon", key1)).rejects.toThrow();
    await expect(encryptSecret("x", btoa("too-short"))).rejects.toThrow();
    await expect(decryptSecret(enc, btoa("too-short"))).rejects.toThrow();
  });

  it("computes SHA-256 hex digest matching known vector", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });
});

describe("rateLimit.js", () => {
  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM login_rate_limits").run();
  });

  it("locks ip1+admin after 10 failures for 60s without locking ip2+admin", async () => {
    const baseMs = 1_700_000_000_000;
    for (let i = 0; i < 9; i += 1) {
      await recordLoginFailure(env.DB, "ip1", "tenant:t1", "admin", baseMs + i * 1000);
      const res = await checkLoginAllowed(env.DB, "ip1", "tenant:t1", "admin", baseMs + i * 1000);
      expect(res.allowed).toBe(true);
    }

    // 10th failure triggers 60s lock on ip_user
    await recordLoginFailure(env.DB, "ip1", "tenant:t1", "admin", baseMs + 9_000);
    const locked = await checkLoginAllowed(env.DB, "ip1", "tenant:t1", "Admin", baseMs + 10_000);
    expect(locked.allowed).toBe(false);
    expect(locked.retryAfterSec).toBe(59);

    // Different IP targeting the same username stays allowed
    const otherIp = await checkLoginAllowed(env.DB, "ip2", "tenant:t1", "admin", baseMs + 10_000);
    expect(otherIp).toEqual({ allowed: true, retryAfterSec: 0, delayMs: 0 });

    // Lock expires after 60s
    const afterLock = await checkLoginAllowed(env.DB, "ip1", "tenant:t1", "admin", baseMs + 70_000);
    expect(afterLock.allowed).toBe(true);
  });

  it("clears only ip_user bucket on clearLoginFailures", async () => {
    const baseMs = 1_700_000_000_000;
    for (let i = 0; i < 10; i += 1) {
      await recordLoginFailure(env.DB, "ip1", "tenant:t1", "admin", baseMs);
    }
    expect((await checkLoginAllowed(env.DB, "ip1", "tenant:t1", "admin", baseMs)).allowed).toBe(false);

    await clearLoginFailures(env.DB, "ip1", "tenant:t1", "admin");
    expect((await checkLoginAllowed(env.DB, "ip1", "tenant:t1", "admin", baseMs)).allowed).toBe(true);

    // Aggregate ip bucket still retains the 10 previous failures
    const row = await env.DB.prepare(
      "SELECT attempts FROM login_rate_limits WHERE rate_key = ?"
    ).bind("ip:ip1:tenant:t1").first();
    expect(row?.attempts).toBe(10);
  });

  it("locks aggregate ip bucket after 30 failures across usernames for 120s", async () => {
    const baseMs = 1_700_000_000_000;
    for (let i = 0; i < 30; i += 1) {
      await recordLoginFailure(env.DB, "ip_spray", "tenant:t1", `user${i}`, baseMs);
    }
    const blocked = await checkLoginAllowed(env.DB, "ip_spray", "tenant:t1", "freshuser", baseMs + 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(119);

    const otherIp = await checkLoginAllowed(env.DB, "ip_other", "tenant:t1", "freshuser", baseMs + 1000);
    expect(otherIp.allowed).toBe(true);
  });

  it("adds bounded progressive delay (500..1500ms) after >30 distributed failures without hard-locking ip_legit", async () => {
    const baseMs = 1_700_000_000_000;
    for (let i = 0; i < 30; i += 1) {
      await recordLoginFailure(env.DB, `ip_${i}`, "tenant:t1", "admin", baseMs);
    }
    const at30 = await checkLoginAllowed(env.DB, "ip_legit", "tenant:t1", "admin", baseMs);
    expect(at30).toEqual({ allowed: true, retryAfterSec: 0, delayMs: 0 });

    // 31st distributed failure triggers delayMs >= 500, still allowed: true
    await recordLoginFailure(env.DB, "ip_30", "tenant:t1", "admin", baseMs);
    const at31 = await checkLoginAllowed(env.DB, "ip_legit", "tenant:t1", "admin", baseMs);
    expect(at31.allowed).toBe(true);
    expect(at31.retryAfterSec).toBe(0);
    expect(at31.delayMs).toBeGreaterThanOrEqual(500);
    expect(at31.delayMs).toBeLessThanOrEqual(1500);

    // 60 failures caps delay at 1500ms and never hard-locks
    for (let i = 31; i < 60; i += 1) {
      await recordLoginFailure(env.DB, `ip_${i}`, "tenant:t1", "admin", baseMs);
    }
    const at60 = await checkLoginAllowed(env.DB, "ip_legit", "tenant:t1", "admin", baseMs);
    expect(at60.allowed).toBe(true);
    expect(at60.delayMs).toBe(1500);

    // After 15-minute window expires, delay resets to 0
    const afterWindow = await checkLoginAllowed(
      env.DB,
      "ip_legit",
      "tenant:t1",
      "admin",
      baseMs + 15 * 60 * 1000
    );
    expect(afterWindow).toEqual({ allowed: true, retryAfterSec: 0, delayMs: 0 });
  });

  it("enforces checkAndConsumeActionLimit up to maxAttempts within windowMs and resets after lock expiry", async () => {
    const baseMs = 1_700_000_000_000;
    const opts = { maxAttempts: 3, windowMs: 60_000, lockMs: 30_000 };
    expect((await checkAndConsumeActionLimit(env.DB, "act:test:t1", opts, baseMs)).allowed).toBe(true);
    expect((await checkAndConsumeActionLimit(env.DB, "act:test:t1", opts, baseMs + 1000)).allowed).toBe(true);
    expect((await checkAndConsumeActionLimit(env.DB, "act:test:t1", opts, baseMs + 2000)).allowed).toBe(true);

    const blocked = await checkAndConsumeActionLimit(env.DB, "act:test:t1", opts, baseMs + 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(28);

    const afterReset = await checkAndConsumeActionLimit(env.DB, "act:test:t1", opts, baseMs + 65_000);
    expect(afterReset.allowed).toBe(true);
  });
});

describe("http.js", () => {
  it("attaches exact CSP and security headers matching public/_headers via htmlResponse and applySecurityHeaders", () => {
    const expectedCsp =
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' https://drive.google.com blob:; connect-src 'self' https://www.googleapis.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self'";
    expect(SECURITY_HEADERS["Content-Security-Policy"]).toBe(expectedCsp);
    expect(SECURITY_HEADERS["X-Content-Type-Options"]).toBe("nosniff");
    expect(SECURITY_HEADERS["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(SECURITY_HEADERS["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(SECURITY_HEADERS["Strict-Transport-Security"]).toBe("max-age=31536000; includeSubDomains");
    expect(SECURITY_HEADERS["Permissions-Policy"]).toBe(
      "camera=(), microphone=(), geolocation=(), payment=()"
    );

    const htmlRes = htmlResponse("<h1>OK</h1>", 200);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("Content-Type")).toContain("text/html");
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      expect(htmlRes.headers.get(k)).toBe(v);
    }

    const baseRes = new Response("asset-body", {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
    const wrapped = applySecurityHeaders(baseRes);
    expect(wrapped.headers.get("Content-Security-Policy")).toBe(expectedCsp);
    expect(wrapped.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(wrapped.headers.get("Content-Type")).toBe("text/plain");
  });

  it("serializes jsonResponse and parses/validates readJsonBody with size and syntax errors", async () => {
    const res = jsonResponse({ ok: true }, 201, { "X-Test": "1" });
    expect(res.status).toBe(201);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Test")).toBe("1");
    expect(await res.json()).toEqual({ ok: true });

    const customCacheRes = jsonResponse({ ok: true }, 200, { "Cache-Control": "private, max-age=5" });
    expect(customCacheRes.headers.get("Cache-Control")).toBe("private, max-age=5");

    const validReq = new Request("https://example.com/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hello: "world" }),
    });
    expect(await readJsonBody(validReq)).toEqual({ hello: "world" });

    const badJsonReq = new Request("https://example.com/api", {
      method: "POST",
      body: "{bad",
    });
    await expect(readJsonBody(badJsonReq)).rejects.toMatchObject({ status: 400 });

    const emptyReq = new Request("https://example.com/api", {
      method: "POST",
      body: "   ",
    });
    await expect(readJsonBody(emptyReq)).rejects.toMatchObject({ status: 400 });

    const primitiveReq = new Request("https://example.com/api", {
      method: "POST",
      body: '"just-a-string"',
    });
    await expect(readJsonBody(primitiveReq)).rejects.toMatchObject({ status: 400 });

    const tooBigReq = new Request("https://example.com/api", {
      method: "POST",
      body: JSON.stringify({ data: "x".repeat(200) }),
    });
    await expect(readJsonBody(tooBigReq, 64)).rejects.toMatchObject({ status: 413 });
  });

  it("validates slugs, HTTP URLs, password strength, and escapes HTML", () => {
    expect(isValidSlug("mts-negeri-1")).toBe(true);
    expect(isValidSlug("abc")).toBe(true);
    expect(isValidSlug("a".repeat(48))).toBe(true);
    expect(isValidSlug("ab")).toBe(false);
    expect(isValidSlug("a".repeat(49))).toBe(false);
    expect(isValidSlug("-mts-a")).toBe(false);
    expect(isValidSlug("mts-a-")).toBe(false);
    expect(isValidSlug("Mts-A")).toBe(false);
    expect(isValidSlug("mts_a")).toBe(false);
    for (const reserved of ["api", "superadmin", "privacy", "terms", "assets", "m"]) {
      expect(isValidSlug(reserved)).toBe(false);
    }

    expect(isValidHttpUrl("https://madrasah.sch.id")).toBe(true);
    expect(isValidHttpUrl("http://madrasah.sch.id/info")).toBe(true);
    expect(isValidHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isValidHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isValidHttpUrl("vbscript:msgbox(1)")).toBe(false);
    expect(isValidHttpUrl("/relative/path")).toBe(false);
    expect(isValidHttpUrl("")).toBe(false);

    expect(validatePasswordStrength("1234567", "admin").ok).toBe(false);
    expect(validatePasswordStrength("12345678", "admin").ok).toBe(true);
    expect(validatePasswordStrength("1234567", "assessor").ok).toBe(false);
    expect(validatePasswordStrength("12345678", "assessor").ok).toBe(true);
    expect(validatePasswordStrength("12345678901", "superadmin").ok).toBe(false);
    expect(validatePasswordStrength("123456789012", "superadmin").ok).toBe(true);

    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;"
    );
    expect(escapeHtml(null)).toBe("");
  });
});
