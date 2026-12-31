/* Timestamp rendering (run: node test-fmt-datetime.mjs).
   The office is in Qatar; the server stores UTC. A timestamp must be shown in the
   region's zone, and a BUSINESS date (invoice/receipt/departure) must never move —
   shifting one changes which day a pilgrim travels. */
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

// stand in for the browser bits api.js touches at import time
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.sessionStorage = globalThis.localStorage;
globalThis.window = { location: { href: '' } };
globalThis.import_meta_env = {};

const { fmtDateTime, fmtDate, fmtDateTimeOr0 } = await import('./src/api.js');
const { setAppTimeZone } = await import('./src/countries.js');

let fails = 0;
const ok = (name, pass, detail = '') => {
  if (!pass) fails++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

setAppTimeZone('Asia/Qatar');

// the real row: REQ-2026-12-0671 was rejected at 09:55:59 UTC
const rejected = '2026-12-31 09:55:59';
ok('a UTC timestamp shows in Qatar time',
  fmtDateTime(rejected) === '31/12/2026 12:55', fmtDateTime(rejected));

// crossing midnight must carry the date forward, not just the clock
ok('late-evening UTC rolls into the next Qatar day',
  fmtDateTime('2026-12-31 22:30:00') === '01/01/2027 01:30', fmtDateTime('2026-12-31 22:30:00'));

// a business date is not an instant: it must print exactly as stored
ok('an invoice date does not move', fmtDate('2026-06-03') === '03/06/2026', fmtDate('2026-06-03'));
ok('a business date stored as midnight does not move',
  fmtDate('2026-06-03 00:00:00') === '03/06/2026', fmtDate('2026-06-03 00:00:00'));
ok('a departure date near midnight keeps its day',
  fmtDate('2026-12-31 00:00:00') === '31/12/2026', fmtDate('2026-12-31 00:00:00'));

// the fallback path: no timestamp yet, so show the business date with a placeholder time
ok('the business-date fallback keeps its day and 00:00',
  fmtDateTimeOr0(null, '2026-06-03 00:00:00') === '03/06/2026 00:00',
  fmtDateTimeOr0(null, '2026-06-03 00:00:00'));
ok('a real timestamp wins over the fallback and is converted',
  fmtDateTimeOr0(rejected, '2026-06-03') === '31/12/2026 12:55',
  fmtDateTimeOr0(rejected, '2026-06-03'));

// values that already state their zone must be left alone
ok('an ISO instant with Z is still correct',
  fmtDateTime('2026-12-31T09:55:59Z') === '31/12/2026 12:55', fmtDateTime('2026-12-31T09:55:59Z'));

// no region chosen → fall back to the viewer's own clock, as before
setAppTimeZone(null);
const local = new Date(Date.UTC(2026, 11, 31, 9, 55, 59));
const expect = `${local.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })} `
  + `${local.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
ok('with no region set it uses the browser clock', fmtDateTime(rejected) === expect, fmtDateTime(rejected));

ok('empty stays a dash', fmtDateTime(null) === '—' && fmtDate('') === '—');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
