// App shell: five screens (Security, Markets, Macro, ETFs, Compare), each with tabs.
// Typing a ticker opens it; the short Bloomberg-style codes are optional shortcuts to tabs.
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import {
  S, isLive, api, cachedApi, preloadQuotes, ensure, ensureAll, getBars, getMeta, quote, dps, pollQuotes, loadMarketHours, loadUniverse, loadCurve,
  topHoldings, peersOf,
} from './lib/data.js';
import { parse, FUNCS, SCREENS, SEC_TABS, MKT_TABS, MACRO_TABS, SEC_CODE, MKT_CODE, MACRO_CODE, NAV_HINTS, secTabsFor, isSym } from './lib/commands.js';
import { fx, fpct, fsg, cls, sessionInfo, timeLabel, downloadCSV } from './lib/format.js';
import { SECTOR_ETFS, BENCH, WATCH, ETF_INFO, MONITORS } from './lib/universe.js';
import { ensureQX, ensureProfiles, loadETFAssets, useCachedETFAssets, themeOf, themesBySize } from './lib/funds.js';
import { EXP } from './lib/exporter.js';
import { Pane, ViewBoundary, Seg, useAsync, Loading } from './ui.jsx';
import { Watchlist, NewsPane, watchGroups } from './views/panes.jsx';
import { GPView } from './views/GP.jsx';
import { DESView } from './views/DES.jsx';
import { FAView } from './views/FA.jsx';
import { SECTView, YCRVView } from './views/Market.jsx';
import { ECOView, CFView, INSView, DVDView } from './views/Research.jsx';
import { SCRView } from './views/Screener.jsx';
import { ETFView, COMPView, FundDES, etfTabFromWords } from './views/Funds.jsx';
import { ANRView, EEView, HDSView } from './views/Analyst.jsx';
import { MONView } from './views/Cross.jsx';
import { MOVView, EARNView, useSP500 } from './views/Movers.jsx';
import { prefetchScreens, prefetchSecurity } from './lib/prefetch.js';
import { loadCalendar } from './lib/calendar.js';
import { NEWTAB, openInNewTab, openUrlInNewTab } from './lib/newtab.js';

const KEYS = { hist: 'mt.history', prefs: 'mt.prefs', watch: 'mt.watch' };
/**
 * The terminal reopens where you left off: the last screen and tab (saved in this browser as its link,
 * e.g. #MACRO/BTMM), and the last security for the ticker button. On a first visit it opens on the
 * largest company in the S&P 500. A shared link (#MSFT/GP…) always wins. OPEN_SYM is set by boot().
 */
let OPEN_SYM = null;
const lastViewed = () => { const a = lsGet(KEYS.prefs, {}).active; return typeof a === 'string' && isSym(a) ? a : null; };
const lastPage = () => { const p = lsGet(KEYS.prefs, {}).page; return typeof p === 'string' && p.startsWith('#') ? p : null; };

/**
 * Shareable links: the address bar always reflects what's on screen, e.g. #AAPL/GP (AAPL's chart),
 * #MKTS/MOST (movers), #MACRO/ECO (economy), #ETF/BONDS, #COMP/VOO,QQQ. Opening such a link, or
 * editing the hash, goes there. The codes are the same ones the command line accepts.
 */
const START_HASH = typeof location !== 'undefined' ? location.hash : '';
const codeOf = (tabs, name) => (tabs.find((t) => t[0] === name) || [])[1];
function hashFor(n) {
  if (n.screen === 'SEC') return `#${encodeURIComponent(n.active)}/${codeOf(SEC_TABS, n.secTab) || 'DES'}`;
  if (n.screen === 'MKTS') return `#MKTS/${codeOf(MKT_TABS, n.mktTab) || 'WEI'}`;
  if (n.screen === 'MACRO') return `#MACRO/${codeOf(MACRO_TABS, n.macroTab) || 'BTMM'}`;
  if (n.screen === 'ETF') return `#ETF/${encodeURIComponent(n.etfTab)}`;
  if (n.screen === 'COMP' && n.comp) return `#COMP/${n.comp.syms.map(encodeURIComponent).join(',')}`;
  return '';
}
/** The command a link stands for (run through the normal command router), or null. */
function commandForHash(h) {
  const raw = (h || '').replace(/^#/, '');
  if (/^run\//i.test(raw)) return decodeURIComponent(raw.slice(4)) || null; // a ⌘-clicked command
  const [a, b = ''] = raw.split('/').map((x) => decodeURIComponent(x).toUpperCase());
  if (!a) return null;
  if (a === 'MKTS' || a === 'MACRO') return b || a;
  if (a === 'ETF') return 'ETF ' + b;
  if (a === 'COMP') return b ? 'COMP ' + b.split(',').join(' ') : null;
  return isSym(a) ? `${b || 'DES'} ${a}` : null;
}
// storage left by the portfolio feature in earlier versions; cleared once at startup
const OLD_KEYS = ['mt.portfolio.v3', 'mt.portfolio.v2', 'mt.portfolio', 'nokey-terminal.portfolio'];
/** Your own watchlist tickers, saved in this browser. */
const savedWatch = () => { const w = lsGet(KEYS.watch, []); return Array.isArray(w) ? w.filter((s) => typeof s === 'string' && isSym(s)).slice(0, 60) : []; };
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
// the screen you were on last time, read before the app starts saving the current screen over it
const START_PAGE = lastPage();
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage disabled */ } };
// suggestions while typing: plain words for screens and tabs first, then the commands
const HINTS = [...NAV_HINTS, ...FUNCS.filter((f) => f[0] !== 'TICKER').map((f) => [f[3], f[2]])];
const MKT_SYMS = { INDICES: 'WEI', OVERVIEW: 'MOVW', CURRENCIES: 'WCRS', COMMODITIES: 'CMDTY', CRYPTO: 'CRYPTO' };


