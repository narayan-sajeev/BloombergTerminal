// Fund, analyst and cross-asset data: Yahoo profiles (fund holdings, analyst ratings, estimates,
// ownership), batch fund quotes (AUM, expense ratio), long histories for since-inception
// statistics. Offline (no data server) only prices are simulated; profile-based views say they need the server.
import { S, isLive, api, getMeta, getBars, quote } from './data.js';
import { ETF_INFO, ETF_ALL, THEMES } from './universe.js';

S.prof = {}; S.profErr = {}; S.qx = {}; S.qxErr = null; S.etfdb = null; S.etfdbErr = null; S.aumCache = {}; S.long = {}; S.maxBars = {}; S.maxEv = {};

const enc = encodeURIComponent;
export const isFund = (sym) => getMeta(sym).type === 'ETF';
const profilable = (sym) => ['EQUITY', 'ETF'].includes(getMeta(sym).type);

// ---------------------------------------------------------------- profiles
const PROF_LOADING = {};
/** undefined = loading, null = unavailable, object = profile */
export const getProfile = (sym) => S.prof[sym];
export function ensureProfile(sym) {
  if (sym in S.prof) return Promise.resolve(S.prof[sym]);
  if (!profilable(sym)) { S.prof[sym] = null; return Promise.resolve(null); }
  if (!isLive()) { S.prof[sym] = null; S.profErr[sym] = 'needs the local data server (python3 terminal_server.py)'; return Promise.resolve(null); }
  if (!PROF_LOADING[sym]) {
    PROF_LOADING[sym] = api(`/api/profile?sym=${enc(sym)}&kind=${isFund(sym) ? 'ETF' : 'EQUITY'}`, 45000)
      .then((j) => (S.prof[sym] = j))
      .catch((e) => { S.prof[sym] = null; S.profErr[sym] = e.message; return null; })
      .finally(() => { delete PROF_LOADING[sym]; });
  }
  return PROF_LOADING[sym];
}
export const ensureProfiles = (syms) => Promise.all(syms.map(ensureProfile));

/** Analyst summary for tables: consensus score (1 = strong buy … 5 = strong sell) and upside to the mean target. */
export function analystSummary(sym) {
  const a = S.prof[sym] && S.prof[sym].analyst;
  if (!a) return null;
  const px = quote(sym).last;
  return { score: a.mean, key: a.key, n: a.n, tgt: a.tgtMean, upside: a.tgtMean && px ? a.tgtMean / px - 1 : null };
}
export const RATING_LABEL = (m) => (m == null ? '—' : m <= 1.5 ? 'STRONG BUY' : m <= 2.5 ? 'BUY' : m <= 3.5 ? 'HOLD' : m <= 4.5 ? 'SELL' : 'STRONG SELL');

// ---------------------------------------------------------------- batch fund quotes
/** AUM, expense ratio, yield, market cap for many symbols at once. */
export async function ensureQX(syms) {
  const need = syms.filter((s) => !(s in S.qx));
  if (!need.length) return;
  if (!isLive()) { need.forEach((s) => (S.qx[s] = {})); return; }
  try {
    for (let i = 0; i < need.length; i += 100) {
      const j = await api('/api/qx?syms=' + enc(need.slice(i, i + 100).join(',')), 30000);
      for (const s of need.slice(i, i + 100)) S.qx[s] = j.quotes[s] || {};
    }
    S.qxErr = null;
  } catch (e) { S.qxErr = e.message; }
}
/** Yahoo's assets figure for an ETF: shares outstanding x price, else net assets. For Vanguard ETFs both
 *  cover the whole fund (including its mutual-fund share classes), so ETF Database is preferred below. */
