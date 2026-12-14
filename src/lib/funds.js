// Fund, analyst and cross-asset data: Yahoo profiles (fund holdings, analyst ratings, estimates,
// ownership), batch fund quotes (AUM, expense ratio), long histories for since-inception
// statistics. Offline (no data server) only prices are simulated; profile-based views say they need the server.
import { S, isLive, api, getMeta, getBars, quote } from './data.js';
import { ETF_INFO, ETF_CATS, LARGEST_FALLBACK } from './universe.js';

S.prof = {}; S.profErr = {}; S.qx = {}; S.qxErr = null; S.long = {}; S.maxBars = {};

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
/** Fund facts with sources: live Yahoo first, then the profile, then built-in approximations. */
export function fundFacts(sym) {
  const q = S.qx[sym] || {}, p = S.prof[sym] && S.prof[sym].fund, info = ETF_INFO[sym] || {};
  const er = q.netExpenseRatio ?? (p && p.expense);
  return {
    aum: q.netAssets ?? (p && p.aum) ?? null, er: er ?? info.er ?? null, erApprox: er == null && info.er != null,
    yld: q.trailingAnnualDividendYield ?? (p && p.yield) ?? null, first: q.first || (p && p.inception) || (S.long[sym] && S.long[sym].first) || getMeta(sym).first || null,
    cat: info.cat, what: info.what, name: q.longName || q.shortName || getMeta(sym).name,
  };
}
/** The n largest ETFs in the universe by live AUM; falls back to a built-in ranking. */
export function largestETFs(n) {
  const all = ETF_CATS.flatMap((c) => c.etfs.map((e) => e[0])).filter((s) => S.qx[s] && S.qx[s].netAssets);
  if (all.length >= 10) return { syms: all.sort((a, b) => S.qx[b].netAssets - S.qx[a].netAssets).slice(0, n), live: isLive() };
  return { syms: LARGEST_FALLBACK.slice(0, n), live: false };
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
  S.maxBars[sym] = j.bars;
  if (j.meta && j.meta.first) getMeta(sym).first = j.meta.first;
  return true;
}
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
