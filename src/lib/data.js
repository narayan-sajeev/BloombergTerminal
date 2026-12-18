// Data layer: everything comes from terminal_server.py (live data from Yahoo, SEC, the Treasury,
// FRED and the agencies). Nothing is ever generated or estimated: a value is either real or shown
// as unavailable. Without the server the terminal shows an offline screen instead (main.jsx).
import { std, mean, pearson } from './analytics.js';
import { REF, BENCH, TFS, ETF_INFO, MONITORS } from './universe.js';
import { setMarketHours } from './format.js';

export const API_BASE = typeof location !== 'undefined' && location.protocol.startsWith('http') ? '' : 'http://127.0.0.1:8765';

export const S = {
  mode: 'OFFLINE', bars: {}, events: {}, meta: {}, fin: {}, finErr: {}, curve: null, curveErr: null,
  universe: null, uniMap: new Map(), dir: {}, csv: new Set(), anchor: {}, failed: new Set(),
  lastPoll: null, bootWarn: null, bootErr: null, server: null,
};
export const isLive = () => S.mode === 'LIVE';

export async function api(path, ms = 30000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(API_BASE + path, { cache: 'no-store', signal: ctl.signal });
    let j = null;
    try { j = await r.json(); } catch { /* non-JSON error page */ }
    if (!r.ok || !j || j.error) throw new Error((j && j.error) || 'HTTP ' + r.status);
    return j;
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'timed out' : e.message);
  } finally {
    clearTimeout(t);
  }
}

/**
 * api() with a short-lived in-memory cache shared by the views and the background prefetcher
 * (lib/prefetch.js): whichever asks first does the request, and a view opened later gets the answer
 * at once instead of waiting. Requests in flight are shared too. Failures aren't cached.
 */
const API_CACHE = new Map();
export function cachedApi(path, ttl = 300000, ms = 60000) {
  const c = API_CACHE.get(path), now = Date.now();
  if (c && (c.p || now - c.t < ttl)) return c.p || Promise.resolve(c.v);
  const p = api(path, ms).then((v) => { API_CACHE.set(path, { v, t: Date.now() }); return v; }, (e) => { API_CACHE.delete(path); throw e; });
  API_CACHE.set(path, { p });
  return p;
}
/** The cached answer for a path if there is a fresh one (no request). */
export function peekApi(path, ttl = 300000) {
  const c = API_CACHE.get(path);
  return c && !c.p && Date.now() - c.t < ttl ? c.v : undefined;
}

// ---------------------------------------------------------------- universe
export function setUniverse(u) {
  S.universe = u;
  S.uniMap = new Map(u.holdings.map((h, i) => [h.sym, { ...h, rank: i + 1 }]));
}
export const uniEntry = (sym) => S.uniMap.get(sym);
export const topHoldings = (n = 10) => (S.universe ? S.universe.holdings.slice(0, n) : []);

/** Same-sector S&P 500 companies by index weight (the symbol itself first). */
export function peersOf(sym, n = 6) {
  const u = uniEntry(sym);
  if (!u) return null;
  return [sym, ...S.universe.holdings.filter((h) => h.sector === u.sector && h.sym !== sym).slice(0, n - 1).map((h) => h.sym)];
}

/** S&P 500 sector weights, summed from constituent weights. */
export function sectorWeights() {
  const w = {};
  if (!S.universe) return w;
  for (const h of S.universe.holdings) w[h.sector] = (w[h.sector] || 0) + h.weight;
  return w;
}

export async function loadUniverse() {
  try { setUniverse(await api('/api/universe', 90000)); } catch (e) {
    // no stand-in list: the screens built on the S&P 500 say it's unavailable
    setUniverse({ holdings: [], source: null });
    S.bootWarn = 'S&P 500 constituents unavailable (' + e.message + ')';
  }
}

// ---------------------------------------------------------------- reference data
/** Display names for monitor instruments (WEI, WCRS, CMDTY, CRYPTO). */
const MON_NAMES = Object.fromEntries(Object.values(MONITORS).flatMap((m) => m.groups.flatMap(([, rows]) => rows.map(([s, n]) => [s, n]))));

/** Instrument type from the symbol's shape, for tickers without reference data. */
export function inferType(sym) {
  if (ETF_INFO[sym]) return 'ETF';
  if (/=X$/.test(sym)) return 'FX';
  if (/=F$|\.(NYM|CMX|CBT|NYB|CME)$/.test(sym)) return 'FUT';
  if (/-USD$/.test(sym)) return 'CRYPTO';
  if (/^\^/.test(sym) || /^\d{6}\.SS$/.test(sym) || sym === 'FTSEMIB.MI' || sym === 'DX-Y.NYB') return 'INDEX';
  return 'EQUITY';
}