function yahooAssets(sym) {
  const q = S.qx[sym] || S.aumCache[sym] || {}, so = q.sharesOutstanding, px = q.regularMarketPrice;
  return so > 0 && px > 0 ? so * px : q.netAssets || null;
}
const isVanguard = (sym) => /vanguard/i.test((S.qx[sym] || S.aumCache[sym] || {}).fundFamily || (S.qx[sym] || {}).longName || '');
/** The ETF's own assets: ETF Database when it lists the fund, else Yahoo. */
export function aumOf(sym) {
  if (S.etfdb && S.etfdb[sym]) return { v: S.etfdb[sym], src: 'ETF Database' };
  const v = yahooAssets(sym);
  return { v, src: v ? 'Yahoo' : null, fundLevel: !!v && isVanguard(sym) };
}

/** Fund facts with sources: live Yahoo first, then the profile. */
export function fundFacts(sym) {
  const q = S.qx[sym] || {}, p = S.prof[sym] && S.prof[sym].fund, info = ETF_INFO[sym] || {};
  const a = aumOf(sym);
  return {
    aum: a.v ?? (p && p.aum) ?? null, aumFundLevel: a.fundLevel, aumSrc: a.src, er: q.netExpenseRatio ?? (p && p.expense) ?? null,
    yld: q.trailingAnnualDividendYield ?? (p && p.yield) ?? null, first: q.first || (p && p.inception) || (S.long[sym] && S.long[sym].first) || getMeta(sym).first || null,
    theme: info.theme, group: info.group, what: info.theme, name: q.longName || q.shortName || getMeta(sym).name,
  };
}

/**
 * Every theme with its funds ranked by assets. rep = the largest fund (the theme's representative);
 * total = assets of all its funds. Without asset data the listed order is kept.
 */
export function themeRanking() {
  return THEMES.map((t, ti) => {
    const vals = t.etfs.map((sym, i) => ({ sym, v: aumOf(sym).v, i }));
    const ranked = [...vals].sort((a, b) => (b.v ?? -1) - (a.v ?? -1) || a.i - b.i);
    const total = vals.reduce((a, x) => a + (x.v || 0), 0);
    return { ...t, idx: ti, rep: ranked[0].sym, members: ranked.map((x) => x.sym), total: total || null };
  });
}
/** Themes ordered by total assets (listed order when there's no data). */
export const themesBySize = () => [...themeRanking()].sort((a, b) => (b.total ?? -1) - (a.total ?? -1) || a.idx - b.idx);
/** Representatives of the n largest themes: one fund per exposure, so no SPY/VOO/IVV duplicates. */
export function largestETFs(n) {
  const has = themeRanking().some((t) => t.total);
  return { syms: themesBySize().slice(0, n).map((t) => t.rep), live: has, source: S.etfdb ? 'ETF Database + Yahoo' : has ? 'Yahoo' : 'built-in order' };
}
/** The theme a fund belongs to, with its ranking. */
export const themeOf = (sym) => (ETF_INFO[sym] ? themeRanking().find((t) => t.name === ETF_INFO[sym].theme) : null);

const AUM_KEY = 'mt.etfassets';
/** Last asset data seen, so startup can rank themes without waiting (fresh data loads in the background). */
export function useCachedETFAssets() {
  try {
    const c = JSON.parse(localStorage.getItem(AUM_KEY) || 'null');
    if (c) { S.etfdb = c.etfdb || null; S.aumCache = c.yahoo || {}; }
  } catch { /* storage disabled */ }
}
/** Fetch asset data (ETF Database table + Yahoo quotes for every theme fund) and remember it. */
export async function loadETFAssets() {
  if (!isLive()) return false;
  const [db] = await Promise.all([api('/api/etfaum', 120000).catch((e) => { S.etfdbErr = e.message; return null; }), ensureQX(ETF_ALL)]);
  if (db) S.etfdb = db.aum;
  const yahoo = Object.fromEntries(ETF_ALL.filter((s) => S.qx[s]).map((s) => {
    const q = S.qx[s];
    return [s, { netAssets: q.netAssets, sharesOutstanding: q.sharesOutstanding, regularMarketPrice: q.regularMarketPrice, fundFamily: q.fundFamily }];
  }));
  try { localStorage.setItem(AUM_KEY, JSON.stringify({ t: Date.now(), etfdb: S.etfdb, yahoo })); } catch { /* storage disabled */ }
  return true;
}