/** Tooltip for the NYSE badge: today's real hours from Yahoo when known, else the standard hours. */
function sessionTitle(s) {
  if (!s.known) return 'Regular NYSE session, 9:30–16:00 ET (holidays not known yet)';
  const hm = (sec) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(sec * 1000));
  if (s.next) return `Closed · next regular session opens ${hm(s.next)} ET (Yahoo Finance)`;
  return `Regular session today: ${s.len === 390 ? '9:30–16:00 ET' : `early close, ${Math.floor(s.len / 60)}h ${String(s.len % 60).padStart(2, '0')}m session`} (Yahoo Finance)`;
}
function Clocks() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(id); }, []);
  const f = (tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const s = sessionInfo(now);
  return (
    <div className="clocks">
      <span className={'mkt ' + (s.open ? 'pos' : 'neg')} title={sessionTitle(s)}>{s.open ? 'NYSE OPEN' : 'NYSE CLOSED'}</span>
      {[['NY', 'America/New_York'], ['LDN', 'Europe/London'], ['TYO', 'Asia/Tokyo']].map(([k, tz]) => <span key={k} className="clk"><b>{k}</b>{f(tz)}</span>)}
    </div>
  );
}

/** Tab strip shared by the screens. */
const Tabs = ({ tabs, val, set, right }) => (
  <div className="tabs">{tabs.map((t) => <button key={t} className={'tab' + (t === val ? ' on' : '')} onClick={() => set(t)}>{t}</button>)}<span className="sp" />{right}</div>
);

// ---------------------------------------------------------------- SECURITY
function SecurityScreen({ sym, tab, setTab, tick, tf, setTf, gpOpt, setGpOpt, onPick, onCmd, watching }) {
  const m = getMeta(sym), q = quote(sym), dp = dps(sym), tabs = secTabsFor(m.type), t = tabs.includes(tab) ? tab : 'OVERVIEW';
  let body;
  switch (t) {
    case 'CHART': body = <GPView syms={[sym]} tf={tf} onTf={setTf} tick={tick} opt={gpOpt} setOpt={setGpOpt} />; break;
    case 'FINANCIALS': body = <FAView key={sym} sym={sym} />; break;
    case 'ANALYSTS': body = <div><ANRView key={sym} sym={sym} tick={tick} /><EEView key={sym + 'e'} sym={sym} tick={tick} /></div>; break;
    case 'OWNERSHIP & FILINGS': body = <div><HDSView key={sym} sym={sym} tick={tick} /><INSView key={sym + 'i'} sym={sym} /><CFView key={sym + 'f'} sym={sym} /></div>; break;
    default: body = (
      <div>
        {m.type === 'ETF' ? <FundDES key={sym} sym={sym} tick={tick} onPick={onPick} onCmd={onCmd} /> : <DESView key={sym} sym={sym} tick={tick} onCmd={onCmd} />}
        {(m.type === 'EQUITY' || m.type === 'ETF') && <DVDView key={sym + 'd'} sym={sym} embedded />}
      </div>
    );
  }
  const compareWith = ETF_INFO[sym] ? `COMP ${sym}` : `COMP ${sym} ${BENCH}`;
  return (
    <div className="fill">
      <div className="sech">
        <span className="amb b big">{sym}{/^[A-Z0-9-]+$/.test(sym) && (m.type === 'EQUITY' || m.type === 'ETF') ? ' US Equity' : { INDEX: ' Index', RATE: ' Index', FX: ' Curncy', CRYPTO: ' Curncy', FUT: ' Comdty' }[m.type] || ''}</span><span className="w ell" style={{ maxWidth: 320 }}>{m.name}</span>
        <span className="w b">{fx(q.last, dp)}</span><span className={cls(q.chg)}>{fsg(q.chg, dp)} ({fpct(q.pct)})</span>
        <span className="mut">{m.type}{m.exch ? ' · ' + m.exch : ''}</span>
        <span className="sp" />
        {/* the way into Compare: styled as the header's main action, and saying what it compares against */}
        <button className="btn cmp-cta" title={ETF_INFO[sym]
          ? 'Compare with similar funds: returns, risk, growth of $10K, drawdowns, holdings overlap and more. Add up to six tickers.'
          : 'Compare with the S&P 500: returns, risk, beta, growth of $10K, drawdowns, valuation and more. Add peers or swap the benchmark, up to six tickers.'}
          onClick={() => onCmd(compareWith)}>⇄ COMPARE <span>{ETF_INFO[sym] ? 'SIMILAR FUNDS' : 'VS S&P 500'}</span> ▸</button>
        <button className={'btn' + (watching ? ' on' : '')} title={watching ? 'In your watchlist: click to remove' : 'Add to MY LIST at the top of the watchlist'} onClick={() => onCmd(`WATCH ${watching ? 'DEL' : 'ADD'} ${sym}`)}>{watching ? '✓ WATCHING' : '+ WATCH'}</button>
      </div>
      <Tabs tabs={tabs} val={t} set={setTab} />
      <ViewBoundary key={sym + t}>{body}</ViewBoundary>
    </div>
  );
}

// ---------------------------------------------------------------- MARKETS
/** MARKETS and MACRO: the same tabbed screen with different tabs. */
function MarketsScreen({ tabs, tab: tab0, setTab, load, onPick, tick, mine }) {
  const tab = tabs.some((x) => x[0] === tab0) ? tab0 : tabs[0][0];
  const st = useAsync(async () => {
    const kind = MKT_SYMS[tab];
    if (kind) {
      const syms = MONITORS[kind].groups.flatMap(([, rows]) => rows.map((r) => r[0]));
      await Promise.all([load(syms), kind === 'CRYPTO' ? ensureQX(syms) : null]);
    } else if (tab === 'SECTORS') await load([...SECTOR_ETFS.map((x) => x[0]), BENCH]);
    return true;
  }, [tab]);
  let body;
  if (st.loading) body = <Loading what={tab} />;
  else if (MKT_SYMS[tab]) body = <MONView key={tab} kind={MKT_SYMS[tab]} onPick={onPick} tick={tick} onTab={setTab} />;
  else if (tab === 'SECTORS') body = <SECTView onPick={onPick} tick={tick} />;
  else if (tab === 'RATES') body = <YCRVView tick={tick} />;
  else if (tab === 'SCREENER') body = <SCRView onPick={onPick} />;
  else if (tab === 'MOVERS') body = <MOVView onPick={onPick} mine={mine} />;
  else if (tab === 'EARNINGS') body = <EARNView onPick={onPick} mine={mine} />;
  else body = <ECOView tick={tick} />;
  return <div className="fill"><Tabs tabs={tabs.map((x) => x[0])} val={tab} set={setTab} /><ViewBoundary key={tab}>{body}</ViewBoundary></div>;
}

