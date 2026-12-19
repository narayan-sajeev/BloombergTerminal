// Unit tests for src/lib/analytics.js. Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../src/lib/analytics.js';

const close = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (±${tol})`);

function bars(n = 600, seed = 1) {
  let x = seed, p = 100;
  const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  const out = [];
  for (let i = 0; i < n; i++) {
    p *= 1 + (rnd() - 0.49) * 0.03;
    const d = new Date(Date.UTC(2020, 0, 1) + i * 864e5).toISOString().slice(0, 10);
    out.push({ t: d, o: p, h: p, l: p, c: p, v: 1 });
  }
  return out;
}

test('calendar returns chain correctly', () => {
  const b = [{ t: '2024-01-02', c: 100 }, { t: '2024-12-31', c: 110 }, { t: '2025-06-30', c: 121 }];
  const cr = A.calendarReturns(b);
  close(cr[0].ret, 10); close(cr[1].ret, 10); assert.equal(cr[1].ytd, true);
});

import { parse } from '../src/lib/commands.js';
test('command parser', () => {
  assert.deepEqual(parse('gp msft 2y').syms, ['MSFT']); assert.equal(parse('gp msft 2y').tf, '2Y');
  assert.equal(parse('AAPL DES').fn, 'DES'); assert.deepEqual(parse('AAPL US EQUITY DES').syms, ['AAPL']);
  assert.equal(parse('nvda').fn, 'TICKER'); assert.equal(parse('1y').fn, null);
  assert.equal(parse('movers').fn, 'MOVERS'); assert.equal(parse('yield curve').fn, 'YCRV'); assert.deepEqual(parse('aapl chart').syms, ['AAPL']);
  assert.equal(parse('aapl chart').fn, 'GP'); assert.equal(parse('BT SPY').fn, null);
  assert.deepEqual(parse('gp spx dxy').syms, ['^GSPC', 'DX-Y.NYB']);
  assert.equal(parse('ANR AAPL').fn, 'ANR'); assert.equal(parse('EE US').fn, 'TICKER'); assert.deepEqual(parse('EE US').syms, ['EE']);
  assert.equal(parse('ycrv').fn, 'YCRV'); assert.equal(parse('ALRT AAPL').fn, null);
});

// ---------------------------------------------------------------- long-horizon performance
import { trailingReturns, monthlyReturns, riskStats, rollingReturns, holdingsOverlap, yearlyReturns, rebase, idxAtOrBefore } from '../src/lib/analytics.js';

const monthlySeries = (start, n, g) => {
  const out = []; let v = 100;
  for (let i = 0; i < n; i++) { const d = new Date(Date.UTC(start, i + 1, 0)); out.push({ t: d.toISOString().slice(0, 10), v }); v *= 1 + g(i); }
  return out;
};

test('trailing returns: exact horizons, annualization, missing history', () => {
  const s = monthlySeries(2010, 12 * 10 + 1, () => 0.01); // 10 years of +1%/month month-ends
  const tr = trailingReturns(s);
  assert.ok(Math.abs(tr['1Y'].ret - (1.01 ** 12 - 1)) < 1e-9);
  assert.ok(Math.abs(tr['5Y'].ann - (1.01 ** 12 - 1)) < 1e-9);
  assert.equal(tr['15Y'], null);
  assert.ok(Math.abs(tr.SI.ann - (1.01 ** 12 - 1)) < 1e-3);
  assert.equal(idxAtOrBefore(s, '2000-01-01'), -1);
});

test('risk stats: beta, capture and tracking error against a benchmark', () => {
  const b = monthlySeries(2015, 61, (i) => (i % 2 ? 0.03 : -0.02));
  const f2 = monthlySeries(2015, 61, (i) => 2 * (i % 2 ? 0.03 : -0.02)); // 2x leverage of the benchmark
  const rs = riskStats(monthlyReturns(f2), monthlyReturns(b));
  assert.ok(Math.abs(rs.beta - 2) < 1e-9 && Math.abs(rs.corr - 1) < 1e-9);
  assert.ok(rs.upCap > 1.9 && rs.downCap > 1.9);
  const same = riskStats(monthlyReturns(b), monthlyReturns(b));
  assert.ok(Math.abs(same.te) < 1e-12 && Math.abs(same.alpha) < 1e-12 && Math.abs(same.upCap - 1) < 1e-12);
  assert.ok(same.mdd < 0 && same.pctPos === 0.5);
});

test('rolling returns, yearly returns, rebase, overlap', () => {
  const s = monthlySeries(2010, 61, () => 0.01);
  const r = rollingReturns(s, 3);
  assert.equal(r.length, 61 - 36);
  assert.ok(Math.abs(r[0].v - (1.01 ** 12 - 1)) < 1e-9);
  const y = yearlyReturns(s);
  assert.ok(Math.abs(y[1].ret - (1.01 ** 12 - 1)) < 1e-9);
  assert.equal(rebase(s, '2012-06-15', 1e4)[0].v, 1e4);
  const o = holdingsOverlap([{ sym: 'A', w: 0.1 }, { sym: 'B', w: 0.05 }], [{ sym: 'A', w: 0.07 }, { sym: 'C', w: 0.2 }]);
  assert.ok(Math.abs(o.w - 0.07) < 1e-12 && o.n === 1);
});

// ---------------------------------------------------------------- economic release calendar
import { upcoming, nextFor, time12, whenLabel } from '../src/lib/calendar.js';
test('release calendar helpers: future events only, series mapping, labels', () => {
  const list = [
    { date: '2000-01-07', time: '08:30', kind: 'JOBS' },
    { date: '2099-01-08', time: '08:30', kind: 'JOBS', ref: 'Dec' },
    { date: '2099-01-13', time: '08:30', kind: 'CPI', ref: 'Dec' },
    { date: '2099-01-27', time: '14:00', kind: 'FOMC' },
  ];
  assert.deepEqual(upcoming(5, 1e6, list).map((e) => e.kind), ['JOBS', 'CPI', 'FOMC']); // the past one is dropped
  assert.equal(nextFor('CPILFESL', list).date, '2099-01-13');
  assert.equal(nextFor('UNRATE', list).kind, 'JOBS');
  assert.equal(nextFor('DFF', list).kind, 'FOMC');
  assert.equal(nextFor('T10Y2Y', list), null); // daily market series have no scheduled release
  assert.equal(time12('14:00'), '2:00 PM'); assert.equal(time12('08:30'), '8:30 AM');
  assert.equal(whenLabel(0), 'TODAY'); assert.equal(whenLabel(1), 'TOMORROW'); assert.equal(whenLabel(9), 'IN 9 DAYS');
});

test('risk stats never assume a risk-free rate: unknown rate leaves the rate-based ratios out', async () => {
  const { riskStats } = await import('../src/lib/analytics.js');
  const f = Array.from({ length: 24 }, (_, i) => ({ m: `2025-${String(i % 12 + 1).padStart(2, '0')}-${i}`, r: (i % 3 - 1) * 0.02 + 0.005 }));
  const known = riskStats(f, f, 0.04), unknown = riskStats(f, f, null);
  assert.ok(Number.isFinite(known.sharpe) && Number.isFinite(known.sortino));
  assert.equal(unknown.sharpe, null); assert.equal(unknown.sortino, null); assert.equal(unknown.downDev, null); assert.equal(unknown.alpha, null);
  assert.ok(Number.isFinite(unknown.vol) && Number.isFinite(unknown.ann)); // rate-free stats still computed
});

test('market session uses Yahoo\'s real hours: holidays closed, half days shorter', async () => {
  const { sessionInfo, setMarketHours } = await import('../src/lib/format.js');
  const at = (iso) => new Date(iso);
  // Christmas Eve 2026, early close 13:00 ET (14:30-18:00 UTC)
  setMarketHours({ start: Date.parse('2026-12-24T14:30:00Z') / 1000, end: Date.parse('2026-12-24T18:00:00Z') / 1000 });
  let s = sessionInfo(at('2026-12-24T16:00:00Z'));
  assert.equal(s.open, true); assert.equal(s.len, 210); assert.equal(s.elapsed, 90);
  s = sessionInfo(at('2026-12-24T19:00:00Z')); // 2 pm ET, after the early close
  assert.equal(s.open, false); assert.equal(s.todayBar, true);
  // Christmas Day: Yahoo's current period is the next session (Dec 28), so the market reads closed
  setMarketHours({ start: Date.parse('2026-12-28T14:30:00Z') / 1000, end: Date.parse('2026-12-28T21:00:00Z') / 1000 });
  s = sessionInfo(at('2026-12-25T16:00:00Z'));
  assert.equal(s.open, false); assert.equal(s.todayBar, false); assert.ok(s.next);
  // a Saturday, with Yahoo still showing Friday's session: closed, and no 'next session' in the past
  setMarketHours({ start: Date.parse('2026-12-18T14:30:00Z') / 1000, end: Date.parse('2026-12-18T21:00:00Z') / 1000 });
  s = sessionInfo(at('2026-12-19T16:00:00Z'));
  assert.equal(s.open, false); assert.equal(s.next, null);
  setMarketHours(null);
  s = sessionInfo(at('2026-12-25T16:00:00Z')); // no data: the weekday rule (wrongly open on a holiday, as before)
  assert.equal(s.len, 390);
});