// ---------------------------------------------------------------- long histories
/** Weekly dividend-adjusted closes since inception, for many funds (screens). Resolves to the failures. */
export async function ensureLong(syms) {
  const need = syms.filter((s) => !S.long[s]);
  if (!need.length) return [];
  if (!isLive()) { need.forEach((s) => (S.long[s] = fromDaily(s))); return []; }
  const bad = [];
  for (let i = 0; i < need.length; i += 40) {
    const chunk = need.slice(i, i + 40);
    try {
      const j = await api('/api/long?syms=' + enc(chunk.join(',')), 90000);
      for (const s of chunk) {
        const x = j.series[s];
        if (x) S.long[s] = { pts: x.w.map(([t, v]) => ({ t, v })), first: x.first, name: x.name };
        else bad.push(s);
      }
    } catch { bad.push(...chunk); }
  }
  return bad;
}
/** Daily bars since inception for one symbol (comparisons). */
export async function ensureMax(sym) {
  if (S.maxBars[sym]) return true;
  if (!isLive() || S.csv.has(sym)) { S.maxBars[sym] = getBars(sym); return true; }
  const j = await api(`/api/history?sym=${enc(sym)}&range=max`, 90000);
  if (!j.bars || j.bars.length < 2) throw new Error('no full price history');
  S.maxBars[sym] = j.bars;
  S.maxEv[sym] = j.events || null;
  if (j.meta && j.meta.first) getMeta(sym).first = j.meta.first;
  return true;
}
/**
 * Daily bars since inception for the chart's MAX range (and panning past 10 years): the full history up to the
 * start of the regular 10-year series, then that series itself, so the latest bar keeps updating
 * with live quotes. Falls back to the 10-year series until ensureMax has loaded.
 */
const JOINED = {};
export function fullBars(sym) {
  const b = getBars(sym), m = S.maxBars[sym];
  if (!m || m === b || !b.length || !m.length || m[0].t >= b[0].t) return b;
  const c = JOINED[sym];
  if (c && c.m === m && c.b === b && c.n === b.length) return c.out; // the live tail updates in place
  const t0 = b[0].t;
  let i = 0;
  while (i < m.length && m[i].t < t0) i++;
  const out = m.slice(0, i).concat(b);
  JOINED[sym] = { m, b, n: b.length, out };
  return out;
}
/** Dividends and splits over the full history (loaded with ensureMax), else the 10-year ones. */
export const fullEvents = (sym) => S.maxEv[sym] || S.events[sym];
/** Splice today's live price onto a stored series so long-horizon numbers stay current. */
function withLatest(sym, pts) {
  const b = S.bars[sym];
  if (!b || !b.length || !pts.length) return pts;
  const last = b[b.length - 1], lp = pts[pts.length - 1], v = last.ac ?? last.c;
  if (last.t > lp.t) return [...pts, { t: last.t, v }];
  if (last.t === lp.t) return [...pts.slice(0, -1), { t: last.t, v }];
  return pts;
}
/** Total-return series: daily since inception if loaded, else daily 10Y. */
export function totalReturnSeries(sym) {
  const b = S.maxBars[sym] || getBars(sym);
  return withLatest(sym, b.map((x) => ({ t: x.t, v: x.ac ?? x.c })));
}
export const weeklySeries = (sym) => (S.long[sym] ? withLatest(sym, S.long[sym].pts) : null);

/** Offline: weekly points sampled from the simulated daily series. */
function fromDaily(sym) {
  const b = getBars(sym), pts = [];
  for (let i = 0; i < b.length; i += 5) pts.push({ t: b[i].t, v: b[i].ac ?? b[i].c });
  return { pts, first: b[0].t, name: getMeta(sym).name, sim: true };
}

/** Upcoming events for a symbol from its profile. */
export function nextEvents(sym) {
  const p = S.prof[sym], e = p && p.estimates && p.estimates.next;
  return e ? { earnings: e.earnings && e.earnings[0], exDiv: e.exDiv } : null;
}
