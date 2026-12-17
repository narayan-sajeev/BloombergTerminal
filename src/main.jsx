// App shell: five screens (Security, Compare, Markets, ETFs, Portfolio), each with tabs.
// Typing a ticker opens it; the short Bloomberg-style codes are optional shortcuts to tabs.
import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
  S, isLive, api, ensure, ensureAll, getBars, getMeta, quote, dps, pollQuotes, simTick, loadUniverse, loadCurve,
  topHoldings, peersOf, modelPortfolio,
} from './lib/data.js';
import { parse, FUNCS, SCREENS, SEC_TABS, MKT_TABS, PORT_TABS, SEC_CODE, MKT_CODE, PORT_CODE, secTabsFor, isSym } from './lib/commands.js';
import { STRATS, defaultParams, validateParams } from './lib/analytics.js';
import { fx, fpct, fsg, cls, sessionInfo, timeLabel, downloadCSV } from './lib/format.js';
import { SECTOR_ETFS, BENCH, MODEL, WATCH, ETF_INFO, MONITORS, WATCH_ETFS } from './lib/universe.js';
import { ensureQX, ensureProfiles, largestETFs, loadETFAssets, useCachedETFAssets, themeOf, themesBySize } from './lib/funds.js';
import { EXP } from './lib/exporter.js';
import { Pane, ViewBoundary, Seg, useAsync, Loading } from './ui.jsx';
import { Watchlist, NewsPane, watchGroups } from './views/panes.jsx';
import { BacktestPane } from './views/Backtest.jsx';
import { GPView } from './views/GP.jsx';
import { DESView } from './views/DES.jsx';
import { FAView } from './views/FA.jsx';
import { OMONView } from './views/Options.jsx';
import { SECTView, YCRVView } from './views/Market.jsx';
import { PORTView, RISKView } from './views/Portfolio.jsx';
import { ECOView, CFView, INSView, DVDView } from './views/Research.jsx';
import { SCRView } from './views/Screener.jsx';
import { ETFView, COMPView, FundDES, etfTabFromWords } from './views/Funds.jsx';
import { ANRView, EEView, HDSView, EVTSView } from './views/Analyst.jsx';
import { MONView } from './views/Cross.jsx';

// v3: the saved portfolio is only ever one you changed yourself. Older saves (v1/v2) could hold a
// model portfolio from an earlier date, so they're discarded once and the current default is used.
const KEYS = { port: 'mt.portfolio.v3', hist: 'mt.history', prefs: 'mt.prefs' };
const OLD_PORT_KEYS = ['mt.portfolio.v2', 'mt.portfolio', 'nokey-terminal.portfolio'];
/** A portfolio you edited, if any. The default (model) portfolio is never stored: it's rebuilt each
 *  visit from the current ten largest S&P 500 companies. */
const savedCustom = () => { const p = lsGet(KEYS.port, null); return p && !p.model && Array.isArray(p.positions) ? p : null; };
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage disabled */ } };
const HINTS = FUNCS.filter((f) => f[0] !== 'TICKER').map((f) => [f[3], f[2]]);
const MKT_SYMS = { INDICES: 'WEI', CURRENCIES: 'WCRS', COMMODITIES: 'CMDTY', CRYPTO: 'CRYPTO' };

function Clocks() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(id); }, []);
  const f = (tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const s = sessionInfo(now);
  return (
    <div className="clocks">
      <span className={'mkt ' + (s.open ? 'pos' : 'neg')} title="Regular NYSE session, 9:30–16:00 ET (exchange holidays not modelled)">{s.open ? 'NYSE OPEN' : 'NYSE CLOSED'}</span>
      {[['NY', 'America/New_York'], ['LDN', 'Europe/London'], ['TYO', 'Asia/Tokyo']].map(([k, tz]) => <span key={k} className="clk"><b>{k}</b>{f(tz)}</span>)}
    </div>
  );
}

/** Tab strip shared by the screens. */
const Tabs = ({ tabs, val, set, right }) => (
  <div className="tabs">{tabs.map((t) => <button key={t} className={'tab' + (t === val ? ' on' : '')} onClick={() => set(t)}>{t}</button>)}<span className="sp" />{right}</div>
);