/** What's known before any data arrives: name, type, description and S&P 500 sector. No prices,
 *  sizes or statistics; those only ever come from live data. */
function baseMeta(sym) {
  const r = REF[sym], u = uniEntry(sym), e = ETF_INFO[sym];
  return { sym, name: r ? r[0] : e ? `${sym} · ${e.what}` : MON_NAMES[sym] || (u ? u.name : sym), type: r ? r[1] : inferType(sym),
    desc: r ? r[2] : null, sector: u ? u.sector : null, known: !!r };
}

export function getMeta(sym) { return S.meta[sym] || (S.meta[sym] = baseMeta(sym)); }

function applyRealMeta(sym, rm, bars) {
  const base = baseMeta(sym);
  const T = { CURRENCY: 'FX', ETF: 'ETF', MUTUALFUND: 'ETF', INDEX: 'INDEX', EQUITY: 'EQUITY', FUTURE: 'FUT', CRYPTOCURRENCY: 'CRYPTO' };
  const type = /^\^(TNX|TYX|FVX|IRX)$/.test(sym) ? 'RATE' : T[rm.type] || base.type;
  const n = bars.length, lr = [];
  for (let i = Math.max(1, n - 252); i < n; i++) lr.push(Math.log(bars[i].c / bars[i - 1].c));
  const vol = std(lr) * Math.sqrt(252);
  S.meta[sym] = { ...base, type, name: (base.known && REF[sym] ? base.name : rm.name) || base.name, exch: rm.exch, ccy: rm.ccy, first: rm.first,
    vol: vol > 0 ? vol : null, avgVol: mean(bars.slice(-30).map((b) => b.v)) || 0, real: true };
}

export function dps(sym) {
  const t = getMeta(sym).type;
  if (t === 'FX') return /JPY|INR|KRW|TRY|MXN|ZAR|CNY|SEK|NOK|BRL/.test(sym) ? 3 : 4;
  if (t === 'CRYPTO') { const b = S.bars[sym]; const p = b ? b[b.length - 1].c : 1; return p < 1 ? 4 : p < 10 ? 3 : 2; }
  return t === 'RATE' ? 3 : 2;
}

// ---------------------------------------------------------------- prices
/** A symbol's daily bars, or an empty list if they haven't loaded (or couldn't be): never made up. */
const NO_BARS = Object.freeze([]);
export function getBars(sym) { return S.bars[sym] || NO_BARS; }
export const hasData = (s) => !!(S.bars[s] && S.bars[s].length);

const LOADING = {};
export function ensure(sym) {
  if (S.bars[sym] && S.bars[sym].length) return Promise.resolve(true);
  if (!isLive()) return Promise.reject(new Error('offline'));
  if (!LOADING[sym]) {
    LOADING[sym] = api('/api/history?sym=' + encodeURIComponent(sym))
      .then((j) => {
        if (!j.bars || j.bars.length < 2) throw new Error('no price history');
        S.bars[sym] = j.bars; S.events[sym] = j.events || { div: [], split: [] };
        S.anchor[sym] = j.bars[j.bars.length - 1].c; S.failed.delete(sym);
        applyRealMeta(sym, j.meta || {}, j.bars);
        return true;
      })
      .catch((e) => { S.failed.add(sym); throw e; })
      .finally(() => { delete LOADING[sym]; });
  }
  return LOADING[sym];
}

/** Load several symbols; resolves to the list that failed. */
export async function ensureAll(syms, onEach) {
  let done = 0;
  const res = await Promise.allSettled(syms.map((s) => ensure(s).finally(() => { done++; onEach && onEach(done, syms.length, s); })));
  return syms.filter((_, i) => res[i].status === 'rejected');
}

export function quote(sym) {
  const b = getBars(sym), n = b.length;
  if (!n) return { last: null, prev: null, chg: null, pct: null, date: null };
  const last = b[n - 1].c, prev = n > 1 ? b[n - 2].c : b[n - 1].o;
  return { last, prev, chg: last - prev, pct: (last / prev - 1) * 100, date: b[n - 1].t };
}

export function priceStats(b) {
  if (!b.length) return { last: null, hi: null, lo: null, r5d: null, r1m: null, r3m: null, r6m: null, r1y: null, r3y: null, ytd: null, avgV: null, rv: null };
  const n = b.length, last = b[n - 1].c, year = b.slice(Math.max(0, n - 252));
  let hi = -Infinity, lo = Infinity;
  for (const x of year) { hi = Math.max(hi, x.h); lo = Math.min(lo, x.l); }
  const ret = (k) => (n > k ? (last / b[n - 1 - k].c - 1) * 100 : null);
  const y = b[n - 1].t.slice(0, 4), yi = b.findIndex((x) => x.t.slice(0, 4) === y);
  const lr = [];
  for (let i = Math.max(1, n - 21); i < n; i++) lr.push(Math.log(b[i].c / b[i - 1].c));
  return { last, hi, lo, r5d: ret(5), r1m: ret(21), r3m: ret(63), r6m: ret(126), r1y: ret(252), r3y: ret(756),
    ytd: yi > 0 ? (last / b[yi - 1].c - 1) * 100 : null, avgV: mean(b.slice(-30).map((x) => x.v)), rv: std(lr) * Math.sqrt(252) * 100 };
}

