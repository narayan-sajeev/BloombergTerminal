// Pure analytics: returns, option math and long-horizon performance.
// No DOM or network access, so everything here is unit-tested in tests/analytics.test.mjs.

export const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

/** Sample standard deviation. */
export function std(a) {
  if (a.length < 2) return 0;
  const m = mean(a);
  let s = 0;
  for (const x of a) s += (x - m) * (x - m);
  return Math.sqrt(s / (a.length - 1));
}

export function pearson(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 3) return NaN;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    sab += x * y; saa += x * x; sbb += y * y;
  }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : NaN;
}

export const beta = (r, m) => { const sm = std(m); return sm ? (pearson(r, m) * std(r)) / sm : NaN; };

export function quantile(sorted, q) {
  if (!sorted.length) return NaN;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

// ---------------------------------------------------------------- returns
export const simpleReturns = (c) => c.slice(1).map((v, i) => v / c[i] - 1);
export const logReturns = (c) => c.slice(1).map((v, i) => Math.log(v / c[i]));

/** Calendar-year returns; the first year is flagged partial when history starts mid-year. */
export function calendarReturns(bars, field = 'c') {
  const out = [];
  let prevClose = null, prevYear = null, first = bars[0];
  for (let i = 0; i < bars.length; i++) {
    const y = bars[i].t.slice(0, 4), next = bars[i + 1];
    if (!next || next.t.slice(0, 4) !== y) {
      const close = bars[i][field] ?? bars[i].c;
      const base = prevClose ?? (first[field] ?? first.c);
      out.push({ year: +y, ret: (close / base - 1) * 100, partial: prevYear == null && first.t.slice(5) > '01-10', ytd: !next });
      prevClose = close; prevYear = y;
    }
  }
  return out;
}

export const cagr = (first, last, years) =>
  first > 0 && last > 0 && years > 0 ? Math.pow(last / first, 1 / years) - 1 : null;

// ---------------------------------------------------------------- options
export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}
export const normPdf = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);

/**
 * Black-Scholes-Merton with continuous dividend yield q.
 * theta is per calendar day; vega is per 1 vol point.
 */
export function bsm(S, K, T, r, q, sigma, call) {
  if (!(S > 0 && K > 0 && T > 0 && sigma > 0)) return null;
  const sq = sigma * Math.sqrt(T), d1 = (Math.log(S / K) + (r - q + sigma * sigma / 2) * T) / sq, d2 = d1 - sq;
  const df = Math.exp(-r * T), dq = Math.exp(-q * T), nd1 = normPdf(d1);
  const price = call ? S * dq * normCdf(d1) - K * df * normCdf(d2) : K * df * normCdf(-d2) - S * dq * normCdf(-d1);
  const delta = call ? dq * normCdf(d1) : dq * (normCdf(d1) - 1);
  const gamma = (dq * nd1) / (S * sq);
  const vega = (S * dq * nd1 * Math.sqrt(T)) / 100;
  const base = -(S * dq * nd1 * sigma) / (2 * Math.sqrt(T));
  const theta = (call ? base - r * K * df * normCdf(d2) + q * S * dq * normCdf(d1)
    : base + r * K * df * normCdf(-d2) - q * S * dq * normCdf(-d1)) / 365;
  return { price, delta, gamma, vega, theta };
}

/** Strike at which option holders' total payout is smallest. rows: [{K, c:{oi}, p:{oi}}] */
export function maxPain(rows) {
  let best = null;
  for (const { K } of rows) {
    let pain = 0;
    for (const r of rows) {
      if (r.c && r.c.oi) pain += r.c.oi * Math.max(0, K - r.K);
      if (r.p && r.p.oi) pain += r.p.oi * Math.max(0, r.K - K);
    }
    if (!best || pain < best[0]) best = [pain, K];
  }
  return best ? best[1] : null;
}

/** Implied vol (percent) at the spot, interpolated between strikes from call/put averages. */
export function atmIV(rows, S) {
  const pts = rows.map((r) => {
    const v = [r.c && r.c.iv, r.p && r.p.iv].filter((x) => x > 0);
    return v.length ? [r.K, mean(v)] : null;
  }).filter(Boolean).sort((a, b) => a[0] - b[0]);
  if (!pts.length) return null;
  for (let i = 1; i < pts.length; i++) {
    const [k0, v0] = pts[i - 1], [k1, v1] = pts[i];
    if (k0 <= S && S <= k1) return k1 > k0 ? v0 + ((v1 - v0) * (S - k0)) / (k1 - k0) : v0;
  }
  return pts.reduce((a, b) => (Math.abs(b[0] - S) < Math.abs(a[0] - S) ? b : a))[1];
}

