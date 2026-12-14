// Deterministic simulated market, used only when the local data server isn't running.
// Every series is seeded by its symbol, so the same ticker gives the same history on the same day.
import { mean, std, bsm, atmIV, maxPain } from './analytics.js';
import { nyParts, sessionInfo } from './format.js';
import { SECTOR_PROFILE } from './universe.js';

export function xmur3(s) {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return (h ^= h >>> 16) >>> 0; };
}
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const rng = (s) => mulberry32(xmur3(s)());
export function gauss(r) { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

// Business-day grid covering the last ten years, ending today (or the last completed session).
const NY0 = nyParts();
export const DATES = (() => {
  const out = [];
  let end = Date.UTC(NY0.y, NY0.m - 1, NY0.d);
  if (!sessionInfo().todayBar) end -= 864e5;
  for (let t = Date.UTC(NY0.y - 10, NY0.m - 1, NY0.d); t <= end; t += 864e5) {
    const wd = new Date(t).getUTCDay();
    if (wd > 0 && wd < 6) out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
})();
const ND = DATES.length;

// A common market factor with volatility clustering (GARCH(1,1)) and two stress regimes.
const MKT = (() => {
  const r = rng('MKT-FACTOR'), a = new Float64Array(ND);
  let v = 1e-4, prev = 0;
  for (let i = 0; i < ND; i++) {
    const d = DATES[i];
    v = Math.min(2e-6 + 0.08 * prev * prev + 0.9 * v, 9e-4);
    let mu = 0.00025, s = Math.sqrt(v);
    if (d >= '2020-02-21' && d <= '2020-03-23') { mu = -0.011; s *= 2.6; }
    else if (d > '2020-03-23' && d <= '2020-08-31') { mu = 0.0032; s *= 1.3; }
    else if (d >= '2022-01-03' && d <= '2022-10-14') { mu = -0.0011; s *= 1.2; }
    const z = gauss(r);
    a[i] = mu + s * z; prev = Math.sqrt(v) * z;
  }
  return a;
})();
const SECF = {};
function sectorFactor(sec) {
  if (SECF[sec]) return SECF[sec];
  const r = rng('SEC:' + sec), a = new Float64Array(ND);
  for (let i = 0; i < ND; i++) a[i] = 0.007 * gauss(r);
  return (SECF[sec] = a);
}

/** Daily OHLCV bars for one instrument, anchored so the last close equals meta.px. */
export function simDaily(sym, m) {
  const r = rng('PX:' + sym), tv = m.vol / Math.sqrt(252), b = m.beta ?? 1;
  const sec = m.sector ? sectorFactor(m.sector) : null, sl = sec ? 0.5 : 0;
  const idio = Math.sqrt(Math.max(tv * tv - b * b * 1e-4 - sl * sl * 4.9e-5, (0.3 * tv) ** 2));
  const alpha = ((m.mu ?? 0.07) - b * 0.06) / 252;
  const lp = new Float64Array(ND);
  let x = 0;
  for (let i = 0; i < ND; i++) { x += alpha + b * MKT[i] + (sec ? sl * sec[i] : 0) + idio * gauss(r); lp[i] = x; }
  const shift = Math.log(m.px) - lp[ND - 1], out = new Array(ND), bv = m.avgVol || 0;
  let pc = Math.exp(lp[0] + shift) * 0.998;
  for (let i = 0; i < ND; i++) {
    const c = Math.exp(lp[i] + shift), o = pc * Math.exp(0.22 * tv * gauss(r));
    const h = Math.max(o, c) * Math.exp(Math.abs(gauss(r)) * 0.45 * tv), l = Math.min(o, c) * Math.exp(-Math.abs(gauss(r)) * 0.45 * tv);
    const v = bv ? Math.round(bv * Math.exp(0.3 * gauss(r)) * (1 + (0.6 * Math.abs(Math.log(c / pc))) / tv)) : 0;
    out[i] = { t: DATES[i], o, h, l, c, v };
    pc = c;
  }
  return out;
}

/** Intraday bars from a seeded Brownian bridge between the day's open and (live) close. */
export function simIntraday(bar, count, perDay, sym) {
  const r = rng('ID:' + sym + bar.t), lo = Math.log(bar.o), lc = Math.log(bar.c);
  const sig = Math.max(Math.log(bar.h / bar.l), 1e-4) / (2.2 * Math.sqrt(perDay));
  const w = [0];
  for (let i = 1; i <= count; i++) w.push(w[i - 1] + gauss(r));
  const path = w.map((x, i) => lo + ((lc - lo) * i) / count + sig * (x - (i / count) * w[count]));
  const mpb = 390 / perDay, wts = [];
  for (let k = 0; k < perDay; k++) { const z = (k / (perDay - 1 || 1) - 0.5) * 2; wts.push(1 + 1.6 * z * z); }
  const sw = wts.reduce((a, x) => a + x, 0), out = [];
  for (let k = 0; k < count; k++) {
    const o = Math.exp(path[k]), c = Math.exp(path[k + 1]), mins = 570 + k * mpb;
    const hm = String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(Math.round(mins % 60)).padStart(2, '0');
    out.push({ t: bar.t + ' ' + hm, lbl: hm, o, c, h: Math.max(o, c) * Math.exp(Math.abs(gauss(r)) * sig * 0.35),
      l: Math.min(o, c) * Math.exp(-Math.abs(gauss(r)) * sig * 0.35), v: Math.round((bar.v * wts[k]) / sw * Math.exp(0.25 * gauss(r))) });
  }
  return out;
}

/** Simulated annual statements in the same shape the server returns from SEC data. */
export function simFin(sym, m) {
  const [ps, gm0, om0, g0, dy] = SECTOR_PROFILE[m.sector] || [3, 0.45, 0.18, 0.06, 0.015];
  const r = rng('FIN:' + sym), Y = NY0.y - 1, years = [Y - 4, Y - 3, Y - 2, Y - 1, Y], n = 5;
  const mcap = m.mcap || 5e10, rev = new Array(n);
  rev[n - 1] = mcap / (ps * (0.7 + 0.6 * r()));
  for (let i = n - 1; i > 0; i--) rev[i - 1] = rev[i] / (1 + Math.max(-0.3, g0 + 0.05 * gauss(r)));
  const at = (f) => years.map((_, i) => f(i));
  const gm = at(() => Math.min(0.9, Math.max(0.08, gm0 + 0.02 * gauss(r))));
  const om = at((i) => Math.min(gm[i] - 0.03, om0 + 0.02 * gauss(r)));
  const gp = at((i) => rev[i] * gm[i]), opi = at((i) => rev[i] * om[i]), cogs = at((i) => rev[i] - gp[i]);
  const rd = at((i) => Math.min(rev[i] * 0.08, (gp[i] - opi[i]) * 0.5)), sga = at((i) => gp[i] - opi[i] - rd[i]);
  const ltd = at((i) => rev[i] * (0.25 + 0.2 * r())), intr = at((i) => ltd[i] * 0.04);
  const pre = at((i) => opi[i] - intr[i]), tax = at((i) => Math.max(0, pre[i] * 0.17)), ni = at((i) => pre[i] - tax[i]);
  const shs = at((i) => (mcap / m.px) * (1 + 0.012 * (n - 1 - i))), eps = at((i) => ni[i] / shs[i]);
  const cash = at((i) => rev[i] * (0.1 + 0.2 * r())), tca = at((i) => cash[i] + rev[i] * 0.2);
  const ta = at((i) => tca[i] + rev[i] * 0.9), cl = at((i) => rev[i] * 0.22), tl = at((i) => cl[i] + ltd[i] + rev[i] * 0.08);
  const eq = at((i) => ta[i] - tl[i]), da = at((i) => rev[i] * 0.045), sbc = at((i) => rev[i] * 0.02);
  const cfo = at((i) => ni[i] + da[i] + sbc[i] + rev[i] * 0.01 * gauss(r)), capex = at((i) => rev[i] * 0.06);
  const fcf = at((i) => cfo[i] - capex[i]), div = at((i) => mcap * dy * Math.pow(1 + g0 * 0.5, i - n + 1));
  const buy = at((i) => Math.max(0, (fcf[i] - div[i]) * (0.3 + 0.4 * r())));
  const R = (lbl, vals, kind = '$', key = 0, k = null) => [lbl, vals, kind, key, k];
  const ratio = (a, b) => a.map((x, i) => x / b[i]);
  const L = (a) => a[n - 1];
  return {
    sym, simulated: true, years: years.map((y) => 'FY' + y), ends: years.map((y) => `${y}-12-31`),
    income: [R('Revenue', rev, '$', 1, 'rev'), R('Cost of Revenue', cogs), R('Gross Profit', gp, '$', 1, 'gp'), R('Research & Development', rd),
      R('SG&A', sga), R('Operating Income', opi, '$', 1, 'opi'), R('Interest Expense', intr), R('Pretax Income', pre), R('Income Tax', tax),
      R('Net Income', ni, '$', 1, 'ni'), R('Diluted EPS', eps, 'eps', 1, 'eps'), R('Diluted Shares', shs, 'sh'),
      R('Gross Margin', gm, 'pct'), R('Operating Margin', om, 'pct'), R('Net Margin', ratio(ni, rev), 'pct')],
    balance: [R('Cash & Equivalents', cash), R('Total Current Assets', tca, '$', 1), R('Total Assets', ta, '$', 1), R('Current Liabilities', cl),
      R('Long-Term Debt', ltd), R('Total Liabilities', tl, '$', 1), ["Shareholders' Equity", eq, '$', 1, null],
      R('Net Debt', ltd.map((x, i) => x - cash[i])), R('Debt / Equity', ratio(ltd, eq), 'x'), R('Current Ratio', ratio(tca, cl), 'x')],
    cashflow: [R('Net Income', ni), R('Depreciation & Amort.', da), R('Stock-Based Comp.', sbc), R('Cash from Operations', cfo, '$', 1, 'cfo'),
      R('Capital Expenditure', capex.map((x) => -x), '$', 0, 'capex'), R('Free Cash Flow', fcf, '$', 1, 'fcf'),
      R('Dividends Paid', div.map((x) => -x), '$', 0, 'div'), R('Share Repurchases', buy.map((x) => -x), '$', 0, 'buy'), R('FCF Margin', ratio(fcf, rev), 'pct')],
    ttm: { rev: L(rev), gp: L(gp), opi: L(opi), ni: L(ni), eps: L(eps), da: L(da), cfo: L(cfo), capex: L(capex), div: L(div), fcf: L(fcf), asOf: `${Y}-12-31` },
    balanceLatest: { cash: L(cash), ltd: L(ltd), eq: L(eq), ta: L(ta), tl: L(tl) }, balanceAsOf: `${Y}-12-31`,
    sharesOut: L(shs), asOf: null, source: 'Simulated', profile: null,
  };
}

/** Modeled option chains around spot S (Black-Scholes on a skewed vol smile). */
export function simChain(sym, S, vol, r) {
  const base = Date.UTC(NY0.y, NY0.m - 1, NY0.d), exps = [];
  for (let k = 1; k <= 400 && exps.length < 9; k++) {
    const d = new Date(base + k * 864e5);
    if (d.getUTCDay() !== 5) continue;
    const dd = d.getUTCDate(), monthly = dd >= 15 && dd <= 21;
    if (k <= 28 || monthly) exps.push({ ds: d.toISOString().slice(0, 10), days: k, monthly });
  }
  const step = S < 25 ? 0.5 : S < 100 ? 1 : S < 250 ? 2.5 : S < 600 ? 5 : S < 1500 ? 10 : S < 5000 ? 25 : S < 20000 ? 50 : 250;
  const atm = Math.round(S / step) * step, iv0 = vol * (0.92 + 0.16 * rng('IV:' + sym)());
  return exps.map((ex) => {
    const T = Math.max(ex.days, 0.5) / 365, term = 1 + 0.06 * (Math.sqrt(T) - 0.35), R = rng('OI:' + sym + ex.ds), rows = [];
    for (let k = -20; k <= 20; k++) {
      const K = +(atm + k * step).toFixed(2);
      if (K <= 0) continue;
      const mny = Math.log(K / S), iv = Math.max(0.05, iv0 * term * (1 - 0.9 * mny + 2.2 * mny * mny));
      const side = (call) => {
        const g = bsm(S, K, T, r, 0, iv, call), sp = Math.max(0.01, g.price * 0.025 + 0.02);
        const w = Math.exp(-((mny / (0.07 * Math.sqrt(T / 0.08 + 1))) ** 2));
        const oi = Math.round(4000 * (0.15 + w) * (0.4 + R()) * (call ? 1 : 0.85));
        return { bid: Math.max(0, g.price - sp / 2), ask: g.price + sp / 2, last: Math.max(0.01, g.price * (1 + 0.03 * gauss(R))),
          iv: iv * 100, vol: Math.round(oi * (0.05 + 0.3 * R()) * w), oi, d: g.delta, g: g.gamma, t: g.theta, v: g.vega };
      };
      rows.push({ K, c: side(true), p: side(false) });
    }
    const tot = (s, f) => rows.reduce((a, x) => a + (x[s][f] || 0), 0);
    return { ...ex, rows, atmIV: atmIV(rows, S), maxPain: maxPain(rows), coi: tot('c', 'oi'), poi: tot('p', 'oi'), cvol: tot('c', 'vol'), pvol: tot('p', 'vol') };
  });
}

/** Modeled Treasury curve [3M, 6M, 2Y, 5Y, 10Y, 30Y] tied to the simulated 10-year yield. */
const OFF0 = [0.2, 0.12, -0.18, -0.17, 0, 0.28], FRONT = [0.65, 0.6, 0.4, 0.15, 0, -0.05];
export function simCurve(tnxBars, daysAgo) {
  const n = tnxBars.length, i = Math.max(0, n - 1 - daysAgo), ten = tnxBars[i].c, r = rng('YC:' + tnxBars[i].t);
  const k = Math.min(daysAgo, 504) / 252;
  return OFF0.map((o, j) => (j === 4 ? ten : ten + o + FRONT[j] * k + 0.025 * gauss(r)));
}

/** Simulated headlines built only from the simulated prices, clearly labelled as such. */
export function simNews(sym, name, bars, bench) {
  const r = rng('NEWS:' + sym + bars[bars.length - 1].t), n = bars.length, c = bars.map((b) => b.c);
  const chg = (c[n - 1] / c[n - 2] - 1) * 100, r5 = (c[n - 1] / c[n - 6] - 1) * 100, b5 = (bench[bench.length - 1].c / bench[bench.length - 6].c - 1) * 100;
  const hi = Math.max(...bars.slice(-252).map((b) => b.h)), vol = std(c.slice(-21).map((x, i, a) => (i ? Math.log(x / a[i - 1]) : 0)).slice(1)) * Math.sqrt(252) * 100;
  const v20 = mean(bars.slice(-22, -2).map((b) => b.v));
  const items = [
    ['MKT DESK', `${name} ${chg >= 0 ? 'rises' : 'falls'} ${Math.abs(chg).toFixed(2)}% to ${c[n - 1].toFixed(2)}`, `Over five sessions it is ${r5 >= 0 ? 'up' : 'down'} ${Math.abs(r5).toFixed(2)}% versus ${b5.toFixed(2)}% for the S&P 500 ETF.`],
    ['TECHNICALS', `${sym} trades ${((c[n - 1] / hi - 1) * 100).toFixed(1)}% from its 52-week high of ${hi.toFixed(2)}`, 'The 52-week high is measured on daily highs over the last 252 sessions.'],
    ['DERIVS', `${sym} 20-day realized volatility at ${vol.toFixed(1)}%`, 'Annualized from daily log returns over the last 20 sessions.'],
  ];
  if (v20) items.push(['MKT DESK', `${sym} prior-session volume ran ${(bars[n - 2].v / v20).toFixed(1)}x its 20-day average`, 'Volume relative to the trailing 20-session mean.']);
  let t = Date.now() - Math.floor(r() * 20) * 60000;
  return items.map(([src, head, body], k) => { const it = { id: sym + k, ts: t, src, head, body: [body], sym }; t -= (20 + Math.floor(r() * 180)) * 60000; return it; });
}