/** Returns over a named period from daily bars. */
export function periodReturn(sym, period) {
  const b = getBars(sym), n = b.length;
  if (!n) return null;
  const last = b[n - 1].c;
  const k = { '1D': 1, '1W': 5, '1M': 21, '3M': 63, '6M': 126, '1Y': 252 }[period];
  if (k) return n > k ? (last / b[n - 1 - k].c - 1) * 100 : null;
  if (period === 'YTD') { const y = b[n - 1].t.slice(0, 4), yi = b.findIndex((x) => x.t.slice(0, 4) === y); return yi > 0 ? (last / b[yi - 1].c - 1) * 100 : null; }
  return null;
}

/** Beta of daily returns against the benchmark over the last `days` common sessions. */
export function betaVs(sym, bench = BENCH, days = 504) {
  if (sym === bench) return 1;
  const a = getBars(sym), b = getBars(bench), mb = new Map(b.map((x) => [x.t, x.c])), ma = new Map(a.map((x) => [x.t, x.c]));
  const ds = a.map((x) => x.t).filter((d) => mb.has(d)).slice(-(days + 1)), ra = [], rb = [];
  for (let i = 1; i < ds.length; i++) { ra.push(ma.get(ds[i]) / ma.get(ds[i - 1]) - 1); rb.push(mb.get(ds[i]) / mb.get(ds[i - 1]) - 1); }
  const sb = std(rb);
  return sb && ra.length > 40 ? (pearson(ra, rb) * std(ra)) / sb : null;
}

export { TFS };
const TFN = { '1M': 21, '3M': 63, '6M': 126, '1Y': 252, '2Y': 504, '5Y': 1260, '10Y': 2520 };

/** Index of the first bar in a timeframe window. */
export function windowStart(bars, tf) {
  const n = bars.length;
  if (tf === 'YTD') { const y = bars[n - 1].t.slice(0, 4); return Math.max(0, bars.findIndex((b) => b.t.slice(0, 4) === y)); }
  if (tf === 'MAX') return 0;
  return Math.max(0, n - (TFN[tf] || 252));
}

// ---------------------------------------------------------------- live updates
/**
 * Latest price and previous close for the watchlist, in one batched request, so its rows can show
 * prices at startup before their 10-year histories arrive (the histories follow in the background).
 */
S.wq = {};
export async function preloadQuotes(list) {
  if (!isLive() || !list.length) return;
  try {
    const j = await api('/api/quotes?syms=' + encodeURIComponent(list.join(',')), 15000);
    for (const [s, q] of Object.entries(j.quotes || {})) if (q && Number.isFinite(q.price)) S.wq[s] = q;
  } catch { /* the rows just wait for their histories */ }
}

/**
 * Refresh the latest bar of `list` (default: every loaded symbol) from live quotes. The server
 * batches them, 50 symbols to one upstream request, so one call covers what's on screen.
 */
export async function pollQuotes(list) {
  const syms = (list || Object.keys(S.bars)).filter((s) => S.bars[s] && S.bars[s].length && !S.csv.has(s));
  for (let i = 0; i < syms.length; i += 150) {
    const chunk = syms.slice(i, i + 150);
    const j = await api('/api/quotes?syms=' + encodeURIComponent(chunk.join(',')), 25000);
    for (const s of chunk) {
      const q = j.quotes && j.quotes[s], b = S.bars[s];
      if (!q || !Number.isFinite(q.price) || !b || !b.length) continue;
      const last = b[b.length - 1], prev = last.c;
      if (q.date === last.t) {
        last.c = q.price; last.h = Math.max(last.h, q.high || q.price, q.price); last.l = Math.min(last.l, q.low || q.price, q.price);
        if (q.volume) last.v = q.volume;
        if (last.ac != null) last.ac = q.price; // the latest adjusted close equals the close
      } else if (q.date && q.date > last.t) {
        b.push({ t: q.date, o: q.open || q.price, h: Math.max(q.high || q.price, q.price), l: Math.min(q.low || q.price, q.price), c: q.price, v: q.volume || 0, ...(last.ac != null ? { ac: q.price } : {}) });
      }
      S.dir[s] = q.price > prev ? 1 : q.price < prev ? -1 : 0;
    }
  }
  S.lastPoll = new Date();
}