/** Interpolate y at x along points sorted by x. */
function interp(pts, x) {
  const p = pts.filter((q) => Number.isFinite(q[0]) && Number.isFinite(q[1])).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < p.length; i++) {
    if (p[i - 1][0] <= x && x <= p[i][0]) {
      const [x0, y0] = p[i - 1], [x1, y1] = p[i];
      return x1 > x0 ? y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) : y0;
    }
  }
  return null;
}

/** Greeks for one side, preferring exchange-supplied values and filling gaps with BSM. */
export function sideGreeks(o, S, K, T, r, q, call) {
  if (!o) return null;
  const g = o.iv > 0 ? bsm(S, K, T, r, q, o.iv / 100, call) : null;
  const pick = (x, y) => (Number.isFinite(x) && x !== 0 ? x : y);
  return { d: pick(o.d, g && g.delta), g: pick(o.g, g && g.gamma), t: pick(o.t, g && g.theta), v: pick(o.v, g && g.vega) };
}

/** 25-delta risk reversal skew in vol points: IV(25Δ put) − IV(25Δ call). */
export function skew25(rows, S, T, r, q) {
  const puts = [], calls = [];
  for (const row of rows) {
    if (row.p && row.p.iv > 0) { const g = sideGreeks(row.p, S, row.K, T, r, q, false); if (g && g.d != null) puts.push([g.d, row.p.iv]); }
    if (row.c && row.c.iv > 0) { const g = sideGreeks(row.c, S, row.K, T, r, q, true); if (g && g.d != null) calls.push([g.d, row.c.iv]); }
  }
  const p = interp(puts, -0.25), c = interp(calls, 0.25);
  return p != null && c != null ? p - c : null;
}

export const expectedMove = (S, ivPct, days) => (S > 0 && ivPct > 0 && days > 0 ? S * (ivPct / 100) * Math.sqrt(days / 365) : null);

// ---------------------------------------------------------------- long-horizon performance (funds and comparisons)
// A "series" is [{t: 'YYYY-MM-DD', v: number}] in date order, normally dividend-adjusted closes.

const DAY = 864e5;
const isoAdd = (iso, { y = 0, m = 0, d = 0 }) => {
  const t = new Date(iso + 'T00:00:00Z');
  const tgtM = t.getUTCMonth() + m + 12 * y;
  const out = new Date(Date.UTC(t.getUTCFullYear(), tgtM, 1));
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(t.getUTCDate(), last));
  return new Date(out.getTime() + d * DAY).toISOString().slice(0, 10);
};
export const yearsBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / (365.25 * DAY);

