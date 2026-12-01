const { query } = require('./db');

/**
 * Force-logout support for stateless JWTs.
 * Each user can have a `sessions_invalid_before` cutoff; any token issued
 * before it is rejected. We cache the cutoffs (refreshed every few seconds)
 * so the per-request check costs nothing in the common case.
 */
let cache = new Map(); // userId -> { cutoff: epoch seconds, reason }
let loadedAt = 0;
const TTL_MS = 8000;

async function refresh() {
  const rows = await query(
    `SELECT id, UNIX_TIMESTAMP(sessions_invalid_before) AS t, sessions_invalid_reason AS why
     FROM app_users WHERE sessions_invalid_before IS NOT NULL`
  ).catch(() => null);
  if (rows) {
    const m = new Map();
    for (const r of rows) {
      // 'admin' for rows written before the reason was recorded: an administrator
      // ending it is the safer thing to tell someone whose session just died.
      if (r.t) m.set(Number(r.id), { cutoff: Number(r.t), reason: r.why || 'admin' });
    }
    cache = m;
  }
  loadedAt = Date.now();
}

async function ensureFresh() {
  if (Date.now() - loadedAt > TTL_MS) await refresh();
}

/** Reflect a force-logout in the cache immediately (don't wait for refresh). */
function markInvalid(userId, cutoffEpochSec, reason = 'admin') {
  cache.set(Number(userId), { cutoff: Number(cutoffEpochSec), reason });
}

function cutoffFor(userId) {
  return cache.get(Number(userId))?.cutoff || 0;
}

/** 'other-device' (their own newer sign-in) or 'admin' (force logout / password reset). */
function reasonFor(userId) {
  return cache.get(Number(userId))?.reason || 'admin';
}

module.exports = { ensureFresh, markInvalid, cutoffFor, reasonFor, refresh };