// ---------------------------------------------------------------- app
function App() {
  const first = OPEN_SYM || topHoldings()[0]?.sym || 'SPY';
  const prefs = lsGet(KEYS.prefs, {});
  const [active, setActive] = useState(first);
  const [screen, setScreen] = useState('SEC');
  const [secTab, setSecTab] = useState(prefs.secTab || 'CHART');
  const [mktTab, setMktTab] = useState('INDICES');
  const [macroTab, setMacroTab] = useState('OVERVIEW');
  const [etfTab, setEtfTab] = useState('ALL');
  const [comp, setComp] = useState(null);
  const [tf, setTf] = useState('1Y');
  const [tick, setTick] = useState(0);
  const [status, setStatus] = useState(null);
  const [modal, setModal] = useState(null);
  const [pane, setPane] = useState(2);
  const [newsMode, setNewsMode] = useState('SYM');
  // chart options (style, volume panel, event markers) are remembered between visits
  const [gpOpt, setGpOpt] = useState(() => { const g = prefs.gp || {}; return { style: g.style || 'AUTO', vol: g.vol !== false && g.lower !== 'NONE', ev: g.ev }; });
  const [hist, setHist] = useState(() => lsGet(KEYS.hist, []));
  const [myList, setMyList] = useState(() => savedWatch());
  const [cmd, setCmd] = useState(''), [hIdx, setHIdx] = useState(-1), [focus, setFocus] = useState(false), [showH, setShowH] = useState(false);
  const [search, setSearch] = useState([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const ref = useRef({});
  ref.current = { active, screen, secTab, comp, modal, pane, myList, mktTab, macroTab };

  // ---- back/forward navigation: every change of screen, security, tab or comparison is a step.
  // Steps are mirrored into the browser history, so the ◀ ▶ buttons, Alt+← / Alt+→, the
  // browser's own buttons and trackpad swipes all walk through the same list.
  const nav = { screen, active, secTab, mktTab, macroTab, etfTab, comp };
  const keyOf = (n) => [n.screen, n.active, n.secTab, n.mktTab, n.macroTab, n.etfTab, n.comp && n.comp.id].join('|');
  const navKey = keyOf(nav);
  const hist2 = useRef({ back: [], fwd: [], prev: null, prevKey: null, restoring: false });
  const [canNav, setCanNav] = useState({ back: false, fwd: false });
  // phone-width screens get a shorter command-line placeholder (the layout itself is CSS)
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width:700px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width:700px)'), on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const syncNav = () => { const h = hist2.current; setCanNav({ back: h.back.length > 0, fwd: h.fwd.length > 0 }); };
  useEffect(() => {
    const h = hist2.current;
    if (h.prev && !h.restoring && h.prevKey !== navKey) {
      h.back.push(h.prev); h.fwd = [];
      if (h.back.length > 100) h.back.shift();
      try { window.history.pushState({ mt: h.back.length }, '', hashFor(nav) || location.pathname + location.search); } catch (e) { /* history API unavailable */ }
    } else {
      // first screen, or a step back/forward: keep the address in step without adding an entry
      try { window.history.replaceState({ ...(window.history.state || {}), mt: h.back.length }, '', hashFor(nav) || location.pathname + location.search); } catch (e) { /* history API unavailable */ }
    }
    h.restoring = false;
    h.prev = nav; h.prevKey = navKey;
    syncNav();
  }, [navKey]);
  const restore = (s) => {
    const h = hist2.current;
    h.restoring = keyOf(s) !== h.prevKey;
    setScreen(s.screen); setActive(s.active); setSecTab(s.secTab); setMktTab(s.mktTab); setMacroTab(s.macroTab);
    setEtfTab(s.etfTab); setComp(s.comp); setPane(2);
  };
  const stepBack = () => { const h = hist2.current, s = h.back.pop(); if (!s) return; h.fwd.push(h.prev); restore(s); syncNav(); };
  const stepFwd = () => { const h = hist2.current, s = h.fwd.pop(); if (!s) return; h.back.push(h.prev); restore(s); syncNav(); };
  const stepRef = useRef(null);
  stepRef.current = { stepBack, stepFwd };
  useEffect(() => {
    // each browser entry records how many steps lie behind it, which tells back from forward
    const on = (e) => {
      // an entry we didn't make (a hash typed or pasted into the address bar): go where it points
      if (!e.state || e.state.mt == null) { const c = commandForHash(location.hash); if (c) runRef.current(c); return; }
      const at = (e.state && e.state.mt) || 0, n = hist2.current.back.length;
      if (at < n) stepRef.current.stepBack(); else if (at > n) stepRef.current.stepFwd();
    };
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  // go through the browser history when possible so it stays in step with our list
  const goBack = () => { if (!hist2.current.back.length) return; try { window.history.back(); } catch (e) { stepBack(); } };
  const goFwd = () => { if (!hist2.current.fwd.length) return; try { window.history.forward(); } catch (e) { stepFwd(); } };
  const goRef = useRef(null);
  goRef.current = { goBack, goFwd };

  const note = (m) => setStatus({ msg: m, err: false, id: Date.now() });
  const err = (m) => setStatus({ msg: m, err: true, id: Date.now() });

  useEffect(() => lsSet(KEYS.watch, myList), [myList]);
  useEffect(() => lsSet(KEYS.prefs, { gp: gpOpt, secTab, active, page: hashFor(nav) }), [gpOpt, secTab, active, screen, mktTab, macroTab, etfTab, comp]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!status) return; const id = setTimeout(() => setStatus(null), status.err ? 9000 : 5000); return () => clearTimeout(id); }, [status]);
  useEffect(() => { if (S.bootWarn) err(S.bootWarn); }, []);
  // opened from a shared link, or reopening where you left off: go there once the page is up
  useEffect(() => { const c = commandForHash(START_HASH) || (!START_HASH && commandForHash(START_PAGE)); if (c) setTimeout(() => runRef.current(c), 0); }, []);
  // refresh the ETF ranking (ETFS screen, theme lookups) without holding up startup
  useEffect(() => { loadETFAssets().then((ok) => ok && setTick((t) => t + 1)); }, []);
  // today's S&P 500 movers for the watchlist, refreshed every 30 seconds
  const movers = useSP500(30000);
  // background loading: the current security's tabs first, then every other screen's data, so
  // switching screens later doesn't mean waiting (see lib/prefetch.js)
  // (the first time, after a pause, so the watchlist's histories get the connection first)
  const firstPrefetch = useRef(true);
  useEffect(() => { const id = setTimeout(() => prefetchSecurity(active), firstPrefetch.current ? 2500 : 600); firstPrefetch.current = false; return () => clearTimeout(id); }, [active]);
  // staged loading after the page is up: the watchlist first (it's on screen), then the Treasury
  // curve and the S&P 500 top ten, then everything behind the other screens (lib/prefetch.js)
  useEffect(() => {
    if (!isLive()) return;
    let on = true;
    (async () => {
      const watch = [...new Set([...savedWatch(), ...WATCH.flatMap((g) => g.syms)])];
      const bad = await ensureAll(watch);
      if (!on) return;
      setTick((t) => t + 1);
      if (bad.length) err(`NO DATA FOR ${bad.join(', ')} (Yahoo Finance)`);
      await Promise.all([loadCurve(), loadCalendar(), ensureAll(topHoldings().map((h) => h.sym))]);
      if (!on) return;
      setTick((t) => t + 1);
      prefetchScreens();
    })();
    return () => { on = false; };
  }, []);

  // Live quotes for what's on screen: the watchlist, the open security and the current screen's
  // instruments, every 5 s (10 s on the hosted version, which many visitors share). Nothing is
  // polled while the browser tab is hidden; the screen catches up the moment it's shown again.
  // Anything not on screen refreshes as soon as it's opened.
  const onScreen = () => {
    const c = ref.current, out = new Set([BENCH, c.active, ...c.myList, ...WATCH.flatMap((g) => g.syms)]);
    if (c.screen === 'MKTS' || c.screen === 'MACRO') {
      const tab = c.screen === 'MKTS' ? c.mktTab : c.macroTab, kind = MKT_SYMS[tab];
      if (kind) MONITORS[kind].groups.forEach(([, rows]) => rows.forEach((r) => out.add(r[0])));
      if (tab === 'SECTORS') SECTOR_ETFS.forEach((x) => out.add(x[0]));
    }
    if (c.screen === 'COMP' && c.comp) c.comp.syms.forEach((s) => out.add(s));
    return [...out];
  };
  const pollRef = useRef(null);
  useEffect(() => {
    if (isLive()) {
      let running = false, fails = 0;
      const every = S.server && S.server.hosted ? 10000 : 5000;
      // one slow poll (e.g. while many histories download) is normal; warn only if two in a row fail
      const f = () => {
        if (running || document.hidden) return;
        running = true;
        pollQuotes(onScreen()).then(() => { fails = 0; setTick((t) => t + 1); }).catch((e) => { if (++fails >= 2) err('QUOTE REFRESH FAILED: ' + e.message); }).finally(() => { running = false; });
      };
      pollRef.current = f;
      f();
      const id = setInterval(f, every);
      const vis = () => { if (!document.hidden) f(); };
      document.addEventListener('visibilitychange', vis);
      // the Treasury curve is daily data: re-check it hourly so a page left open stays current
      const cid = setInterval(() => Promise.all([loadCurve(), loadCalendar()]).then(() => setTick((t) => t + 1)), 3600e3);
      return () => { clearInterval(id); clearInterval(cid); document.removeEventListener('visibilitychange', vis); pollRef.current = null; };
    }
    return undefined;
  }, []);
  // switching screen, tab, security or comparison refreshes its quotes right away instead of at the next tick
  useEffect(() => { if (pollRef.current) setTimeout(() => pollRef.current && pollRef.current(), 50); }, [screen, active, mktTab, macroTab, comp]);

  // ---- loading helpers
  const need = async (list) => {
    const pend = list.filter((x) => !(S.bars[x] && S.bars[x].length));
    if (!pend.length) return true;
    setBusy(true); note('LOADING ' + pend.join(' ') + ' …');
    const bad = await ensureAll(pend);
    setBusy(false);
    if (bad.length) { err(`NO DATA FOR ${bad.join(', ')} · check the Yahoo symbol (e.g. BRK-B, ^GSPC, EURUSD=X)`); return false; }
    setStatus(null);
    return true;
  };
  const needSome = async (list) => {
    setBusy(true);
    const bad = await ensureAll(list);
    setBusy(false);
    if (bad.length) err('NO DATA FOR ' + bad.join(', '));
    return list.filter((x) => !bad.includes(x));
  };
  const openSec = (s, tab) => { setActive(s); if (tab) setSecTab(tab); setScreen('SEC'); setPane(2); };
  // the COMP command needs two tickers; the Compare editor may go down to one (you removed the rest)
  const openComp = async (list, tab0, note2, min = 2) => {
    list = await needSome([...new Set(list)].slice(0, 6));
    if (list.length < min) { err(min > 1 ? 'COMPARE needs at least two tickers with data' : 'NO DATA FOR THAT TICKER'); return; }
    setComp({ syms: list, tab0, note: note2, id: Date.now() }); setScreen('COMP'); setPane(2);
  };

  async function run(raw) {
    // ⌘-clicked (e.g. COMPARE ▸ or a card heading): open the result in a new browser tab instead
    if (NEWTAB.on && raw && !/^(HELP|EXPORT|WATCH)\b/i.test(String(raw).trim())) { openInNewTab(String(raw).trim()); return; }
    const P = parse(raw);
    if (!P) return;
    setHist((h) => { const nh = [...h.filter((x) => x !== P.raw), P.raw].slice(-80); lsSet(KEYS.hist, nh); return nh; });
    const cur = ref.current, sym0 = P.syms[0] || cur.active, fn = P.fn;
    if (fn === 'HELP') { setModal({ type: 'help' }); return; }
    if (fn === 'TICKER') { if (await need([sym0])) openSec(sym0); return; }

    // security tabs (DES, GP, FA, ANR, EE, HDS, INS, DVD, CF)
    if (SEC_CODE[fn]) {
      if (fn === 'GP' && P.syms.length > 1) { await openComp(P.syms, 'GROWTH'); return; }
      const sy = P.syms[0] || cur.active;
      if (fn === 'GP' && P.tf) setTf(P.tf);
      if (await need([sy])) openSec(sy, SEC_CODE[fn]);
      return;
    }
    if (MKT_CODE[fn] || fn === 'MKTS') { if (MKT_CODE[fn]) setMktTab(MKT_CODE[fn]); setScreen('MKTS'); setPane(2); return; }
    if (MACRO_CODE[fn] || fn === 'MACRO') { if (MACRO_CODE[fn]) setMacroTab(MACRO_CODE[fn]); setScreen('MACRO'); setPane(2); return; }
    switch (fn) {
      case 'ETF': { const t = etfTabFromWords(P.raw.split(' ').slice(1)); if (t) setEtfTab(t); setScreen('ETF'); setPane(2); return; }
      case 'COMP': case 'CORR': case 'RV': {
        let list = [...new Set(P.syms)], why = null;
        if (list.length < 2) {
          const s = list[0] || cur.active, info = ETF_INFO[s];
          if (fn === 'CORR') { list = ['SPY', 'EFA', 'TLT', 'HYG', 'GLD', 'UUP']; why = 'Major asset classes: U.S. stocks, international stocks, Treasuries, high-yield credit, gold, the dollar (correlation is on SUMMARY)'; }
          else if (fn === 'RV' && peersOf(s)) { list = peersOf(s); why = `${s} and the largest S&P 500 companies in its sector`; }
          else if (info) {
            const others = themesBySize().filter((t) => t.group === info.group && t.name !== info.theme).slice(0, 2).map((t) => t.rep);
            const own = themeOf(s);
            list = [s, ...(own && own.rep !== s ? [own.rep] : []), ...others].slice(0, 3);
            why = own && own.rep !== s ? `${s} vs ${own.rep} (largest ${info.theme} fund) and the next-largest ${info.group === 'U.S. STOCKS' ? 'U.S. stock' : info.group.toLowerCase()} theme` : `${s} (${info.theme}) vs the two largest other ${info.group === 'U.S. STOCKS' ? 'U.S. stock' : info.group.toLowerCase()} themes`;
          }
          else list = [s, BENCH];
        }
        await openComp(list, fn === 'RV' ? 'VALUATION' : null, why);
        if (why) note(why);
        return;
      }
      case 'NEWS': if (await need([sym0])) { setActive(sym0); setNewsMode('SYM'); setPane(3); } return;
      case 'WATCH': {
        const sub = P.args[0], list = [...new Set(P.args.slice(1).map((x) => x.toUpperCase()).filter(isSym))];
        if (sub === 'ADD') {
          if (!list.length) { err('USAGE: WATCH ADD <TICKER> [TICKER …]'); return; }
          const fresh = list.filter((s) => !cur.myList.includes(s)), ok = [];
          for (const s of fresh) if (await need([s])) ok.push(s);
          if (ok.length) { setMyList((l) => [...l, ...ok.filter((s) => !l.includes(s))]); note(`ADDED ${ok.join(', ')} TO MY LIST`); }
          else if (!fresh.length) note(`${list.join(', ')} ALREADY IN MY LIST`);
          return;
        }
        if (sub === 'DEL' || sub === 'REMOVE') {
          const gone = list.filter((s) => cur.myList.includes(s));
          if (!gone.length) { err(`${list.join(', ') || '?'} NOT IN MY LIST`); return; }
          setMyList((l) => l.filter((s) => !gone.includes(s))); note(`REMOVED ${gone.join(', ')} FROM MY LIST`);
          return;
        }
        if (sub === 'CLEAR') { setMyList([]); note('MY LIST CLEARED'); return; }
        if (sub) { err('WATCH subcommands: ADD, DEL, CLEAR'); return; }
        setPane(1);
        return;
      }
      case 'EXPORT': {
        if (!EXP.view) { err('Nothing to export on this screen'); return; }
        const d = EXP.view(); downloadCSV(d.name, d.header, d.rows); note(`EXPORTED ${d.name}.csv (${d.rows.length} rows)`);
        return;
      }
      default:
        err(`UNKNOWN COMMAND "${P.raw}" · type a ticker, or HELP`);
    }
  }
  const runRef = useRef(run);
  runRef.current = run;

  // ---- keyboard
  useEffect(() => {
    const h = (e) => {
      const ae = document.activeElement, inInput = ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName);
      if (e.key === 'Escape') { if (ref.current.modal) setModal(null); inputRef.current && inputRef.current.focus(); return; }
      if (e.key === '/' && !inInput) { e.preventDefault(); inputRef.current && inputRef.current.focus(); return; }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.altKey && (!inInput || !e.target.value)) { e.preventDefault(); goRef.current[e.key === 'ArrowLeft' ? 'goBack' : 'goFwd'](); return; }
      const fk = { F1: 'HELP', F2: 'MKTS', F3: 'MACRO', F4: 'ETF' }[e.key]; // F5 stays the browser's reload
      if (fk) { e.preventDefault(); runRef.current(fk); return; }
      if (!inInput && ref.current.pane === 1 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const list = watchGroups(ref.current.myList).flatMap((g) => g.syms), i = list.indexOf(ref.current.active);
        const j = Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i) + (e.key === 'ArrowDown' ? 1 : -1)));
        runRef.current(list[j]);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  useEffect(() => { inputRef.current && inputRef.current.focus(); }, []);

  // ---- ticker search (live): debounced Yahoo lookup for a single word that isn't a command
  const q0 = cmd.trim().toUpperCase();
  useEffect(() => {
    if (!isLive() || !focus || q0.length < 2 || q0.includes(' ')) { setSearch([]); return; }
    let on = true;
    const id = setTimeout(() => api('/api/search?q=' + encodeURIComponent(q0), 8000).then((j) => on && setSearch(j.results || [])).catch(() => on && setSearch([])), 250);
    return () => { on = false; clearTimeout(id); };
  }, [q0, focus]);
  const fnMatches = q0 ? HINTS.filter((h) => h[0].startsWith(q0.split(' ')[0]) && h[0] !== q0).slice(0, 5) : [];
  const onKey = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // Numbered menus: a tab's number (shown as "1) OVERVIEW  2) CHART …") opens that tab of the current screen.
      const n = /^\d{1,2}$/.test(cmd.trim()) ? +cmd.trim() : 0;
      const tabEls = n ? document.querySelectorAll('.p-work .tabs .tab') : [];
      if (n >= 1 && n <= tabEls.length) tabEls[n - 1].click(); else run(cmd);
      setCmd(''); setHIdx(-1); setShowH(false);
    }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (!hist.length) return; const ni = hIdx < 0 ? hist.length - 1 : Math.max(0, hIdx - 1); setHIdx(ni); setCmd(hist[ni]); setShowH(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (hIdx < 0) return; const ni = hIdx + 1; if (ni >= hist.length) { setHIdx(-1); setCmd(''); } else { setHIdx(ni); setCmd(hist[ni]); } }
    else if (e.key === 'Tab') { e.preventDefault(); const pick = search[0] ? search[0].sym : fnMatches[0] ? fnMatches[0][0] + ' ' : null; if (pick) setCmd(pick); }
    else if (e.key === 'Escape') { setCmd(''); setHIdx(-1); }
  };
  const runSearch = (s) => run(/^[A-Z]+$/.test(s) && parse(s) && parse(s).fn !== 'TICKER' ? s + ' US' : s);

  const pick = (s, fn) => {
    if (NEWTAB.on) { openInNewTab(fn ? `${fn} ${s}` : s); return; }
    ensure(s).then(() => run(fn ? `${fn} ${s}` : s)).catch((e) => err(`${s}: ${e.message}`));
  };
  const goScreen = (k) => {
    if (NEWTAB.on) { openInNewTab(k === 'SEC' ? active : k === 'MKTS' ? codeOf(MKT_TABS, mktTab) || 'MKTS' : k === 'MACRO' ? codeOf(MACRO_TABS, macroTab) || 'MACRO' : k === 'ETF' ? 'ETF ' + etfTab : 'MKTS'); return; }
    if (k === 'COMP' && !comp) { run(ETF_INFO[active] ? `COMP ${active}` : `COMP ${active} ${BENCH}`); return; }
    setScreen(k); setPane(2);
  };

  // tab switches, wrapped so a ⌘-click opens that tab in a new browser tab
  const tabNav = (set, cmdFor) => (t) => (NEWTAB.on ? openInNewTab(cmdFor(t)) : set(t));
  const setSecTabNav = tabNav(setSecTab, (t) => `${codeOf(SEC_TABS, t) || 'DES'} ${active}`);
  const setMktTabNav = tabNav(setMktTab, (t) => codeOf(MKT_TABS, t) || 'MKTS');
  const setMacroTabNav = tabNav(setMacroTab, (t) => codeOf(MACRO_TABS, t) || 'MACRO');

  // ---- workspace
  EXP.view = null;
  // MY LIST names, highlighted on MOVERS and EARNINGS
  const mine = useMemo(() => new Set(myList), [myList]);
  let vp;
  if (screen === 'SEC') vp = <SecurityScreen sym={active} tab={secTab} setTab={setSecTabNav} tick={tick} tf={tf} setTf={setTf} gpOpt={gpOpt} setGpOpt={setGpOpt} onPick={pick} onCmd={run} watching={myList.includes(active)} />;
  else if (screen === 'COMP' && comp) vp = <COMPView key={comp.id} syms={comp.syms} tab0={comp.tab0} note={comp.note} onPick={pick} tick={tick} onChange={(list, tab) => (NEWTAB.on ? openInNewTab('COMP ' + list.join(' ')) : openComp(list, tab, undefined, 1))} />;
  else if (screen === 'MKTS') vp = <MarketsScreen tabs={MKT_TABS} tab={mktTab} setTab={setMktTabNav} load={needSome} onPick={pick} tick={tick} mine={mine} />;
  else if (screen === 'MACRO') vp = <MarketsScreen tabs={MACRO_TABS} tab={macroTab} setTab={setMacroTabNav} load={needSome} onPick={pick} tick={tick} mine={mine} />;
  else vp = <ETFView tab={etfTab} onPick={pick} onCmd={run} tick={tick} />;
  const scrBar = (
    <span className="scrbar">
      {/* COMPARE isn't a starting point (it needs securities picked first), so it's opened from a security, an ETF list or COMP, not from here */}
      {SCREENS.filter(([k]) => k !== 'COMP').map(([k, l]) => <button key={k} className={'scr' + (k === 'SEC' ? ' sec' : '') + (screen === k || (k === 'SEC' && screen === 'COMP') ? ' on' : '')} title={k === 'SEC' ? active : undefined} onClick={() => goScreen(k)}>{k === 'SEC' ? active : l}</button>)}
    </span>
  );
  const showHints = focus && showH && q0 && (fnMatches.length || search.length);

  return (
    <div className="app">
      <header className="top">
        <span className="navbtns">
          <button className="scr nav" disabled={!canNav.back} title="Back (Alt+←)" onClick={goBack}>◀</button>
          <button className="scr nav" disabled={!canNav.fwd} title="Forward (Alt+→)" onClick={goFwd}>▶</button>
        </span>
        <span className="badge">TERMINAL</span>
        <div className={'cmdwrap' + (focus ? ' f' : '')}>
          <span className="prompt">{busy ? <span className="blink">■</span> : null}&gt;</span>
          <input ref={inputRef} className="cmd" value={cmd} spellCheck={false} autoComplete="off" aria-label="Command"
            onChange={(e) => { setCmd(e.target.value); setHIdx(-1); setShowH(true); }} onKeyDown={onKey} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
            placeholder={narrow ? 'Ticker or command (HELP)' : 'Type a ticker (NVDA, VOO, EURUSD, GOLD…) · COMP VOO QQQ · HELP'} />
          {showHints ? (
            <div className="hints">
              {search.length > 0 && <div className="hh">SECURITIES</div>}
              {search.map((r) => <div key={r.sym} className="hint" onMouseDown={(e) => { e.preventDefault(); runSearch(r.sym); setCmd(''); setShowH(false); }}><b>{r.sym}</b><span>{r.name} · {r.type} · {r.exch}</span></div>)}
              {fnMatches.length > 0 && <div className="hh">COMMANDS</div>}
              {fnMatches.map((h) => <div key={h[0]} className="hint" onMouseDown={(e) => { e.preventDefault(); run(h[0]); setCmd(''); setShowH(false); }}><b>{h[0]}</b><span>{h[1]}</span></div>)}
            </div>
          ) : null}
        </div>
        {scrBar}
        <Clocks />
      </header>
      <main className="grid">
        <Pane n={1} title="WATCHLIST" cls="p-watch" act={pane === 1} onFocus={() => setPane(1)} right={<span className="lb">● LIVE</span>}>
          <Watchlist active={active} onPick={pick} onCmd={run} tick={tick} mine={myList} movers={movers.data ? movers.data.rows : null} moversErr={movers.err} />
        </Pane>
        <Pane n={2} title={SCREENS.find((x) => x[0] === screen)[1]} cls="p-work" act={pane === 2} onFocus={() => setPane(2)} right={<><button className="btn lnk" title="Copy a link to this screen (the address bar always has it too)" onClick={() => {
          const u = location.href; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(() => note('LINK COPIED · ' + location.hash), () => note('LINK: ' + u));
        }}>LINK</button><button className="btn exp" title="Download this table as CSV" onClick={() => run('EXPORT')}>EXPORT</button></>}>
          <ViewBoundary key={screen}>{vp}</ViewBoundary>
        </Pane>
        <Pane n={3} title="NEWS" cls="p-news" ctx={newsMode === 'MACRO' ? 'MARKETS' : active} act={pane === 3} onFocus={() => setPane(3)}
          right={<Seg opts={[['SYM', active.length > 8 ? 'TICKER' : active], ['MACRO', 'MARKETS']]} val={newsMode} set={setNewsMode} />}>
          <NewsPane sym={active} mode={newsMode} tick={tick} onOpen={(it) => (NEWTAB.on && it.link ? openUrlInNewTab(it.link) : setModal({ type: 'news', it }))} />
        </Pane>
      </main>
      <footer className="bottom">
        <span className="lb"><span className="dot" />LIVE DATA</span>
        <span className="mut">{S.lastPoll ? 'QUOTES ' + S.lastPoll.toLocaleTimeString('en-GB', { hour12: false }) : 'CONNECTING'}</span>
        {status && <span className={'msg ' + (status.err ? 'neg' : 'dim')}>{status.err ? '⚠ ' : '› '}{status.msg}</span>}
        <span className="shorts">
          {[['F1', 'HELP'], ['F2', 'MARKETS', 'MKTS'], ['F3', 'MACRO'], ['F4', 'ETFS', 'ETF']].map(([k, l, c]) => <button key={k} className="sk" onClick={() => run(c || l)}>{k}<span>{l}</span></button>)}
        </span>
      </footer>
      {/* Phones show one pane at a time; this bar switches between them (hidden on wider screens). */}
      <nav className="mtabs" aria-label="Screens">
        {[
          ['WATCH', () => setPane(1), pane === 1],
          [active, () => goScreen('SEC'), pane === 2 && (screen === 'SEC' || screen === 'COMP')],
          ['MKTS', () => goScreen('MKTS'), pane === 2 && screen === 'MKTS'],
          ['MACRO', () => goScreen('MACRO'), pane === 2 && screen === 'MACRO'],
          ['ETFS', () => goScreen('ETF'), pane === 2 && screen === 'ETF'],
          ['NEWS', () => setPane(3), pane === 3],
        ].map(([l, go, on], i) => <button key={i} className={'mtab' + (on ? ' on' : '')} aria-current={on ? 'page' : undefined} onClick={go}>{l}</button>)}
      </nav>
      {modal && <Modal modal={modal} close={() => setModal(null)} run={run} />}
    </div>
  );
}