// ---------------------------------------------------------------- SECURITY
function SecurityScreen({ sym, tab, setTab, tick, tf, setTf, gpOpt, setGpOpt, bt, setBt, btMode, setBtMode, onPick, onCmd }) {
  const m = getMeta(sym), q = quote(sym), dp = dps(sym), tabs = secTabsFor(m.type), t = tabs.includes(tab) ? tab : 'OVERVIEW';
  let body;
  switch (t) {
    case 'CHART': body = <GPView syms={[sym]} tf={tf} onTf={setTf} tick={tick} opt={gpOpt} setOpt={setGpOpt} />; break;
    case 'FINANCIALS': body = <FAView key={sym} sym={sym} />; break;
    case 'ANALYSTS': body = <div><ANRView key={sym} sym={sym} tick={tick} /><EEView key={sym + 'e'} sym={sym} tick={tick} /></div>; break;
    case 'OWNERSHIP': body = <div><HDSView key={sym} sym={sym} tick={tick} /><INSView key={sym + 'i'} sym={sym} /></div>; break;
    case 'DIVIDENDS': body = <DVDView key={sym} sym={sym} />; break;
    case 'FILINGS': body = <CFView key={sym} sym={sym} />; break;
    case 'OPTIONS': body = <OMONView key={sym} sym={sym} tick={tick} />; break;
    case 'BACKTEST': body = <BacktestPane bt={{ ...bt, sym }} setBt={setBt} mode={btMode} setMode={setBtMode} tick={tick} />; break;
    default: body = m.type === 'ETF' ? <FundDES key={sym} sym={sym} tick={tick} onPick={onPick} onCmd={onCmd} /> : <DESView key={sym} sym={sym} tick={tick} onCmd={onCmd} />;
  }
  const compareWith = ETF_INFO[sym] ? `COMP ${sym}` : `COMP ${sym} ${BENCH}`;
  return (
    <div className="fill">
      <div className="sech">
        <span className="amb b big">{sym}{/^[A-Z0-9-]+$/.test(sym) && (m.type === 'EQUITY' || m.type === 'ETF') ? ' US Equity' : { INDEX: ' Index', RATE: ' Index', FX: ' Curncy', CRYPTO: ' Curncy', FUT: ' Comdty' }[m.type] || ''}</span><span className="w ell" style={{ maxWidth: 320 }}>{m.name}</span>
        <span className="w b">{fx(q.last, dp)}</span><span className={cls(q.chg)}>{fsg(q.chg, dp)} ({fpct(q.pct)})</span>
        <span className="mut">{m.type}{m.exch ? ' · ' + m.exch : ''}</span>
        <span className="sp" />
        <button className="btn" title="Compare with similar funds or the S&P 500" onClick={() => onCmd(compareWith)}>COMPARE ▸</button>
        <button className="btn" title="Buy 1 share at the last price in your portfolio (edit with PORT BUY/SELL)" onClick={() => onCmd(`PORT BUY ${sym} 1`)}>+ PORTFOLIO</button>
      </div>
      <Tabs tabs={tabs} val={t} set={setTab} />
      <ViewBoundary key={sym + t}>{body}</ViewBoundary>
    </div>
  );
}

// ---------------------------------------------------------------- MARKETS
function MarketsScreen({ tab, setTab, load, onPick, tick }) {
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
  else if (MKT_SYMS[tab]) body = <MONView key={tab} kind={MKT_SYMS[tab]} onPick={onPick} tick={tick} />;
  else if (tab === 'SECTORS') body = <SECTView onPick={onPick} tick={tick} />;
  else if (tab === 'RATES') body = <YCRVView tick={tick} />;
  else if (tab === 'SCREENER') body = <SCRView onPick={onPick} />;
  else body = <ECOView tick={tick} />;
  return <div className="fill"><Tabs tabs={MKT_TABS.map((x) => x[0])} val={tab} set={setTab} /><ViewBoundary key={tab}>{body}</ViewBoundary></div>;
}