/** Index of the last point on or before `iso` (-1 if none). */
export function idxAtOrBefore(series, iso) {
  let lo = 0, hi = series.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (series[mid].t <= iso) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

export const TRAILING = [['1M', { m: 1 }], ['3M', { m: 3 }], ['6M', { m: 6 }], ['YTD', null], ['1Y', { y: 1 }], ['3Y', { y: 3 }], ['5Y', { y: 5 }],
  ['10Y', { y: 10 }], ['15Y', { y: 15 }], ['20Y', { y: 20 }], ['SI', null]];

/**
 * Trailing returns ending at the last point. Periods of a year or more are also annualized.
 * A period is null when the series doesn't reach back far enough (allowing 7 days of slack for weekly data).
 */
export function trailingReturns(series, keys = TRAILING.map((x) => x[0])) {
  const out = {};
  if (!series || series.length < 2) return out;
  const last = series[series.length - 1], first = series[0];
  for (const [k, span] of TRAILING) {
    if (!keys.includes(k)) continue;
    let start, yrs;
    if (k === 'SI') { start = first; yrs = yearsBetween(first.t, last.t); }
    else if (k === 'YTD') { const i = idxAtOrBefore(series, `${+last.t.slice(0, 4) - 1}-12-31`); start = i >= 0 ? series[i] : null; yrs = null; }
    else {
      const target = isoAdd(last.t, { y: -(span.y || 0), m: -(span.m || 0) });
      if (isoAdd(first.t, { d: -7 }) > target) { out[k] = null; continue; }
      const i = idxAtOrBefore(series, target);
      start = series[Math.max(0, i)];
      yrs = span.y || null;
    }
    if (!start) { out[k] = null; continue; }
    const ret = last.v / start.v - 1;
    out[k] = { ret, ann: yrs && yrs >= 1 ? Math.pow(Math.max(1 + ret, 1e-12), 1 / yrs) - 1 : null, from: start.t, yrs };
  }
  return out;
}

/** Last value of each calendar month: [{t: 'YYYY-MM', v, d}] (the current month is included as-is). */
export function monthEnds(series) {
  const out = [];
  for (let i = 0; i < series.length; i++) {
    const m = series[i].t.slice(0, 7);
    if (out.length && out[out.length - 1].t === m) { out[out.length - 1].v = series[i].v; out[out.length - 1].d = series[i].t; }
    else out.push({ t: m, v: series[i].v, d: series[i].t });
  }
  return out;
}
export function monthlyReturns(series) {
  const me = monthEnds(series), out = [];
  for (let i = 1; i < me.length; i++) out.push({ m: me[i].t, r: me[i].v / me[i - 1].v - 1 });
  return out;
}

/** Calendar-year returns from a series: [{year, ret (fraction), partial, ytd}]. */
export function yearlyReturns(series) {
  return calendarReturns(series.map((p) => ({ t: p.t, c: p.v }))).map((x) => ({ ...x, ret: x.ret / 100 }));
}

const geoMean = (rs) => (rs.length ? Math.pow(rs.reduce((a, r) => a * (1 + r), 1), 1 / rs.length) - 1 : null);

/**
 * Risk/return statistics from monthly returns (the convention fund-rating services use).
 * f and b are [{m, r}] for the fund and its benchmark; they're aligned by month. rf is an annual rate.
 */
export function riskStats(f, b, rf = 0) {
  const bm = new Map((b || []).map((x) => [x.m, x.r])), fr = [], br = [];
  for (const x of f) if (!b || bm.has(x.m)) { fr.push(x.r); if (b) br.push(bm.get(x.m)); }
  const n = fr.length;
  if (n < 6) return null;
  const rfm = Math.pow(1 + rf, 1 / 12) - 1, ex = fr.map((r) => r - rfm);
  const g = geoMean(fr), ann = Math.pow(1 + g, 12) - 1, vol = std(fr) * Math.sqrt(12);
  const dd = Math.sqrt(fr.reduce((a, r) => a + Math.min(r - rfm, 0) ** 2, 0) / n) * Math.sqrt(12);
  let eq = 1, peak = 1, mdd = 0;
  for (const r of fr) { eq *= 1 + r; peak = Math.max(peak, eq); mdd = Math.min(mdd, eq / peak - 1); }
  const roll12 = [];
  for (let i = 11; i < n; i++) roll12.push(fr.slice(i - 11, i + 1).reduce((a, r) => a * (1 + r), 1) - 1);
  const out = {
    n, ann, vol, downDev: dd, sharpe: vol ? (mean(ex) * 12) / vol : null, sortino: dd ? (mean(ex) * 12) / dd : null,
    mdd, calmar: mdd ? ann / -mdd : null, best: Math.max(...fr), worst: Math.min(...fr), pctPos: fr.filter((r) => r > 0).length / n,
    best12: roll12.length ? Math.max(...roll12) : null, worst12: roll12.length ? Math.min(...roll12) : null,
  };
  if (b && br.length === n) {
    const bex = br.map((r) => r - rfm), sb = std(br), corr = pearson(fr, br), bt = sb ? (corr * std(fr)) / sb : null;
    const up = fr.filter((_, i) => br[i] > 0), upB = br.filter((r) => r > 0), dn = fr.filter((_, i) => br[i] < 0), dnB = br.filter((r) => r < 0);
    const diff = fr.map((r, i) => r - br[i]), te = std(diff) * Math.sqrt(12), bAnn = Math.pow(1 + geoMean(br), 12) - 1;
    Object.assign(out, {
      beta: bt, corr, r2: corr * corr, alpha: bt == null ? null : (mean(ex) - bt * mean(bex)) * 12,
      upCap: upB.length ? geoMean(up) / geoMean(upB) : null, downCap: dnB.length ? geoMean(dn) / geoMean(dnB) : null,
      te, ir: te ? (ann - bAnn) / te : null, excess: ann - bAnn,
    });
  }
  return out;
}

/** Start a series at the last point on or before `fromIso`, then rebase so the first value is `base`. */
export function rebase(series, fromIso, base = 1) {
  const s = series.slice(Math.max(0, idxAtOrBefore(series, fromIso)));
  if (!s.length) return [];
  const v0 = s[0].v;
  return s.map((p) => ({ t: p.t, v: (p.v / v0) * base }));
}

/** Rolling annualized return over `years`, sampled at month ends. */
export function rollingReturns(series, years) {
  const me = monthEnds(series), k = Math.round(years * 12), out = [];
  for (let i = k; i < me.length; i++) out.push({ t: me[i].d, v: Math.pow(me[i].v / me[i - k].v, 1 / years) - 1 });
  return out;
}

/** Drawdown from running peak, as fractions. */
export const drawdowns = (series) => { let pk = -Infinity; return series.map((p) => { pk = Math.max(pk, p.v); return { t: p.t, v: p.v / pk - 1 }; }); };

/** Holdings overlap: sum over common holdings of the smaller weight (weights as fractions). */
export function holdingsOverlap(a, b) {
  const mb = new Map((b || []).filter((h) => h.sym).map((h) => [h.sym, h.w]));
  let s = 0, n = 0;
  for (const h of a || []) if (h.sym && mb.has(h.sym)) { s += Math.min(h.w, mb.get(h.sym)); n++; }
  return { w: s, n };
}
