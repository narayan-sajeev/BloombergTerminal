// Pure analytics: indicators, backtests, option math and portfolio risk.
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

// ---------------------------------------------------------------- indicators
export function sma(a, n) {
  const o = new Array(a.length).fill(null);
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    s += a[i];
    if (i >= n) s -= a[i - n];
    if (i >= n - 1) o[i] = s / n;
  }
  return o;
}

export function ema(a, n) {
  const k = 2 / (n + 1), o = new Array(a.length);
  let e = a[0];
  for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[0]; o[i] = e; }
  return o;
}

/** Wilder's RSI. */
export function rsi(c, n = 14) {
  const o = new Array(c.length).fill(null);
  if (c.length <= n) return o;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n;
  o[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    g = (g * (n - 1) + Math.max(d, 0)) / n;
    l = (l * (n - 1) + Math.max(-d, 0)) / n;
    o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return o;
}

export function macd(c, fast = 12, slow = 26, signal = 9) {
  const ef = ema(c, fast), es = ema(c, slow);
  const line = c.map((_, i) => ef[i] - es[i]);
  const sig = ema(line, signal);
  return { line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
}

/** Bollinger bands (population standard deviation, as conventionally drawn). */
export function bollinger(c, n = 20, k = 2) {
  const mid = sma(c, n), up = new Array(c.length).fill(null), lo = new Array(c.length).fill(null);
  for (let i = n - 1; i < c.length; i++) {
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (c[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / n);
    up[i] = mid[i] + k * sd; lo[i] = mid[i] - k * sd;
  }
  return { mid, up, lo };
}

// ---------------------------------------------------------------- returns
export const simpleReturns = (c) => c.slice(1).map((v, i) => v / c[i] - 1);
export const logReturns = (c) => c.slice(1).map((v, i) => Math.log(v / c[i]));

/** Align several bar series on the dates they share. Returns closes[k][i] per series. */
export function alignCloses(barsList, field = 'c') {
  if (!barsList.length) return { dates: [], closes: [] };
  const maps = barsList.map((b) => new Map(b.map((x) => [x.t, x[field] ?? x.c])));
  const dates = barsList[0].map((x) => x.t).filter((d) => maps.every((m) => m.has(d)));
  return { dates, closes: maps.map((m) => dates.map((d) => m.get(d))) };
}

export function maxDrawdown(eq) {
  let pk = -Infinity, mdd = 0;
  const dd = eq.map((v) => { pk = Math.max(pk, v); const d = v / pk - 1; mdd = Math.min(mdd, d); return d; });
  return { mdd, dd };
}

/** Performance summary of daily returns r with equity curve eq (eq[0] = start value). */
export function perf(r, eq, rf = 0) {
  const n = r.length, end = eq[eq.length - 1] / eq[0], yrs = n / 252;
  const cagr = yrs > 0 ? Math.pow(Math.max(end, 1e-9), 1 / yrs) - 1 : 0;
  const mu = mean(r), sd = std(r), rfd = rf / 252;
  const ds = Math.sqrt(r.reduce((a, x) => a + Math.min(x - rfd, 0) ** 2, 0) / Math.max(1, n));
  const { mdd, dd } = maxDrawdown(eq);
  const srt = [...r].sort((a, b) => a - b), q5 = quantile(srt, 0.05);
  const tail = srt.filter((x) => x <= q5);
  return {
    tot: (end - 1) * 100, cagr: cagr * 100, vol: sd * Math.sqrt(252) * 100,
    sharpe: sd ? ((mu - rfd) / sd) * Math.sqrt(252) : 0, sortino: ds ? ((mu - rfd) / ds) * Math.sqrt(252) : 0,
    mdd: mdd * 100, calmar: mdd ? cagr / Math.abs(mdd) : 0, var95: -q5 * 100, cvar95: -mean(tail) * 100,
    dd: dd.map((x) => x * 100), end: end * 1e4,
  };
}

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

// ---------------------------------------------------------------- strategies & backtest
export const STRATS = {
  SMA: { label: 'SMA crossover', params: [['fast', 50], ['slow', 200]],
    desc: (p) => `long while SMA${p.fast} > SMA${p.slow}` },
  RSI: { label: 'RSI mean reversion', params: [['n', 14], ['lo', 30], ['hi', 70]],
    desc: (p) => `buy when RSI${p.n} < ${p.lo}, sell when > ${p.hi}` },
  MACD: { label: 'MACD crossover', params: [['fast', 12], ['slow', 26], ['signal', 9]],
    desc: (p) => `long while MACD(${p.fast},${p.slow}) > signal(${p.signal})` },
};

export const defaultParams = (s) => Object.fromEntries(STRATS[s].params);

export function validateParams(s, p) {
  const bad = (m) => { throw new Error(m); };
  for (const [k] of STRATS[s].params) if (!(p[k] > 0) || !Number.isInteger(p[k])) bad(`${s} ${k} must be a positive whole number`);
  if (s === 'SMA' && p.fast >= p.slow) bad('SMA fast period must be shorter than slow');
  if (s === 'MACD' && p.fast >= p.slow) bad('MACD fast period must be shorter than slow');
  if (s === 'RSI' && !(p.lo < p.hi && p.hi < 100)) bad('RSI thresholds must satisfy lo < hi < 100');
  return p;
}

/** Long/flat position decided at each close (1 = long). */
export function positions(c, s, p) {
  const n = c.length, pos = new Array(n).fill(0);
  let warm, state = '';
  if (s === 'SMA') {
    const a = sma(c, p.fast), b = sma(c, p.slow);
    warm = p.slow - 1;
    for (let i = warm; i < n; i++) pos[i] = a[i] > b[i] ? 1 : 0;
    if (a[n - 1] != null) state = `SMA${p.fast} ${a[n - 1].toFixed(2)} ${a[n - 1] > b[n - 1] ? '>' : '<'} SMA${p.slow} ${b[n - 1].toFixed(2)}`;
  } else if (s === 'RSI') {
    const r = rsi(c, p.n);
    warm = p.n;
    let st = 0;
    for (let i = warm; i < n; i++) {
      if (!st && r[i] < p.lo) st = 1; else if (st && r[i] > p.hi) st = 0;
      pos[i] = st;
    }
    state = r[n - 1] != null ? `RSI${p.n} ${r[n - 1].toFixed(1)}` : '';
  } else {
    const m = macd(c, p.fast, p.slow, p.signal);
    warm = p.slow + p.signal;
    for (let i = warm; i < n; i++) pos[i] = m.line[i] > m.signal[i] ? 1 : 0;
    state = `MACD ${m.line[n - 1].toFixed(3)} vs signal ${m.signal[n - 1].toFixed(3)}`;
  }
  return { pos, warm, state };
}

/**
 * Long/flat backtest. The position chosen at close t earns the return from t to t+1
 * (no look-ahead). `cost` is charged on each position change, as a fraction of equity.
 * Uses dividend-adjusted closes (bar.ac) when present, so returns are total returns.
 */
export function backtest(bars, s, p, cost = 0.0005) {
  const adj = bars.some((b) => b.ac != null);
  const c = bars.map((b) => b.ac ?? b.c), n = c.length;
  const { pos, warm, state } = positions(c, s, p);
  if (n - warm < 60) return null;
  const dates = [bars[warm].t], eqS = [1], eqB = [1], rS = [], rB = [];
  let es = 1, eb = 1, held = pos[warm], trades = 0, wins = 0, closed = 0, entry = null;
  let entryCost = 0;
  if (held) { trades++; entryCost = cost; entry = 1 - cost; }
  for (let i = warm + 1; i < n; i++) {
    const r = c[i] / c[i - 1] - 1, before = es;
    es *= (1 - entryCost) * (1 + held * r); eb *= 1 + r; entryCost = 0;
    const np = pos[i];
    if (np !== held) {
      es *= 1 - cost;
      if (np === 1) { trades++; entry = es; } else { closed++; if (es > entry) wins++; entry = null; }
      held = np;
    }
    rS.push(es / before - 1); rB.push(r); eqS.push(es); eqB.push(eb); dates.push(bars[i].t);
  }
  if (held && entry != null) { closed++; if (es > entry) wins++; }
  const S = perf(rS, eqS), B = perf(rB, eqB);
  const last = pos[n - 1], prev = pos[n - 2];
  S.win = closed ? (wins / closed) * 100 : null; S.trades = trades;
  S.exposure = (pos.slice(warm).reduce((a, x) => a + x, 0) / (n - warm)) * 100;
  S.signal = last !== prev ? (last ? 'BUY' : 'SELL') : last ? 'LONG' : 'FLAT';
  B.win = (rB.filter((x) => x > 0).length / rB.length) * 100; B.trades = 1; B.exposure = 100; B.signal = 'LONG';
  return { S, B, dates, cumS: eqS.map((v) => (v - 1) * 100), cumB: eqB.map((v) => (v - 1) * 100), state,
    from: dates[0], to: dates[dates.length - 1], adjusted: adj, pos: pos.slice(warm) };
}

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

// ---------------------------------------------------------------- portfolio risk
/**
 * Risk of a long-only portfolio from aligned daily simple returns.
 * R[k][t] holdings returns, bench[t] benchmark returns, values[k] current market values.
 * Risk contributions use the Euler decomposition of volatility and sum to 1.
 */
export function portfolioRisk({ syms, values, R, bench, dates, rf = 0 }) {
  const V = values.reduce((a, b) => a + b, 0), k = syms.length, T = bench.length;
  const w = values.map((v) => v / V);
  const p = Array.from({ length: T }, (_, t) => R.reduce((a, r, i) => a + w[i] * r[t], 0));
  const m = R.map((r) => mean(r));
  const cov = R.map((ri, i) => R.map((rj, j) => {
    let s = 0;
    for (let t = 0; t < T; t++) s += (ri[t] - m[i]) * (rj[t] - m[j]);
    return s / (T - 1);
  }));
  const sw = cov.map((row) => row.reduce((a, c, j) => a + c * w[j], 0));
  const varP = w.reduce((a, wi, i) => a + wi * sw[i], 0), sdP = Math.sqrt(varP);
  const srt = [...p].sort((a, b) => a - b), q5 = quantile(srt, 0.05), q1 = quantile(srt, 0.01);
  const cvar = -mean(srt.filter((x) => x <= q5));
  const eq = [1]; for (const x of p) eq.push(eq[eq.length - 1] * (1 + x));
  let worst5 = { ret: Infinity, end: null };
  for (let t = 4; t < T; t++) {
    let g = 1; for (let j = t - 4; j <= t; j++) g *= 1 + p[j];
    if (g - 1 < worst5.ret) worst5 = { ret: g - 1, end: dates[t + 1] };
  }
  let wd = 0; for (let t = 1; t < T; t++) if (p[t] < p[wd]) wd = t;
  const bP = beta(p, bench);
  const pairs = [];
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) pairs.push(pearson(R[i], R[j]));
  return {
    value: V, n: T, weights: w,
    vol: sdP * Math.sqrt(252), beta: bP, te: std(p.map((x, t) => x - bench[t])) * Math.sqrt(252),
    ret: eq[eq.length - 1] - 1, benchRet: bench.reduce((a, x) => a * (1 + x), 1) - 1,
    sharpe: sdP ? (mean(p) * 252 - rf) / (sdP * Math.sqrt(252)) : null,
    mdd: maxDrawdown(eq).mdd,
    var95: -q5, var99: -q1, cvar95: cvar, pvar95: 1.6449 * sdP - mean(p),
    worstDay: { ret: p[wd], date: dates[wd + 1] }, worst5,
    avgCorr: pairs.length ? mean(pairs.filter(Number.isFinite)) : null,
    holdings: syms.map((s, i) => ({
      sym: s, weight: w[i], value: values[i], vol: std(R[i]) * Math.sqrt(252), beta: beta(R[i], bench),
      contrib: varP ? (w[i] * sw[i]) / varP : 0, corr: pearson(R[i], p),
    })),
  };
}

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
