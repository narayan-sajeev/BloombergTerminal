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

test('Black-Scholes matches textbook values (S=K=100, T=1, r=5%, σ=20%)', () => {
  const c = A.bsm(100, 100, 1, 0.05, 0, 0.2, true), p = A.bsm(100, 100, 1, 0.05, 0, 0.2, false);
  close(c.price, 10.4506, 1e-3); close(p.price, 5.5735, 1e-3);
  close(c.delta, 0.6368, 1e-3); close(c.gamma, 0.018762, 1e-5);
  close(c.vega, 0.37524, 1e-4); close(c.theta, -6.414 / 365, 1e-4);
  close(c.price - p.price, 100 - 100 * Math.exp(-0.05), 1e-6); // put-call parity
});

test('Black-Scholes rejects invalid inputs', () => {
  assert.equal(A.bsm(100, 100, 0, 0.05, 0, 0.2, true), null);
  assert.equal(A.bsm(100, 100, 1, 0.05, 0, 0, true), null);
});

test('indicators: SMA, RSI bounds, Bollinger width', () => {
  assert.deepEqual(A.sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  const r = A.rsi(bars().map((b) => b.c), 14).filter((x) => x != null);
  assert.ok(r.every((x) => x >= 0 && x <= 100));
  const flat = A.bollinger(new Array(30).fill(10), 20, 2);
  assert.equal(flat.up[29], 10); assert.equal(flat.lo[29], 10);
});

test('backtest has no look-ahead: a future-only shock does not change earlier equity', () => {
  const b = bars(500), shocked = b.map((x, i) => (i === 499 ? { ...x, c: x.c * 1.5 } : x));
  const r1 = A.backtest(b, 'SMA', { fast: 10, slow: 50 }, 0), r2 = A.backtest(shocked, 'SMA', { fast: 10, slow: 50 }, 0);
  assert.deepEqual(r1.cumS.slice(0, -1), r2.cumS.slice(0, -1));
});

test('buy-and-hold total return equals price change over the test window', () => {
  const b = bars(400), r = A.backtest(b, 'MACD', A.defaultParams('MACD'), 0);
  const start = b.findIndex((x) => x.t === r.from);
  close(r.B.tot, (b[399].c / b[start].c - 1) * 100, 1e-6);
});

test('trading costs reduce strategy returns', () => {
  const b = bars(800), p = { fast: 5, slow: 20 };
  assert.ok(A.backtest(b, 'SMA', p, 0.001).S.tot < A.backtest(b, 'SMA', p, 0).S.tot);
});

test('parameter validation', () => {
  assert.throws(() => A.validateParams('SMA', { fast: 200, slow: 50 }));
  assert.throws(() => A.validateParams('RSI', { n: 14, lo: 70, hi: 30 }));
  assert.doesNotThrow(() => A.validateParams('MACD', A.defaultParams('MACD')));
});

test('max pain and ATM IV', () => {
  const rows = [90, 100, 110].map((K) => ({ K, c: { oi: K === 110 ? 1000 : 10, iv: 20 }, p: { oi: K === 90 ? 1000 : 10, iv: 30 } }));
  assert.equal(A.maxPain(rows), 100);
  close(A.atmIV(rows, 105), 25, 1e-9);
});

test('portfolio risk: contributions sum to 1, benchmark beta to itself is 1', () => {
  const b1 = A.simpleReturns(bars(300, 3).map((x) => x.c)), b2 = A.simpleReturns(bars(300, 7).map((x) => x.c));
  const dates = bars(300).map((x) => x.t);
  const r = A.portfolioRisk({ syms: ['A', 'B'], values: [600, 400], R: [b1, b2], bench: b1, dates });
  close(r.holdings.reduce((a, h) => a + h.contrib, 0), 1, 1e-9);
  close(r.holdings[0].beta, 1, 1e-9);
  assert.ok(r.var95 > 0 && r.cvar95 >= r.var95);
});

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
  const bt = parse('BT SPY SMA 20 100'); assert.equal(bt.strat, 'SMA'); assert.deepEqual(bt.nums, [20, 100]); assert.deepEqual(bt.syms, ['SPY']);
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
