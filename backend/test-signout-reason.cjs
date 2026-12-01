/* Why a 401 happened (run: node test-signout-reason.cjs — needs the API on :5001).
   Two things the UI got wrong: every ended session blamed an administrator even when
   it was the user's own second sign-in, and EVERY 401 signed the user out — including
   a mistyped password, which threw away their work and hid the real message.
   Uses a throwaway user and deletes it. */
const BASE = process.env.BASE || 'http://localhost:5001';
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { query, pool } = require('./src/db');

let fails = 0;
const ok = (name, pass, detail = '') => {
  if (!pass) fails++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const call = async (method, path, token, body) => {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const PW = 'Zz!' + Math.random().toString(36).slice(2, 10);
const login = () => call('POST', '/api/auth/login', null, { username: 'zz_test_signout', password: PW });

(async () => {
  let userId = null;
  try {
    await query('DELETE FROM app_users WHERE username=?', ['zz_test_signout']);
    const r = await query(
      `INSERT INTO app_users (username, display_name, role, active, password_hash, must_change_password)
       VALUES (?,?,?,1,?,0)`, ['zz_test_signout', 'ZZ Test Signout', 'Staff', await bcrypt.hash(PW, 10)]);
    userId = r.insertId;

    const sec = await query("SELECT v FROM app_settings WHERE k='security'");
    const single = sec.length ? (JSON.parse(sec[0].v).singleSession !== false) : true;
    console.log(`(single session is ${single ? 'ON' : 'OFF'} on this server)`);

    const first = await login();
    ok('first sign-in works', first.status === 200, first.body.error || '');

    const me1 = await call('GET', '/api/auth/me', first.body.token);
    ok('that token works straight away', me1.status === 200, me1.body.error || '');

    if (single) {
      await new Promise((r2) => setTimeout(r2, 1100)); // a later second, so iat moves
      const second = await login();
      ok('signing in again works', second.status === 200, second.body.error || '');

      const old = await call('GET', '/api/auth/me', first.body.token);
      ok('the first session is now dead', old.status === 401, `${old.status}`);
      ok('it blames the other device, not an administrator',
        old.body.code === 'other-device', `${old.body.code}: ${old.body.error}`);
      ok('the message says what actually happened',
        /another device/i.test(old.body.error || '') && !/administrator/i.test(old.body.error || ''),
        old.body.error || '');

      const fresh = await call('GET', '/api/auth/me', second.body.token);
      ok('the newest session still works', fresh.status === 200, fresh.body.error || '');
    }

    // an admin force-logout must still read as an admin action — and the giveaway is
    // the recorded reason, not the clock: this one lands in the SAME second as the
    // login that preceded it, which any time-based guess would call 'other-device'.
    const live = await login();
    await query(
      `UPDATE app_users SET sessions_invalid_before = DATE_ADD(NOW(), INTERVAL 1 SECOND),
                            sessions_invalid_reason = 'admin' WHERE id=?`, [userId]);
    await new Promise((r2) => setTimeout(r2, 9000)); // outlast the 8s guard cache
    const killed = await call('GET', '/api/auth/me', live.body.token);
    ok('an admin force-logout is still reported as one',
      killed.status === 401 && killed.body.code === 'admin-logout', `${killed.body.code}: ${killed.body.error}`);
    ok('its message names the administrator',
      /administrator/i.test(killed.body.error || ''), killed.body.error || '');

    // a 401 that is NOT a dead session must not carry a sign-out code
    const bad = await call('POST', '/api/auth/login', null, { username: 'zz_test_signout', password: 'wrong' });
    ok('a wrong password is a 401 with no sign-out code',
      bad.status === 401 && !bad.body.code, `${bad.status} code=${bad.body.code}`);

    const noToken = await call('GET', '/api/auth/me', null);
    ok('a missing token is labelled', noToken.status === 401 && noToken.body.code === 'no-token', `${noToken.body.code}`);

    const junk = await call('GET', '/api/auth/me', 'not.a.jwt');
    ok('a junk token reads as timed out', junk.status === 401 && junk.body.code === 'expired', `${junk.body.code}`);
  } finally {
    if (userId) {
      await query('DELETE FROM app_sessions WHERE user_id=?', [userId]);
      await query('DELETE FROM app_login_audit WHERE user_id=?', [userId]).catch(() => {});
      await query('DELETE FROM app_users WHERE id=?', [userId]);
      console.log(`cleaned up user ${userId}`);
    }
    await pool.end();
  }
  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
