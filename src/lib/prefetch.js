// Background prefetch: while you look at one screen, the data behind the others loads quietly, so
// opening them later is instant instead of a wait. Everything goes through the same caches the
// screens use (price history in S.bars, profiles, financials, cachedApi), so nothing is fetched twice.
//
// Polite by design: four requests at a time, a short pause between them, nothing while the browser
// tab is hidden, and the server's own caches mean a second visitor costs almost nothing upstream.
import { S, isLive, ensureAll, ensureFin, cachedApi, getMeta } from './data.js';
import { ensureProfile, ensureQX, ensureLong, themesBySize } from './funds.js';
import { MONITORS, SECTOR_ETFS, BENCH, ETF_ALL, ECO } from './universe.js';

// four at a time: most answers now come from the server's warm cache, so this mainly shortens the
// background pass (about 90 histories) without adding load upstream
const CONCURRENCY = 4, GAP_MS = 60;
const queue = [];
const queued = new Set();
let running = 0;

function pump() {
  if (document.hidden) { setTimeout(pump, 3000); return; }
  while (running < CONCURRENCY && queue.length) {
    const { key, run } = queue.shift();
    running++;
    Promise.resolve().then(run).catch(() => { /* a failed prefetch just means the screen loads it on demand */ })
      .finally(() => { running--; queued.delete(key); setTimeout(pump, GAP_MS); });
  }
}

/** Queue tasks ([key, fn] pairs); `urgent` puts them ahead of everything already waiting. */
function add(tasks, urgent = false) {
  const fresh = tasks.filter(([key]) => !queued.has(key)).map(([key, run]) => ({ key, run }));
  fresh.forEach((t) => queued.add(t.key));
  if (urgent) queue.unshift(...fresh); else queue.push(...fresh);
  setTimeout(pump, 0);
}

/** Price histories in small batches, so one big list doesn't hog the queue. */
const histories = (name, syms, size = 4) => {
  const out = [];
  for (let i = 0; i < syms.length; i += size) {
    const part = syms.slice(i, i + size).filter((s) => !S.bars[s]);
    if (part.length) out.push([`hist:${name}:${i}`, () => ensureAll(part)]);
  }
  return out;
};
const monitorSyms = (kind) => MONITORS[kind].groups.flatMap(([, rows]) => rows.map((r) => r[0]));

/** Everything behind the top-level screens, roughly in the order people open them. */
export function prefetchScreens() {
  if (!isLive()) return;
  add([
    // MARKETS
    ['screen', () => cachedApi('/api/screen', 60e3, 120000)], // also starts the server's fundamentals download early
    ...histories('wei', monitorSyms('WEI')),
    ...histories('sect', [...SECTOR_ETFS.map((x) => x[0]), BENCH]),
    // MACRO
    ...histories('movw', monitorSyms('MOVW')),
    ['fred', () => cachedApi('/api/fred?ids=' + ECO.map((e) => e.id).join(','), 3600e3, 120000)],
    ...histories('fx', monitorSyms('WCRS')),
    ...histories('cmdty', monitorSyms('CMDTY')),
    ...histories('crypto', monitorSyms('CRYPTO')),
    ['qx:crypto', () => ensureQX(monitorSyms('CRYPTO'))],
    // ETFS
    ['qx:etf', () => ensureQX(ETF_ALL)],
    ['long:themes', () => ensureLong([...themesBySize().map((t) => t.rep), BENCH])],
  ]);
}

/**
 * The tabs of the security you're on, ahead of everything else. The two slow ones (insider trades
 * and earnings history read many SEC documents: 3-9 s cold) start at once in their own lane rather
 * than holding the queue's two slots, so the quick ones (financials, profile, filings) aren't stuck
 * behind them.
 */
const slowStarted = new Set();
export function prefetchSecurity(sym) {
  if (!isLive() || !sym) return;
  const t = getMeta(sym).type, enc = encodeURIComponent(sym);
  if (t === 'EQUITY' && !slowStarted.has(sym)) {
    slowStarted.add(sym);
    cachedApi(`/api/earnings?sym=${enc}`, 1800e3, 60000).catch(() => {});
    cachedApi(`/api/insiders?sym=${enc}`, 3600e3, 90000).catch(() => {});
  }
  const tasks = [[`prof:${sym}`, () => ensureProfile(sym)]];
  if (t === 'EQUITY') {
    tasks.push(
      [`fin:${sym}`, () => ensureFin(sym)],
      [`filings:${sym}`, () => cachedApi(`/api/filings?sym=${enc}`, 3600e3, 40000)],
      [`peers:${sym}`, () => cachedApi(`/api/peers?sym=${enc}`, 86400e3, 30000)], // Compare's suggestions
    );
  }
  add(tasks, true);
}

/** Previews of the newest headlines, so the news pop-up opens with the excerpt already there. */
export function prefetchArticles(links) {
  if (!isLive()) return;
  add(links.filter(Boolean).slice(0, 6).map((u) => [`art:${u}`, () => cachedApi('/api/article?url=' + encodeURIComponent(u), 86400e3, 20000)]));
}
