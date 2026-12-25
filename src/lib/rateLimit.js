export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const IP_USER_MAX_ATTEMPTS = 10;
export const IP_USER_LOCK_MS = 60 * 1000;
export const IP_MAX_ATTEMPTS = 30;
export const IP_LOCK_MS = 120 * 1000;
export const ACCT_DELAY_THRESHOLD = 30;
export const ACCT_DELAY_MIN_MS = 500;
export const ACCT_DELAY_MAX_MS = 1500;
const ACCT_DELAY_STEP_MS = 100;

function normalizeRateKeys(ipHash, scope, username) {
  const ip = String(ipHash ?? "").trim();
  const sc = String(scope ?? "").trim();
  const user = String(username ?? "").trim().toLowerCase();
  return {
    ipUserKey: `ip_user:${ip}:${sc}:${user}`,
    ipKey: `ip:${ip}:${sc}`,
    acctKey: `acct:${sc}:${user}`,
  };
}

function computeProgressiveDelayMs(attempts) {
  if (attempts <= ACCT_DELAY_THRESHOLD) return 0;
  const over = attempts - ACCT_DELAY_THRESHOLD;
  return Math.min(ACCT_DELAY_MAX_MS, ACCT_DELAY_MIN_MS + (over - 1) * ACCT_DELAY_STEP_MS);
}

/**
 * Checks the three login rate-limit buckets without sleeping internally.
 * Returns { allowed, retryAfterSec, delayMs }.
 */
export async function checkLoginAllowed(db, ipHash, scope, username, nowMs = Date.now()) {
  const { ipUserKey, ipKey, acctKey } = normalizeRateKeys(ipHash, scope, username);
  const { results } = await db
    .prepare(
      `SELECT rate_key, attempts, window_started_at, locked_until
       FROM login_rate_limits
       WHERE rate_key IN (?, ?, ?)`
    )
    .bind(ipUserKey, ipKey, acctKey)
    .all();

  const rows = new Map();
  for (const row of results || []) {
    rows.set(row.rate_key, row);
  }

  let maxLockRemainingMs = 0;
  for (const lockKey of [ipUserKey, ipKey]) {
    const row = rows.get(lockKey);
    if (!row) continue;
    const remainingMs = Number(row.locked_until || 0) - nowMs;
    if (remainingMs > maxLockRemainingMs) {
      maxLockRemainingMs = remainingMs;
    }
  }
  if (maxLockRemainingMs > 0) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil(maxLockRemainingMs / 1000)),
      delayMs: 0,
    };
  }

  // Distributed guessing bucket never hard-locks legitimate users; apply bounded delay only.
  let delayMs = 0;
  const acctRow = rows.get(acctKey);
  if (acctRow && nowMs - Number(acctRow.window_started_at || 0) < RATE_LIMIT_WINDOW_MS) {
    delayMs = computeProgressiveDelayMs(Number(acctRow.attempts || 0));
  }

  return {
    allowed: true,
    retryAfterSec: 0,
    delayMs,
  };
}

function buildLockingUpsert(db, key, nowMs, maxAttempts, lockMs, windowMs = RATE_LIMIT_WINDOW_MS) {
  const initialLockedUntil = maxAttempts <= 1 ? nowMs + lockMs : 0;
  return db
    .prepare(
      `INSERT INTO login_rate_limits (rate_key, attempts, window_started_at, locked_until)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(rate_key) DO UPDATE SET
         attempts = CASE
           WHEN (? - login_rate_limits.window_started_at) >= ? THEN 1
           ELSE login_rate_limits.attempts + 1
         END,
         window_started_at = CASE
           WHEN (? - login_rate_limits.window_started_at) >= ? THEN ?
           ELSE login_rate_limits.window_started_at
         END,
         locked_until = CASE
           WHEN (? - login_rate_limits.window_started_at) >= ? THEN
             CASE WHEN login_rate_limits.locked_until > ? THEN login_rate_limits.locked_until ELSE ? END
           WHEN (login_rate_limits.attempts + 1) >= ? THEN ?
           ELSE login_rate_limits.locked_until
         END`
    )
    .bind(
      key,
      nowMs,
      initialLockedUntil,
      nowMs,
      windowMs,
      nowMs,
      windowMs,
      nowMs,
      nowMs,
      windowMs,
      nowMs,
      initialLockedUntil,
      maxAttempts,
      nowMs + lockMs
    );
}

function buildDelayOnlyUpsert(db, key, nowMs) {
  return db
    .prepare(
      `INSERT INTO login_rate_limits (rate_key, attempts, window_started_at, locked_until)
       VALUES (?, 1, ?, 0)
       ON CONFLICT(rate_key) DO UPDATE SET
         attempts = CASE
           WHEN (? - login_rate_limits.window_started_at) >= ? THEN 1
           ELSE login_rate_limits.attempts + 1
         END,
         window_started_at = CASE
           WHEN (? - login_rate_limits.window_started_at) >= ? THEN ?
           ELSE login_rate_limits.window_started_at
         END,
         locked_until = 0`
    )
    .bind(key, nowMs, nowMs, RATE_LIMIT_WINDOW_MS, nowMs, RATE_LIMIT_WINDOW_MS, nowMs);
}

/**
 * Atomically increments all three login failure buckets in a single D1 batch.
 */
export async function recordLoginFailure(db, ipHash, scope, username, nowMs = Date.now()) {
  const { ipUserKey, ipKey, acctKey } = normalizeRateKeys(ipHash, scope, username);
  await db.batch([
    buildLockingUpsert(db, ipUserKey, nowMs, IP_USER_MAX_ATTEMPTS, IP_USER_LOCK_MS),
    buildLockingUpsert(db, ipKey, nowMs, IP_MAX_ATTEMPTS, IP_LOCK_MS),
    buildDelayOnlyUpsert(db, acctKey, nowMs),
  ]);
}

/**
 * Clears the ip_user bucket after a successful login without erasing aggregate IP or account telemetry.
 */
export async function clearLoginFailures(db, ipHash, scope, username) {
  const { ipUserKey } = normalizeRateKeys(ipHash, scope, username);
  await db
    .prepare("DELETE FROM login_rate_limits WHERE rate_key = ?")
    .bind(ipUserKey)
    .run();
}

/**
 * Checks and consumes a general action rate-limit bucket backed by login_rate_limits.
 * Allows `maxAttempts` calls within `windowMs`; subsequent calls return allowed=false with retryAfterSec.
 */
export async function checkAndConsumeActionLimit(
  db,
  rateKey,
  { maxAttempts = 10, windowMs = 60_000, lockMs = 60_000 } = {},
  nowMs = Date.now()
) {
  const key = String(rateKey ?? "").trim();
  const row = await db
    .prepare(
      `SELECT attempts, window_started_at, locked_until
       FROM login_rate_limits
       WHERE rate_key = ?`
    )
    .bind(key)
    .first();

  if (row && Number(row.locked_until || 0) > nowMs) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((Number(row.locked_until) - nowMs) / 1000)),
    };
  }

  if (
    row &&
    nowMs - Number(row.window_started_at || 0) < windowMs &&
    Number(row.attempts || 0) >= maxAttempts
  ) {
    await db
      .prepare("UPDATE login_rate_limits SET locked_until = ? WHERE rate_key = ?")
      .bind(nowMs + lockMs, key)
      .run();
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil(lockMs / 1000)),
    };
  }

  await buildLockingUpsert(db, key, nowMs, maxAttempts, lockMs, windowMs).run();
  return { allowed: true, retryAfterSec: 0 };
}