/** The opening paragraphs of a story (fetched by the server, about 120 words), or the feed's one-line summary until then / if the site can't be read. */
function NewsExcerpt({ it }) {
  const url = it.link && isLive() ? '/api/article?url=' + encodeURIComponent(it.link) : null;
  const st = useAsync(() => (url ? cachedApi(url, 86400e3, 20000) : null), [url]);
  const summary = it.body && it.body.length ? it.body : ['No summary in the feed.'];
  const paras = st.data && st.data.paras;
  if (paras && paras.length) return <div className="excerpt">{paras.map((p, i) => <p key={i}>{p}</p>)}</div>;
  return (
    <>
      {summary.map((p, i) => <p key={i}>{p}</p>)}
      {url && st.loading && <p className="mut"><span className="blink">■</span> LOADING PREVIEW…</p>}
      {url && (st.err || (st.data && st.data.blocked)) && <p className="mut" title={st.err ? String(st.err) : 'This publisher blocks automated reading'}>No preview: the publisher’s page couldn’t be read (often a paywall). The full story is one click away.</p>}
    </>
  );
}

function Modal({ modal, close, run }) {
  const go = (c) => { if (NEWTAB.on) { openInNewTab(c); return; } run(c); close(); };
  return (
    <div className="modalbg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog">
        <div className="mh"><span className="pt">{modal.type === 'help' ? 'HOW IT WORKS' : modal.it.src}</span><span className="sp" /><button className="btn" onClick={close}>ESC ✕</button></div>
        <div className="mb">
          {modal.type === 'help' ? <Help go={go} /> : (
            <>
              <div className="mut">{timeLabel(modal.it.ts)} NY · {modal.it.src} · {modal.it.sym}</div>
              <h3 className="headline">{modal.it.head}</h3>
              <NewsExcerpt it={modal.it} />
              {modal.it.link && <p><a className="btn" style={{ textDecoration: 'none', display: 'inline-block' }} href={modal.it.link} target="_blank" rel="noopener noreferrer">OPEN FULL ARTICLE ↗</a></p>}
              {modal.it.sym !== 'MACRO' && <p><button className="btn" onClick={() => go(modal.it.sym)}>OPEN {modal.it.sym}</button></p>}
              <div className="disc">Headline from Yahoo Finance's RSS feed; the preview is the story's opening paragraphs, and the full story is on the publisher's site.</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Help({ go }) {
  const row = (f) => <tr key={f[0]} className="click hrow" onClick={() => go(f[3])} title={`Run: ${f[3]}`}><td className="l amb">{f[1]}</td><td className="l dim">{f[2]}</td><td className="w">{f[3]}</td></tr>;
  return (
    <>
      <p><b className="amb">Type any ticker</b> and press Enter to open it, or use the buttons at the top: the current security, MARKETS (stocks), MACRO (rates, currencies, commodities, crypto, economy) and ETFS. COMPARE opens from the amber ⇄ COMPARE button on a security, from ticked rows on ETFS, or with COMP VOO QQQ. Each screen has tabs. Click any row in a table to open that security.</p>
      <h3>SCREENS</h3>
      <div className="tsc"><table className="t"><tbody>{FUNCS.filter((f) => f[4] === 'SCREENS').map(row)}</tbody></table></div>
      <h3>OPTIONAL SHORTCUTS</h3>
      <p className="dim">Bloomberg-style codes that jump straight to a tab. Security tabs: {SEC_TABS.map(([t, ...c]) => `${t} (${c.join('/')})`).join(' · ')}. Markets tabs: {MKT_TABS.map(([t, c]) => `${t} (${c})`).join(' · ')}. Macro tabs: {MACRO_TABS.map(([t, c]) => `${t} (${c})`).join(' · ')}.</p>
      <div className="tsc"><table className="t"><tbody>{FUNCS.filter((f) => f[4] !== 'SCREENS').map(row)}</tbody></table></div>
      <h3>LINKS</h3>
      <p>Every screen has its own address, so you can bookmark it or send it: the address bar always shows it (#AAPL/GP is Apple's chart, #MKTS/MOST the movers, #MACRO/ECO the economy) and LINK in the workspace header copies it.</p>
      <h3>KEYBOARD</h3>
      <p>ESC or / focus the command line · ↑/↓ command history · TAB completes the first suggestion · F1 help · F2 markets · F3 macro · F4 ETFs · F5 reloads the page (you come back to the same screen) · ⌘-click (Ctrl-click) anything to open it in a new browser tab · a tab's number then Enter opens that tab · drag on a chart to measure, scroll sideways to pan (on a phone: drag one finger, pan with two). A ticker that shares its name with a command (EE, COMP…) opens with a market suffix: EE US.</p>
      <h3>DEFAULTS</h3>
      <p>The watchlist shows the U.S. headline indices and the VIX, today's biggest S&P 500 gainers and losers (click either heading for the full lists), and the main European and Asian indices; add your own tickers with WATCH ADD and they appear on top. Rates, currencies, commodities and crypto are on MACRO. The terminal reopens where you left off, on the same screen, tab and security (on a first visit, the largest company in the S&P 500). Comparisons, beta and relative returns use the S&P 500 ({BENCH}) as the benchmark.</p>
      <h3>ABOUT</h3>
      <p>An independent personal project, not affiliated with or endorsed by Bloomberg L.P. ("Bloomberg" and "Bloomberg Terminal" are its trademarks). All data is for information only and is <b className="amb">not investment advice</b>. Quotes may be delayed, and the sources are listed below.</p>
      <h3>DATA</h3>
      <p>{'Prices, fund data, analyst ratings and estimates from Yahoo Finance (may be delayed); S&P 500 weights from State Street or iShares; Treasury yields from home.treasury.gov; economic data from FRED; financial statements, filings, insider trades and earnings dates from SEC EDGAR; release dates from the Federal Reserve, BLS and BEA calendars; news previews from the publishers\' pages. Quotes on screen refresh every 5 seconds. No keys or accounts.'}</p>
    </>
  );
}

// ---------------------------------------------------------------- boot
/**
 * Shown instead of the terminal when there's no live data: no data server, or the server can't reach
 * Yahoo Finance. Everything in the terminal comes from live sources, so without them there is nothing
 * honest to show; this says why and how to fix it, and RETRY tries again.
 */
function Offline({ reason }) {
  const local = !(S.server && S.server.hosted) && location.protocol !== 'https:';
  return (
    <div className="offline">
      <div className="badge">TERMINAL</div>
      <h1>NO LIVE DATA</h1>
      <p className="w">{reason}</p>
      {local
        ? <p className="dim">Start the data server with <b className="amb">python3 terminal_server.py</b> and open <b className="amb">http://127.0.0.1:8765</b>. Opening market-terminal.html directly from disk can't reach any data.</p>
        : <p className="dim">The server may be starting up (free hosting sleeps when idle and takes about a minute to wake), or a data source is briefly down.</p>}
      <p className="dim">The terminal only shows real market data, so it won't display anything until the data is reachable.</p>
      <button className="btn on" onClick={() => location.reload()}>RETRY</button>
    </div>
  );
}

(async function boot() {
  const el = document.getElementById('boot'), say = (t) => { if (el) el.textContent = t; };
  const offline = (reason) => createRoot(document.getElementById('root')).render(<Offline reason={reason} />);
  say('CONNECTING TO THE DATA SERVER…');
  try { S.server = await api('/api/health', 4000); S.mode = 'LIVE'; } catch (e) {
    offline(`Can't reach the data server (${e.message}).`);
    return;
  }
  say('LOADING S&P 500 CONSTITUENTS…');
  await loadUniverse();
  useCachedETFAssets(); // fresh asset data is fetched in the background once the page is up
  OLD_KEYS.forEach((k) => { try { localStorage.removeItem(k); } catch { /* storage disabled */ } });
  // Startup waits only for what the first screen shows: the opening security and the S&P 500
  // benchmark. The watchlist, Treasury curve and everything else load right after the page is up
  // (see the staged loading effect in App), so the terminal appears in a couple of seconds.
  let first = lastViewed() || topHoldings()[0]?.sym || BENCH;
  const want = [...new Set([first, BENCH])];
  say(`LOADING ${first}…`);
  // the watchlist's prices and the S&P 500 movers start loading now, alongside the opening security,
  // so they're usually ready the moment the page appears
  const wq = preloadQuotes([...new Set([...savedWatch(), ...WATCH.flatMap((g) => g.syms)])]);
  cachedApi('/api/movers', 30e3, 120000).catch(() => {});
  loadMarketHours();
  setInterval(loadMarketHours, 600e3);
  let bad = await ensureAll(want);
  await Promise.race([wq, new Promise((r) => setTimeout(r, 1500))]);
  // the security you last viewed no longer loads (delisted, renamed): open on the default instead
  const dflt = topHoldings()[0]?.sym || BENCH;
  if (bad.includes(first) && first !== dflt && !bad.includes(BENCH)) {
    first = dflt;
    bad = (await ensureAll([first])).length ? [first] : [];
  }
  if (bad.length === want.length) {
    offline(`The data server is running but can't get prices from Yahoo Finance (${bad.join(', ')} failed).`);
    return;
  }
  if (bad.length) S.bootWarn = `NO DATA FOR ${bad.join(', ')} (Yahoo Finance)`;
  OPEN_SYM = first;
  createRoot(document.getElementById('root')).render(<App />);
})();
