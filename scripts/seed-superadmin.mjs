/**
 * Generates an SQL INSERT statement for an initial super_admins account using
 * Web Crypto PBKDF2-HMAC-SHA256 (100,000 iterations, matching Cloudflare Workers).
 *
 * Password hash encoding (shared with src/lib/auth.js):
 *   - password_salt: lowercase hex-encoded 16-byte random salt (32 hex chars)
 *   - password_hash: lowercase hex-encoded 32-byte (256-bit) derived key (64 hex chars)
 *
 * Usage:
 *   node scripts/seed-superadmin.mjs --username admin --name "Super Admin" --password "minimum-12-chars"
 */
import crypto from "node:crypto";

const PBKDF2_ITERATIONS = 100000;
const MIN_PASSWORD_LENGTH = 12;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      const key = token.slice(2, eqIdx);
      args[key] = token.slice(eqIdx + 1);
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new Error(`Missing value for --${key}`);
      }
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function bytesToHex(bytes) {
  return Buffer.from(bytes).toString("hex");
}

async function hashPassword(password) {
  const saltBytes = crypto.randomBytes(16);
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.webcrypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derivedBits = await crypto.webcrypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  return {
    salt: bytesToHex(saltBytes),
    hash: bytesToHex(new Uint8Array(derivedBits)),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const username = String(args.username || "").trim().toLowerCase();
  const displayName = String(args.name || "").trim();
  const password = String(args.password || "");

  if (!username || !/^[a-z0-9._-]{3,64}$/.test(username)) {
    throw new Error(
      "Invalid or missing --username (3-64 chars: lowercase letters, digits, '.', '_', '-')."
    );
  }
  if (!displayName) {
    throw new Error("Missing --name.");
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
    );
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const { salt, hash } = await hashPassword(password);

  const sql = `-- Super Admin seed (PBKDF2-HMAC-SHA256, ${PBKDF2_ITERATIONS} iterations, lowercase hex salt/hash)
-- Apply locally:  npx wrangler d1 execute pkkm-saas-db --local --command "<single-line SQL>"
-- Apply remotely: npx wrangler d1 execute pkkm-saas-db --remote --file=<saved.sql>
-- Parameterized SQL template:
--   INSERT INTO super_admins (id, username, display_name, password_salt, password_hash, session_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?);
--   params: ${JSON.stringify([id, username, displayName, salt, hash, now, now])}
INSERT INTO super_admins (id, username, display_name, password_salt, password_hash, session_version, created_at, updated_at)
VALUES (${sqlString(id)}, ${sqlString(username)}, ${sqlString(displayName)}, ${sqlString(salt)}, ${sqlString(hash)}, 1, ${sqlString(now)}, ${sqlString(now)});
`;
  process.stdout.write(sql);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err.message}\n`);
  process.exit(1);
});