// ---------------------------------------------------------------- market hours
/** Today's real U.S. session (holidays and early closes included); refreshed every 10 minutes. */
export async function loadMarketHours() {
  try { setMarketHours(await api('/api/market', 20000)); } catch { /* falls back to the weekday rule */ }
}

// ---------------------------------------------------------------- rates
export async function loadCurve() {
  if (!isLive()) return;
  try { S.curve = await api('/api/curve', 45000); } catch (e) { S.curveErr = e.message; }
}
export const TENORS = [['3M', 0.25], ['6M', 0.5], ['2Y', 2], ['5Y', 5], ['10Y', 10], ['30Y', 30]];
/** Treasury curve [3M, 6M, 2Y, 5Y, 10Y, 30Y] as of `daysAgo` sessions back, or null until it loads. */
export function curveAt(daysAgo) {
  if (S.curve && S.curve.rows && S.curve.rows.length) { const rw = S.curve.rows; return rw[Math.max(0, rw.length - 1 - daysAgo)]; }
  return null;
}
export const curveIsReal = () => !!(S.curve && S.curve.rows && S.curve.rows.length);
/** The risk-free rate (3-month Treasury bill): from the Treasury curve, else Yahoo's 13-week T-bill
 *  yield (^IRX); null if neither has loaded, so ratios that need it show as unavailable. */
export function riskFree() {
  const c = curveAt(0);
  if (c && Number.isFinite(c[0])) return c[0] / 100;
  const q = quote('^IRX');
  return Number.isFinite(q.last) ? q.last / 100 : null;
}

// ---------------------------------------------------------------- fundamentals
const FIN_LOADING = {};
/** undefined = loading, null = unavailable, object = statements */
export function getFin(sym) {
  if (!isLive() || getMeta(sym).type !== 'EQUITY') return null;
  return S.fin[sym];
}
export function ensureFin(sym) {
  if (!isLive() || getMeta(sym).type !== 'EQUITY') return Promise.resolve(getFin(sym));
  if (sym in S.fin) return Promise.resolve(S.fin[sym]);
  if (!FIN_LOADING[sym]) {
    FIN_LOADING[sym] = api('/api/fin?sym=' + encodeURIComponent(sym), 60000)
      .then((j) => (S.fin[sym] = j))
      .catch((e) => { S.fin[sym] = null; S.finErr[sym] = e.message; return null; })
      .finally(() => { delete FIN_LOADING[sym]; });
  }
  return FIN_LOADING[sym];
}

/** Valuation from trailing-twelve-month statements and the latest balance sheet. */
export function valuation(sym, px) {
  const f = getFin(sym);
  if (!f) return null;
  const T = f.ttm || {}, B = f.balanceLatest || {}, N = (x) => (x == null || !Number.isFinite(x) ? null : x);
  const sh = N(f.sharesOut);
  const mcap = sh ? px * sh : null;
  const ev = mcap != null ? mcap + (N(B.ltd) || 0) - (N(B.cash) || 0) : null;
  const ebitda = N(T.opi) != null ? T.opi + (N(T.da) || 0) : null;
  return {
    mcap, ev, pe: N(T.eps) > 0 ? px / T.eps : null, ps: mcap && N(T.rev) ? mcap / T.rev : null,
    pb: mcap && N(B.eq) > 0 ? mcap / B.eq : null, evE: ev != null && ebitda > 0 ? ev / ebitda : null,
    evS: ev != null && N(T.rev) ? ev / T.rev : null, fcfy: mcap && N(T.fcf) != null ? T.fcf / mcap : null,
    gm: N(T.gp) != null && N(T.rev) ? T.gp / T.rev : null, om: N(T.opi) != null && N(T.rev) ? T.opi / T.rev : null,
    nm: N(T.ni) != null && N(T.rev) ? T.ni / T.rev : null, eps: N(T.eps), roe: N(T.ni) != null && N(B.eq) > 0 ? T.ni / B.eq : null,
    de: N(B.ltd) != null && N(B.eq) > 0 ? B.ltd / B.eq : null, ttmAsOf: T.asOf,
    g: (() => { const r = (f.income || []).find((x) => x[4] === 'rev'); if (!r) return null; const v = r[1], n = v.length; return v[n - 1] && v[n - 2] ? v[n - 1] / v[n - 2] - 1 : null; })(),
  };
}

/** Trailing-12-month dividends per share and yield, from Yahoo dividend events. */
export function dividendTTM(sym) {
  const ev = S.events[sym];
  if (!ev || !ev.div) return null;
  const b = getBars(sym);
  if (!b.length) return null;
  const last = b[b.length - 1], cut = new Date(Date.parse(last.t) - 365 * 864e5).toISOString().slice(0, 10);
  const amt = ev.div.filter((d) => d.t > cut).reduce((a, d) => a + d.amt, 0);
  return { amt, yld: last.c ? amt / last.c : null };
}