// ---------------------------------------------------------------- PORTFOLIO
function PortfolioScreen({ tab, setTab, port, bench, load, onPick, onCmd, tick }) {
  const syms = port.positions.map((p) => p.sym);
  const st = useAsync(async () => {
    if (tab === 'RISK') { await load([...syms, bench]); await ensureProfiles(syms.filter((x) => getMeta(x).type === 'ETF')); }
    return true;
  }, [tab, syms.join(','), bench]);
  let body;
  if (tab === 'RISK') body = st.loading ? <Loading what="RISK" /> : <RISKView port={port} bench={bench} onPick={onPick} tick={tick} />;
  else if (tab === 'EVENTS') body = <EVTSView syms={[...new Set([...syms, ...topHoldings(10).map((h) => h.sym)])]} onPick={onPick} tick={tick} />;
  else body = <PORTView port={port} onPick={onPick} onCmd={onCmd} tick={tick} />;
  return <div className="fill"><Tabs tabs={PORT_TABS.map((x) => x[0])} val={tab} set={setTab} /><ViewBoundary key={tab}>{body}</ViewBoundary></div>;
}

// ---------------------------------------------------------------- app
function App() {
  const first = topHoldings()[0]?.sym || 'SPY';
  const prefs = lsGet(KEYS.prefs, {});
  const [active, setActive] = useState(first);
  const [screen, setScreen] = useState('SEC');
  const [secTab, setSecTab] = useState(prefs.secTab || 'CHART');
  const [mktTab, setMktTab] = useState('INDICES');
  const [portTab, setPortTab] = useState('HOLDINGS');
  const [etfTab, setEtfTab] = useState('ALL');
  const [comp, setComp] = useState(null);
  const [tf, setTf] = useState('1Y');
  const [bt, setBt] = useState({ strat: 'SMA', params: defaultParams('SMA'), range: '10Y' });
  const [btMode, setBtMode] = useState('EQ');
  const [live, setLive] = useState(true);
  const [tick, setTick] = useState(0);
  const [status, setStatus] = useState(null);
  const [modal, setModal] = useState(null);
  const [pane, setPane] = useState(2);
  const [port, setPort] = useState(() => savedCustom() || modelPortfolio());
  const [newsMode, setNewsMode] = useState('SYM');
  const [gpOpt, setGpOpt] = useState({ style: 'AUTO', sma: true, bb: false, log: false, lower: 'VOL', ...(prefs.gp || {}) });
  const [hist, setHist] = useState(() => lsGet(KEYS.hist, []));
  const [cmd, setCmd] = useState(''), [hIdx, setHIdx] = useState(-1), [focus, setFocus] = useState(false), [showH, setShowH] = useState(false);
  const [search, setSearch] = useState([]);
  const [busy, setBusy] = useState(false);
  const [riskBench, setRiskBench] = useState(BENCH);
  const inputRef = useRef(null);
  const ref = useRef({});
  ref.current = { active, screen, secTab, comp, modal, pane, port };

  // ---- back/forward navigation: every change of screen, security, tab or comparison is a step.
  // Steps are mirrored into the browser history, so the ◀ ▶ buttons, Alt+← / Alt+→, the
  // browser's own buttons and trackpad swipes all walk through the same list.
  const nav = { screen, active, secTab, mktTab, portTab, etfTab, comp };
  const keyOf = (n) => [n.screen, n.active, n.secTab, n.mktTab, n.portTab, n.etfTab, n.comp && n.comp.id].join('|');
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
      try { window.history.pushState({ mt: h.back.length }, ''); } catch (e) { /* history API unavailable */ }
    }
    h.restoring = false;
    h.prev = nav; h.prevKey = navKey;
    syncNav();
  }, [navKey]);
  const restore = (s) => {
    const h = hist2.current;
    h.restoring = keyOf(s) !== h.prevKey;
    setScreen(s.screen); setActive(s.active); setSecTab(s.secTab); setMktTab(s.mktTab);
    setPortTab(s.portTab); setEtfTab(s.etfTab); setComp(s.comp); setPane(2);
  };
  const stepBack = () => { const h = hist2.current, s = h.back.pop(); if (!s) return; h.fwd.push(h.prev); restore(s); syncNav(); };
  const stepFwd = () => { const h = hist2.current, s = h.fwd.pop(); if (!s) return; h.back.push(h.prev); restore(s); syncNav(); };
  const stepRef = useRef(null);
  stepRef.current = { stepBack, stepFwd };
  useEffect(() => {
    // each browser entry records how many steps lie behind it, which tells back from forward
    const on = (e) => {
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

  useEffect(() => lsSet(KEYS.port, port.model ? { model: true } : port), [port]);
  useEffect(() => lsSet(KEYS.prefs, { gp: gpOpt, secTab }), [gpOpt, secTab]);
  useEffect(() => { if (!status) return; const id = setTimeout(() => setStatus(null), status.err ? 9000 : 5000); return () => clearTimeout(id); }, [status]);
  useEffect(() => { if (S.bootWarn) err(S.bootWarn); }, []);
  // refresh the ETF ranking without holding up startup; load any newly ranked funds for the watchlist
  useEffect(() => {
    loadETFAssets().then(async (ok) => { if (ok) { await ensureAll(largestETFs(WATCH_ETFS).syms); setTick((t) => t + 1); } });
  }, []);

  // updates: real quotes every 20 s, or simulated ticks every 1.5 s
  useEffect(() => {
    if (!live) return;
    if (isLive()) {
      let running = false, fails = 0;
      // one slow poll (e.g. while many histories download) is normal; warn only if two in a row fail
      const f = () => { if (running) return; running = true; pollQuotes().then(() => { fails = 0; setTick((t) => t + 1); }).catch((e) => { if (++fails >= 2) err('QUOTE REFRESH FAILED: ' + e.message); }).finally(() => { running = false; }); };
      f();
      const id = setInterval(f, 20000);
      return () => clearInterval(id);
    }
    const id = setInterval(() => { simTick(); setTick((t) => t + 1); }, 1500);
    return () => clearInterval(id);
  }, [live]);

  // ---- loading helpers
  const need = async (list) => {
    const pend = list.filter((x) => isLive() && !(S.bars[x] && !S.miss.has(x)));
    if (!pend.length) return true;
    setBusy(true); note('LOADING ' + pend.join(' ') + ' …');
    const bad = await ensureAll(pend);
    setBusy(false);
    if (bad.length) { err(`NO DATA FOR ${bad.join(', ')} · check the Yahoo symbol (e.g. BRK-B, ^GSPC, EURUSD=X)`); return false; }
    setStatus(null);
    return true;
  };
  const needSome = async (list) => {
    if (!isLive()) { list.forEach(getBars); return list; }
    setBusy(true);
    const bad = await ensureAll(list);
    setBusy(false);
    if (bad.length) err('NO DATA FOR ' + bad.join(', '));
    return list.filter((x) => !bad.includes(x));
  };
  const openSec = (s, tab) => { setActive(s); if (tab) setSecTab(tab); setScreen('SEC'); setPane(2); };
  const openComp = async (list, tab0, note2) => {
    list = await needSome([...new Set(list)].slice(0, 6));
    if (list.length < 2) { err('COMPARE needs at least two tickers with data'); return; }
    setComp({ syms: list, tab0, note: note2, id: Date.now() }); setScreen('COMP'); setPane(2);
  };

  async function run(raw) {
    const P = parse(raw);
    if (!P) return;
    setHist((h) => { const nh = [...h.filter((x) => x !== P.raw), P.raw].slice(-80); lsSet(KEYS.hist, nh); return nh; });
    const cur = ref.current, sym0 = P.syms[0] || cur.active, fn = P.fn;
    if (fn === 'HELP') { setModal({ type: 'help' }); return; }
    if (fn === 'TICKER') { if (await need([sym0])) openSec(sym0); return; }

    // security tabs (DES, GP, FA, ANR, EE, HDS, INS, DVD, CF, OMON, BT)
    if (SEC_CODE[fn]) {
      if (fn === 'GP' && P.syms.length > 1) { await openComp(P.syms, 'GROWTH'); return; }
      const sy = P.syms[0] || cur.active;
      if (fn === 'BT') {
        const strat = P.strat || bt.strat;
        let params = P.strat || P.nums.length ? defaultParams(strat) : bt.params;
        if (P.nums.length) STRATS[strat].params.forEach(([k], i) => { if (P.nums[i] != null) params = { ...params, [k]: P.nums[i] }; });
        try { validateParams(strat, params); } catch (e) { err(e.message); return; }
        setBt((b) => ({ ...b, strat, params, range: P.tf === 'MAX' ? 'MAX' : P.tf === '10Y' ? '10Y' : b.range }));
      }
      if (fn === 'GP' && P.tf) setTf(P.tf);
      if (await need([sy])) openSec(sy, SEC_CODE[fn]);
      return;
    }
    if (MKT_CODE[fn] || fn === 'MKTS') { if (MKT_CODE[fn]) setMktTab(MKT_CODE[fn]); setScreen('MKTS'); setPane(2); return; }
    if (PORT_CODE[fn] && fn !== 'PORT') {
      if (fn === 'RISK') setRiskBench(P.syms[0] || BENCH);
      setPortTab(PORT_CODE[fn]); setScreen('PORT'); setPane(2);
      return;
    }
    switch (fn) {
      case 'ETF': { const t = etfTabFromWords(P.raw.split(' ').slice(1)); if (t) setEtfTab(t); setScreen('ETF'); setPane(2); return; }
      case 'COMP': case 'CORR': case 'RV': {
        let list = [...new Set(P.syms)], why = null;
        if (list.length < 2) {
          const s = list[0] || cur.active, info = ETF_INFO[s];
          if (fn === 'RV' && peersOf(s)) { list = peersOf(s); why = `${s} and the largest S&P 500 companies in its sector`; }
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
      case 'PORT': {
        const sub = P.args[0], sy = P.args[1] && P.args[1].toUpperCase(), sh = parseFloat(P.args[2]);
        if (sub === 'BUY' || sub === 'ADD' || sub === 'SELL') {
          if (!sy || !isSym(sy) || !(sh > 0)) { err(`USAGE: PORT ${sub} <TICKER> <SHARES> [PRICE]`); return; }
          if (!(await need([sy]))) return;
          let px = parseFloat(P.args[3]);
          if (!(px > 0)) px = quote(sy).last;
          if (sub === 'SELL') {
            const ex = cur.port.positions.find((x) => x.sym === sy);
            if (!ex) { err(`${sy} NOT IN PORTFOLIO`); return; }
            const qty = Math.min(sh, ex.sh), gain = (px - ex.cost) * qty;
            setPort((p) => ({ ...p, model: null, realized: (p.realized || 0) + gain, positions: p.positions.map((x) => (x.sym === sy ? { ...x, sh: +(x.sh - qty).toFixed(6) } : x)).filter((x) => x.sh > 1e-9) }));
            note(`SOLD ${qty} ${sy} @ ${fx(px)} · realized ${gain >= 0 ? '+' : ''}${fx(gain)}`);
          } else {
            setPort((p) => {
              const ex = p.positions.find((x) => x.sym === sy);
              const positions = ex ? p.positions.map((x) => (x.sym === sy ? { sym: sy, sh: x.sh + sh, cost: (x.sh * x.cost + sh * px) / (x.sh + sh) } : x)) : [...p.positions, { sym: sy, sh, cost: px }];
              return { ...p, model: null, positions };
            });
            note(`BOUGHT ${sh} ${sy} @ ${fx(px)} · see PORTFOLIO`);
            if (cur.screen === 'SEC') return; // stay on the security when added from its page
          }
        } else if (sub === 'DEL' || sub === 'REMOVE') {
          if (!cur.port.positions.some((x) => x.sym === sy)) { err(`${sy || '?'} NOT IN PORTFOLIO`); return; }
          setPort((p) => ({ ...p, model: null, positions: p.positions.filter((x) => x.sym !== sy) })); note(`REMOVED ${sy}`);
        } else if (sub === 'CLEAR') { setPort({ positions: [], realized: 0, model: null }); note('PORTFOLIO CLEARED'); }
        else if (sub === 'RESET') { await needSome(topHoldings().map((h) => h.sym)); setPort(modelPortfolio()); note('MODEL PORTFOLIO RESTORED'); }
        else if (sub) { err('PORT subcommands: BUY, SELL, DEL, RESET, CLEAR'); return; }
        setPortTab('HOLDINGS'); setScreen('PORT'); setPane(2);
        return;
      }
      case 'EXPORT': {
        if (!EXP.view) { err('Nothing to export on this screen'); return; }
        const d = EXP.view(); downloadCSV(d.name, d.header, d.rows); note(`EXPORTED ${d.name}.csv (${d.rows.length} rows)`);
        return;
      }
      case 'LIVE': { const v = P.args[0] === 'OFF' ? false : P.args[0] === 'ON' ? true : null; setLive((l) => (v == null ? !l : v)); return; }
      case 'REFRESH': {
        if (isLive()) { setBusy(true); try { await pollQuotes(); note('QUOTES REFRESHED'); } catch (e) { err('REFRESH FAILED: ' + e.message); } setBusy(false); }
        setTick((t) => t + 1);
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
      const fk = { F1: 'HELP', F2: 'MKTS', F3: 'ETF', F4: 'PORT', F5: 'REFRESH' }[e.key];
      if (fk) { e.preventDefault(); runRef.current(fk); return; }
      if (!inInput && ref.current.pane === 1 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const list = watchGroups().flatMap((g) => g.syms), i = list.indexOf(ref.current.active);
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

  const pick = (s, fn) => { ensure(s).then(() => run(fn ? `${fn} ${s}` : s)).catch((e) => err(`${s}: ${e.message}`)); };
  const goScreen = (k) => {
    if (k === 'COMP' && !comp) { run(ETF_INFO[active] ? `COMP ${active}` : `COMP ${active} ${BENCH}`); return; }
    setScreen(k); setPane(2);
  };

  // ---- workspace
  EXP.view = null;
  let vp;
  if (screen === 'SEC') vp = <SecurityScreen sym={active} tab={secTab} setTab={setSecTab} tick={tick} tf={tf} setTf={setTf} gpOpt={gpOpt} setGpOpt={setGpOpt} bt={bt} setBt={setBt} btMode={btMode} setBtMode={setBtMode} onPick={pick} onCmd={run} />;
  else if (screen === 'COMP' && comp) vp = <COMPView key={comp.id} syms={comp.syms} tab0={comp.tab0} note={comp.note} onPick={pick} tick={tick} />;
  else if (screen === 'MKTS') vp = <MarketsScreen tab={mktTab} setTab={setMktTab} load={needSome} onPick={pick} tick={tick} />;
  else if (screen === 'ETF') vp = <ETFView tab={etfTab} onPick={pick} onCmd={run} tick={tick} />;
  else vp = <PortfolioScreen tab={portTab} setTab={setPortTab} port={port} bench={riskBench} load={needSome} onPick={pick} onCmd={run} tick={tick} />;
  const scrBar = (
    <span className="scrbar">
      {SCREENS.map(([k, l]) => <button key={k} className={'scr' + (k === 'SEC' ? ' sec' : '') + (screen === k ? ' on' : '')} title={k === 'SEC' ? active : undefined} onClick={() => goScreen(k)}>{k === 'SEC' ? active : l}</button>)}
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
        <Pane n={1} title="WATCHLIST" cls="p-watch" act={pane === 1} onFocus={() => setPane(1)} right={<span className={live ? 'lb' : 'mut'}>{live ? (isLive() ? '● LIVE' : '● SIM') : '❚❚ PAUSED'}</span>}>
          <Watchlist active={active} onPick={pick} tick={tick} />
        </Pane>
        <Pane n={2} title={SCREENS.find((x) => x[0] === screen)[1]} cls="p-work" act={pane === 2} onFocus={() => setPane(2)} right={<button className="btn" title="Download this table as CSV" onClick={() => run('EXPORT')}>EXPORT</button>}>
          <ViewBoundary key={screen}>{vp}</ViewBoundary>
        </Pane>
        <Pane n={3} title="NEWS" cls="p-news" ctx={newsMode === 'MACRO' ? 'MARKETS' : active} act={pane === 3} onFocus={() => setPane(3)}
          right={<Seg opts={[['SYM', active.length > 8 ? 'TICKER' : active], ['MACRO', 'MARKETS']]} val={newsMode} set={setNewsMode} />}>
          <NewsPane sym={active} mode={newsMode} tick={tick} onOpen={(it) => setModal({ type: 'news', it })} />
        </Pane>
      </main>
      <footer className="bottom">
        {isLive() ? <span className="lb"><span className="dot" />LIVE DATA</span> : <span className="amb"><span className="dot sim" />SIMULATED PRICES</span>}
        {isLive() ? <span className="mut">{S.lastPoll ? 'QUOTES ' + S.lastPoll.toLocaleTimeString('en-GB', { hour12: false }) : 'CONNECTING'}</span> : <span className="mut">{S.bootErr ? 'live data failed: ' + S.bootErr : 'run python3 terminal_server.py for live data'}</span>}
        <button className="btn" onClick={() => setLive((l) => !l)}>{live ? '❚❚ PAUSE' : '▶ RESUME'}</button>
        {status && <span className={'msg ' + (status.err ? 'neg' : 'dim')}>{status.err ? '⚠ ' : '› '}{status.msg}</span>}
        <span className="shorts">
          {[['F1', 'HELP'], ['F2', 'MARKETS', 'MKTS'], ['F3', 'ETFS', 'ETF'], ['F4', 'PORTFOLIO', 'PORT'], ['F5', 'REFRESH']].map(([k, l, c]) => <button key={k} className="sk" onClick={() => run(c || l)}>{k}<span>{l}</span></button>)}
        </span>
      </footer>
      {/* Phones show one pane at a time; this bar switches between them (hidden on wider screens). */}
      <nav className="mtabs" aria-label="Screens">
        {[
          ['WATCH', () => setPane(1), pane === 1],
          [active, () => goScreen('SEC'), pane === 2 && (screen === 'SEC' || screen === 'COMP')],
          ['MKTS', () => goScreen('MKTS'), pane === 2 && screen === 'MKTS'],
          ['ETFS', () => goScreen('ETF'), pane === 2 && screen === 'ETF'],
          ['PORT', () => goScreen('PORT'), pane === 2 && screen === 'PORT'],
          ['NEWS', () => setPane(3), pane === 3],
        ].map(([l, go, on], i) => <button key={i} className={'mtab' + (on ? ' on' : '')} aria-current={on ? 'page' : undefined} onClick={go}>{l}</button>)}
      </nav>
      {modal && <Modal modal={modal} close={() => setModal(null)} run={run} />}
    </div>
  );
}

function Modal({ modal, close, run }) {
  const go = (c) => { run(c); close(); };
  return (
    <div className="modalbg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog">
        <div className="mh"><span className="pt">{modal.type === 'help' ? 'HOW IT WORKS' : modal.it.src}</span><span className="sp" /><button className="btn" onClick={close}>ESC ✕</button></div>
        <div className="mb">
          {modal.type === 'help' ? <Help go={go} /> : (
            <>
              <div className="mut">{timeLabel(modal.it.ts)} NY · {modal.it.src} · {modal.it.sym}</div>
              <h3 className="headline">{modal.it.head}</h3>
              {(modal.it.body && modal.it.body.length ? modal.it.body : ['No summary in the feed.']).map((p, i) => <p key={i}>{p}</p>)}
              {modal.it.link && <p><a className="btn" style={{ textDecoration: 'none', display: 'inline-block' }} href={modal.it.link} target="_blank" rel="noopener noreferrer">OPEN FULL ARTICLE ↗</a></p>}
              {modal.it.sym !== 'MACRO' && <p><button className="btn" onClick={() => go(modal.it.sym)}>OPEN {modal.it.sym}</button></p>}
              <div className="disc">{modal.it.link ? "Headline and summary from Yahoo Finance's RSS feed; the full story is on the publisher's site." : 'Generated from simulated prices. Not real news.'}</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Help({ go }) {
  const row = (f) => <tr key={f[0]} className="click" onClick={() => go(f[3])} title={`Run: ${f[3]}`}><td className="l amb" style={{ width: 280, whiteSpace: 'normal' }}>{f[1]}</td><td className="l dim" style={{ whiteSpace: 'normal' }}>{f[2]}</td><td className="w">{f[3]}</td></tr>;
  return (
    <>
      <p><b className="amb">Type any ticker</b> and press Enter to open it, or use the five buttons at the top right: the current security, COMPARE, MARKETS, ETFS and PORTFOLIO. Each screen has tabs. Click any row in a table to open that security.</p>
      <h3>SCREENS</h3>
      <div className="tsc"><table className="t"><tbody>{FUNCS.filter((f) => f[4] === 'SCREENS').map(row)}</tbody></table></div>
      <h3>OPTIONAL SHORTCUTS</h3>
      <p className="dim">Bloomberg-style codes that jump straight to a tab. Security tabs: {SEC_TABS.map(([t, ...c]) => `${t} (${c.join('/')})`).join(' · ')}. Markets tabs: {MKT_TABS.map(([t, c]) => `${t} (${c})`).join(' · ')}.</p>
      <div className="tsc"><table className="t"><tbody>{FUNCS.filter((f) => f[4] !== 'SCREENS').map(row)}</tbody></table></div>
      <h3>KEYBOARD</h3>
      <p>ESC or / focus the command line · ↑/↓ command history · TAB completes the first suggestion · F1 help · F2 markets · F3 ETFs · F4 portfolio · F5 refresh. A ticker that shares its name with a command (EE, COMP…) opens with a market suffix: EE US.</p>
      <h3>DEFAULTS</h3>
      <p>The watchlist shows each region's headline index, the 10-year Treasury yield, the dollar, gold, crude and bitcoin, then one ETF for each of the five largest investment themes (the biggest fund in each, so no S&P 500 duplicates) and the ten largest S&P 500 companies by index weight. The default portfolio puts ${fx(MODEL.notional, 0)} into those ten companies, weighted by index weight, bought a year ago; it's rebuilt from the current top ten every visit until you change it (PORT RESET goes back to it). Comparisons and risk use the S&P 500 ({BENCH}) as the benchmark.</p>
      <h3>DATA</h3>
      <p>{isLive()
        ? 'LIVE: prices, fund data, analyst ratings and estimates from Yahoo Finance (may be delayed); S&P 500 weights from State Street or iShares; Treasury yields from home.treasury.gov; economic data from FRED; financial statements, filings and insider trades from SEC EDGAR; option chains from Cboe. No keys or accounts.'
        : 'SIMULATED: the data server is not running, so prices are generated locally and screens that need real data (analysts, fund holdings, filings, economy) say so. Run python3 terminal_server.py and open http://127.0.0.1:8765 for live data.'}</p>
    </>
  );
}

// ---------------------------------------------------------------- boot
(async function boot() {
  const el = document.getElementById('boot'), say = (t) => { if (el) el.textContent = t; };
  say('CONNECTING TO LOCAL DATA SERVER…');
  try { S.server = await api('/api/health', 2000); S.mode = 'LIVE'; } catch { S.mode = 'SIM'; }
  say(isLive() ? 'LOADING S&P 500 CONSTITUENTS…' : 'STARTING SIMULATED ENGINE…');
  await loadUniverse();
  if (isLive()) useCachedETFAssets(); // fresh asset data is fetched in the background once the page is up
  OLD_PORT_KEYS.forEach((k) => { try { localStorage.removeItem(k); } catch { /* storage disabled */ } });
  const saved = savedCustom();
  const want = [...new Set([BENCH, ...WATCH.flatMap((g) => g.syms), ...largestETFs(WATCH_ETFS).syms, ...topHoldings().map((h) => h.sym), ...((saved && saved.positions) || []).map((p) => p.sym)])];
  if (isLive()) {
    const cp = loadCurve();
    const bad = await ensureAll(want, (d, n, s) => say(`LOADING MARKET DATA ${d}/${n} · ${s}`));
    say('LOADING TREASURY CURVE…');
    await cp;
    if (bad.includes(BENCH) && bad.length > want.length / 2) {
      S.bootErr = `Yahoo Finance unreachable (${bad.length}/${want.length} symbols failed)`;
      S.mode = 'SIM';
      for (const k of Object.keys(S.bars)) delete S.bars[k];
      for (const k of Object.keys(S.meta)) delete S.meta[k];
      S.miss.clear();
    } else if (bad.length) S.bootWarn = `NO DATA FOR ${bad.join(', ')} (Yahoo Finance)`;
  } else want.forEach(getBars);
  createRoot(document.getElementById('root')).render(<App />);
})();
