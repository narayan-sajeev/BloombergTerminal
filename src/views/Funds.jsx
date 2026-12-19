// Fund views: ETF (screener of the largest ETFs by category), COMP (side-by-side comparison of
// any securities, built for ETFs), and the fund version of DES (profile, holdings, performance).
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { S, isLive, getMeta, quote, dps, riskFree, getBars, ensureFin, peersOf, cachedApi } from '../lib/data.js';
import { RVView } from './Market.jsx';
import { ensureQX, ensureLong, ensureMax, ensureProfiles, ensureProfile, fundFacts, themesBySize, totalReturnSeries, weeklySeries, getProfile } from '../lib/funds.js';
import { trailingReturns, monthlyReturns, riskStats, yearlyReturns, rebase, rollingReturns, drawdowns, holdingsOverlap, yearsBetween, idxAtOrBefore, pearson } from '../lib/analytics.js';
import { fx, fpct, frac, fracSg, fbig, cls, dateLabel } from '../lib/format.js';
import { drawLines, drawBars, drawScatter, C } from '../lib/charts.js';
import { THEME_GROUPS, ETF_INFO, ETF_ALL, BENCH, SECTOR_ETFS } from '../lib/universe.js';
import { Canvas, Head, Seg, Note, Empty, Loading, Bar, heat, KV, useAsync } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';

/** Distinct colors for up to ~16 series: the house palette first, then evenly spaced hues. */
export const PAL = (i) => (i < C.series.length ? C.series[i] : `hsl(${(i * 137.5) % 360},70%,62%)`);
const pct1 = (x) => fracSg(x, 1);
const yr = (iso) => (iso ? iso.slice(0, 4) : '—');
const annOr = (t) => (t ? (t.ann ?? t.ret) : null);

// ---------------------------------------------------------------- ETF screen (one row per theme)
export const ETF_TABS = ['ALL', ...THEME_GROUPS.map((g) => g.k)];
const TAB_WORDS = { BOND: 'BONDS', BONDS: 'BONDS', FIXED: 'BONDS', INCOME: 'BONDS', INTL: 'INTERNATIONAL', INTERNATIONAL: 'INTERNATIONAL', WORLD: 'INTERNATIONAL',
  SECTOR: 'SECTORS', SECTORS: 'SECTORS', US: 'U.S. STOCKS', STOCKS: 'U.S. STOCKS', EQUITY: 'U.S. STOCKS', DOMESTIC: 'U.S. STOCKS',
  GOLD: 'COMMODITIES', COMMODITY: 'COMMODITIES', COMMODITIES: 'COMMODITIES', CMDTY: 'COMMODITIES', CRYPTO: 'CRYPTO', BITCOIN: 'CRYPTO',
  ALL: 'ALL', THEMES: 'ALL', LARGEST: 'ALL', TOP: 'ALL' };
export const etfTabFromWords = (words) => { for (const w of words) if (TAB_WORDS[w]) return TAB_WORDS[w]; return null; };

const COLS = [
  ['tsize', 'THEME ASSETS', (v) => (v == null ? '' : '$' + fbig(v, 0)), -1, 'Total assets of every fund in this theme; themes are ranked by this'],
  ['aum', 'FUND AUM', (v, r) => (v == null ? '—' : '$' + fbig(v, 1) + (r.aumFundLevel ? '†' : '')), -1, "Assets of the ETF itself (ETF Database; otherwise Yahoo, where † marks Vanguard's whole-fund figure)"],
  ['er', 'EXP RATIO', (v) => (v == null ? '—' : (v * 100).toFixed(2) + '%'), 1, 'Net expense ratio'],
  ['yld', 'YIELD', (v) => frac(v, 2), -1, 'Trailing 12-month distribution yield'],
  ['first', 'SINCE', (v) => yr(v), 1, 'Inception (first trade date)'],
  ['r1d', '1D', (v) => fracSg(v, 2), -1, null, true],
  ['r1m', '1M', pct1, -1, null, true], ['ytd', 'YTD', pct1, -1, null, true], ['r1y', '1Y', pct1, -1, null, true],
  ['r3y', '3Y ANN', pct1, -1, 'Annualized', true], ['r5y', '5Y ANN', pct1, -1, 'Annualized', true], ['r10y', '10Y ANN', pct1, -1, 'Annualized', true],
  ['si', 'SINCE INCEPT ANN', pct1, -1, 'Annualized since inception', true],
  ['vol', 'VOL 3Y', (v) => frac(v, 1), 1, 'Annualized volatility of monthly returns, 3 years'],
  ['sharpe', 'SHARPE 3Y', (v) => (v == null ? '—' : v.toFixed(2)), -1, 'Excess return over T-bills per unit of volatility, 3 years'],
  ['mdd', 'MAX DD', (v) => frac(v, 1), -1, 'Largest peak-to-trough decline since inception (weekly data)'],
  ['beta', `β vs ${BENCH}`, (v) => (v == null ? '—' : v.toFixed(2)), 0, 'Beta of monthly returns, 3 years'],
];

function fundRow(sym, benchM, rf) {
  const pts = weeklySeries(sym), f = fundFacts(sym), q = S.qx[sym] || {};
  if (!pts || pts.length < 3) return { sym, ...f, missing: true };
  const tr = trailingReturns(pts), m = monthlyReturns(pts), st = riskStats(m.slice(-36), benchM, rf);
  let pk = 0, mdd = 0;
  for (const p of pts) { pk = Math.max(pk, p.v); mdd = Math.min(mdd, p.v / pk - 1); }
  const b = S.bars[sym], r1d = q.regularMarketChangePercent != null ? q.regularMarketChangePercent / 100 : b && b.length > 1 ? b[b.length - 1].c / b[b.length - 2].c - 1 : null;
  return { sym, ...f, first: f.first || pts[0].t, r1d, r1m: tr['1M'] && tr['1M'].ret, ytd: tr.YTD && tr.YTD.ret, r1y: tr['1Y'] && tr['1Y'].ret, r3y: annOr(tr['3Y']), r5y: annOr(tr['5Y']), r10y: annOr(tr['10Y']),
    si: annOr(tr.SI), vol: st && m.length >= 36 ? st.vol : null, sharpe: st && m.length >= 36 ? st.sharpe : null, beta: st && m.length >= 36 ? st.beta : null, mdd, pts, m };
}

/** Charts and the quilt use at most this many themes, the largest first. */
const CHART_MAX = 15;

export function ETFView({ tab: tab0, onPick, onCmd, tick }) {
  const valid = (t) => (ETF_TABS.includes(t) ? t : 'ALL');
  const [tab, setTab] = useState(valid(tab0)), [mode, setMode] = useState('TABLE'), [sort, setSort] = useState(null), [sel, setSel] = useState([]);
  const [per, setPer] = useState('3Y'), [open, setOpen] = useState([]), [, force] = useState(0);
  useEffect(() => { if (tab0) setTab(valid(tab0)); }, [tab0]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = useAsync(async () => {
    await ensureQX(ETF_ALL);
    const themes = themesBySize().filter((t) => tab === 'ALL' || t.group === tab);
    const bad = await ensureLong([...themes.map((t) => t.rep), BENCH]);
    return { themes, bad };
  }, [tab]);
  // alternatives load when a theme is expanded
  useEffect(() => {
    const syms = (st.data ? st.data.themes : []).filter((t) => open.includes(t.name)).flatMap((t) => t.members);
    if (syms.length) ensureLong(syms).then(() => force((x) => x + 1));
  }, [open.join('|'), st.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const rf = riskFree();
  const bm = useMemo(() => (weeklySeries(BENCH) ? monthlyReturns(weeklySeries(BENCH)).slice(-36) : null), [st.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (st.data ? st.data.themes.map((t) => ({ ...fundRow(t.rep, bm, rf), theme: t.name, group: t.group, tsize: t.total, members: t.members })) : []),
    [st.data, Math.floor(Date.now() / 120e3)]); // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const [k, d] = sort;
    return [...rows].sort((a, b) => { const x = a[k], y = b[k]; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * d; });
  }, [rows, sort]);
  const toggle = (s) => setSel((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s].slice(-6)));
  const flip = (name) => setOpen((x) => (x.includes(name) ? x.filter((y) => y !== name) : [...x, name]));
  const chartRows = rows.slice(0, CHART_MAX);
  // Charts are only offered when at least two funds have the history to fill them (the crypto tab's
  // funds are a year or two old, so it gets no 3Y risk/return, no quilt, no long growth chart).
  const avail = useMemo(() => {
    const yrsOf = (r) => (r.pts && r.pts.length > 1 ? (Date.parse(r.pts[r.pts.length - 1].t) - Date.parse(r.pts[0].t)) / (365.25 * 864e5) : 0);
    const enough = (y) => chartRows.filter((r) => yrsOf(r) >= y).length >= 2;
    const Y = new Date().getUTCFullYear();
    let quiltYears = 0;
    for (let y = Y - 10; y < Y; y++) if (chartRows.filter((r) => r.pts && r.pts[0].t <= `${y}-01-10`).length >= 2) quiltYears++;
    return {
      scatter: ['1Y', '3Y', '5Y', '10Y'].filter((p) => chartRows.filter((r) => r.m && r.m.length >= parseInt(p, 10) * 12).length >= 2),
      growth: ['20Y', '10Y', '5Y', '3Y', '1Y'].filter((p) => enough(parseInt(p, 10))),
      quilt: quiltYears >= 2,
      anyGrowth: chartRows.filter((r) => r.pts && r.pts.length > 4).length >= 2,
    };
  }, [chartRows]);
  const modes = ['TABLE', ...(avail.scatter.length ? ['RISK/RETURN'] : []), ...(avail.quilt ? ['QUILT'] : []), ...(avail.anyGrowth ? ['GROWTH'] : [])];
  const modeE = modes.includes(mode) ? mode : 'TABLE';
  const perE = avail.scatter.includes(per) ? per : avail.scatter[avail.scatter.length - 1];
  EXP.view = () => ({ name: 'ETF_THEMES_' + tab.replace(/\W+/g, '_'), header: ['theme', 'fund', 'name', ...COLS.map((c) => c[1])], rows: rows.map((r) => [r.theme, r.sym, r.name, ...COLS.map((c) => r[c[0]])]) });

  const cells = (r) => COLS.map(([k, , f, , , isRet]) => <td key={k} className={isRet ? cls(r[k]) : k === 'tsize' ? 'dim' : ''} style={isRet && r[k] != null ? { background: heat(r[k] / (k === 'r1d' ? 0.03 : k === 'r1m' ? 0.1 : 0.3)) } : null}>{f(r[k], r)}</td>);
  const check = (sym) => <td className="l" title="Select to compare" onClick={(e) => { e.stopPropagation(); toggle(sym); }}>{sel.includes(sym) ? '■' : '□'}</td>;
  let body;
  if (st.loading) body = <Loading what="FUND DATA (one-time download of full histories)" />;
  else if (st.err) body = <Empty msg={'Could not load funds: ' + st.err} />;
  else if (modeE === 'TABLE') body = (
    <div className="tsc"><table className="t">
      <thead><tr><th className="l">✓</th><th className="l">THEME</th><th className="l">LARGEST FUND</th><th className="l" title="Other funds with the same exposure, largest first: click to show them">ALSO</th>
        {COLS.map(([k, l, , d, tip]) => <th key={k} className="click" title={(tip || '') + ' · click to sort'} onClick={() => setSort((x) => (x && x[0] === k ? [k, -x[1]] : [k, d || -1]))}>{l}{sort && sort[0] === k ? (sort[1] > 0 ? ' ▲' : ' ▼') : ''}</th>)}</tr></thead>
      <tbody>{sorted.map((r) => {
        const isOpen = open.includes(r.theme), alts = r.members.filter((x) => x !== r.sym);
        return (
          <React.Fragment key={r.theme}>
            <tr className={'click' + (sel.includes(r.sym) ? ' sel' : '')} onClick={() => onPick(r.sym, 'DES')}>
              {check(r.sym)}
              <td className="l w">{r.theme}{tab === 'ALL' && <span className="mut sm"> {r.group}</span>}</td>
              <td className="l"><span className="amb b">{r.sym}</span> <span className="dim ell" style={{ maxWidth: 170, display: 'inline-block', verticalAlign: 'bottom' }} title={r.name}>{r.name}</span>{r.missing ? <span className="neg"> NO DATA</span> : ''}</td>
              <td className="l" onClick={(e) => { e.stopPropagation(); if (alts.length) flip(r.theme); }}>{alts.length ? <span className="click dim">{isOpen ? '▾' : '▸'} {alts.join(' ')}</span> : <span className="mut">—</span>}</td>
              {cells(r)}
            </tr>
            {isOpen && alts.map((sym) => { const a = fundRow(sym, bm, rf); return (
              <tr key={sym} className={'click sub-row' + (sel.includes(sym) ? ' sel' : '')} onClick={() => onPick(sym, 'DES')}>
                {check(sym)}<td className="l mut">↳ same exposure</td>
                <td className="l"><span className="amb">{sym}</span> <span className="dim ell" style={{ maxWidth: 170, display: 'inline-block', verticalAlign: 'bottom' }} title={a.name}>{a.name}</span>{a.missing ? <span className="mut"> loading…</span> : ''}</td><td />
                {cells({ ...a, tsize: null })}
              </tr>); })}
          </React.Fragment>
        );
      })}</tbody>
    </table></div>
  );
  else if (modeE === 'RISK/RETURN') body = <Scatter rows={chartRows} per={perE} setPer={setPer} opts={avail.scatter} rf={rf} onPick={onPick} />;
  else if (modeE === 'QUILT') body = <Quilt rows={chartRows} onPick={onPick} />;
  else body = <GrowthMany rows={chartRows} opts={avail.growth} />;

  const src = S.etfdb ? 'ETF Database (each ETF\'s own assets), else Yahoo' : 'Yahoo';
  return (
    <div className="fill">
      <Head title="ETF THEMES" right={<>
        {sel.length > 0 && <><button className="btn on" onClick={() => onCmd('COMP ' + sel.join(' '))}>COMPARE {sel.length} ▸</button><button className="btn" onClick={() => setSel([])}>CLEAR</button></>}
        {modes.length > 1 && <Seg opts={modes} val={modeE} set={setMode} />}
      </>}>
        <span className="mut">One row per investment exposure, represented by its largest fund; themes ranked by total assets{modeE !== 'TABLE' && rows.length > CHART_MAX ? ` (charts show the ${CHART_MAX} largest)` : ''}</span>
      </Head>
      <div className="sub"><Seg opts={ETF_TABS} val={tab} set={(t) => { setTab(t); setSort(null); }} /></div>
      {body}
      <Note>Each theme groups the major ETFs that track the same exposure (S&P 500: VOO, IVV, SPY, SPYM); the largest represents it, so comparisons are between different exposures rather than near-identical funds. ▸ shows the alternatives (useful for comparing fees). Assets: {src}{S.etfdbErr ? ` (ETF Database unavailable: ${S.etfdbErr.slice(0, 60)})` : ''}. Returns are total returns from dividend-adjusted weekly closes since inception; 3 years and longer are annualized; risk uses 3 years of monthly returns vs the 3-month T-bill. Tick □ to compare up to six funds.
        {st.data && st.data.bad.length ? <span className="neg"> No data for {st.data.bad.join(', ')}.</span> : null}</Note>
    </div>
  );
}

function Scatter({ rows, per, setPer, opts, rf, onPick }) {
  const years = { '1Y': 1, '3Y': 3, '5Y': 5, '10Y': 10 }[per];
  const pts = useMemo(() => {
    const bm = weeklySeries(BENCH) ? monthlyReturns(weeklySeries(BENCH)) : null;
    const all = rows.filter((r) => r.m && r.m.length >= years * 12).map((r, i) => ({ r, st: riskStats(r.m.slice(-years * 12), bm, rf), i }));
    const out = all.filter((x) => x.st).map(({ r, st, i }) => ({ x: st.vol * 100, y: st.ann * 100, label: r.sym, color: PAL(i), sym: r.sym, st, name: r.what || r.name }));
    if (bm && bm.length >= years * 12 && !rows.some((r) => r.sym === BENCH)) {
      const st = riskStats(bm.slice(-years * 12), null, rf);
      if (st) out.push({ x: st.vol * 100, y: st.ann * 100, label: BENCH + ' (bench)', color: C.white, labelColor: '#fff', sym: BENCH, st, name: 'S&P 500' });
    }
    return out;
  }, [rows, years]); // eslint-disable-line react-hooks/exhaustive-deps
  const draw = useCallback((ctx, W, H, hv) => drawScatter(ctx, W, H, hv, {
    pts, xFmt: (v) => v.toFixed(0) + '%', yFmt: (v) => v.toFixed(0) + '%', xTitle: `ANNUALIZED VOLATILITY (${per}, monthly returns) →`, yTitle: `ANNUALIZED RETURN (${per})`,
    hover: (p) => [[`${p.sym} · ${p.name}`, C.amber], [`Return ${fpct(p.y, 1)} · Vol ${p.x.toFixed(1)}%`, C.white], [`Sharpe ${p.st.sharpe == null ? '—' : p.st.sharpe.toFixed(2)} · Max DD ${frac(p.st.mdd, 1)}`, C.white]],
  }), [pts, per]);
  const missing = rows.filter((r) => !r.m || r.m.length < years * 12).map((r) => r.sym);
  return (
    <div className="fill">
      <div className="sub"><span className="mut">RISK vs RETURN over</span><Seg opts={opts} val={per} set={setPer} /><span className="sp" />{missing.length > 0 && <span className="mut">not enough history: {missing.join(' ')}</span>}</div>
      <Canvas draw={draw} onClick={(e, hv) => { if (!hv) return; }} minH={260} />
      <div className="tsc"><table className="t">
        <thead><tr><th className="l">RANKED BY SHARPE ({per})</th><th>RETURN</th><th>VOL</th><th>SHARPE</th><th>SORTINO</th><th>MAX DD</th><th>BETA</th><th>UP CAPTURE</th><th>DOWN CAPTURE</th></tr></thead>
        <tbody>{[...pts].filter((p) => p.sym !== BENCH || !p.label.includes('bench')).sort((a, b) => (b.st.sharpe ?? -9) - (a.st.sharpe ?? -9)).map((p) => (
          <tr key={p.sym} className="click" onClick={() => onPick(p.sym, 'DES')}><td className="l"><span style={{ color: p.color }}>■</span> <span className="amb">{p.sym}</span> <span className="dim">{p.name}</span></td>
            <td className={cls(p.y)}>{fpct(p.y, 1)}</td><td>{p.x.toFixed(1)}%</td><td className="b">{p.st.sharpe == null ? '—' : p.st.sharpe.toFixed(2)}</td><td>{p.st.sortino == null ? '—' : p.st.sortino.toFixed(2)}</td>
            <td className="neg">{frac(p.st.mdd, 1)}</td><td>{p.st.beta == null ? '—' : p.st.beta.toFixed(2)}</td><td>{p.st.upCap == null ? '—' : frac(p.st.upCap, 0)}</td><td>{p.st.downCap == null ? '—' : frac(p.st.downCap, 0)}</td></tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}

/** Calendar-year "quilt": each column is a year with the funds ranked best to worst. */
function Quilt({ rows, onPick }) {
  const data = useMemo(() => {
    const per = rows.filter((r) => r.pts).map((r, i) => ({ sym: r.sym, color: PAL(i), ys: Object.fromEntries(yearlyReturns(r.pts).filter((y) => !y.partial).map((y) => [y.year, y])) }));
    const Y = new Date().getUTCFullYear(), years = [];
    for (let y = Y - 10; y <= Y; y++) if (per.filter((p) => p.ys[y]).length >= 2) years.push(y);
    return { per, years };
  }, [rows]);
  const [hl, setHl] = useState(null);
  const n = Math.max(...data.years.map((y) => data.per.filter((p) => p.ys[y]).length), 0);
  return (
    <div style={{ overflow: 'auto' }}>
      <div className="tsc"><table className="t quilt">
        <thead><tr><th className="l">RANK</th>{data.years.map((y) => <th key={y} className="c">{y}{y === new Date().getUTCFullYear() ? ' YTD' : ''}</th>)}</tr></thead>
        <tbody>{Array.from({ length: n }, (_, k) => (
          <tr key={k}><td className="l dim">#{k + 1}</td>{data.years.map((y) => {
            const ranked = data.per.filter((p) => p.ys[y]).sort((a, b) => b.ys[y].ret - a.ys[y].ret), p = ranked[k];
            if (!p) return <td key={y} />;
            const on = !hl || hl === p.sym;
            return <td key={y} className="c click" onMouseEnter={() => setHl(p.sym)} onMouseLeave={() => setHl(null)} onClick={() => onPick(p.sym, 'DES')}
              style={{ borderLeft: `3px solid ${p.color}`, opacity: on ? 1 : 0.25, background: heat(p.ys[y].ret / 0.35) }}><b style={{ color: p.color }}>{p.sym}</b><br /><span className={cls(p.ys[y].ret)}>{pct1(p.ys[y].ret)}</span></td>;
          })}</tr>
        ))}</tbody>
      </table></div>
      <Note>Each column ranks the funds by calendar-year total return, best at the top. Hover a fund to trace it across years; leadership rotates more than most people expect.</Note>
    </div>
  );
}

function GrowthMany({ rows, opts }) {
  const [per0, setPer] = useState('MAX');
  const per = per0 === 'MAX' || opts.includes(per0) ? per0 : 'MAX';
  const g = useMemo(() => {
    const have = rows.filter((r) => r.pts);
    if (!have.length) return null;
    const last = have[0].pts[have[0].pts.length - 1].t, yrs = { '1Y': 1, '3Y': 3, '5Y': 5, '10Y': 10, '20Y': 20 }[per];
    const from = yrs ? new Date(Date.parse(last) - yrs * 365.25 * 864e5).toISOString().slice(0, 10) : have.map((r) => r.pts[0].t).reduce((a, b) => (a > b ? a : b));
    const inRange = have.filter((r) => r.pts[0].t <= from), sets = inRange.map((r) => rebase(r.pts, from, 1e4));
    const dates = sets.length ? sets[0].map((p) => p.t) : [];
    const series = inRange.map((r, i) => { const mp = new Map(sets[i].map((p) => [p.t, p.v])); let lastV = null; return { name: r.sym, color: PAL(rows.indexOf(r)), v: dates.map((d) => (mp.has(d) ? (lastV = mp.get(d)) : lastV)) }; });
    return { dates, series, excluded: have.filter((r) => r.pts[0].t > from).map((r) => r.sym) };
  }, [rows, per]);
  const draw = useCallback((ctx, W, H, hv) => g && drawLines(ctx, W, H, hv, { x: g.dates, yFmt: (v) => '$' + fbig(v, 1), series: g.series, title: 'GROWTH OF $10,000 (total return)' }), [g]);
  return (
    <div className="fill">
      <div className="sub"><Seg opts={[['MAX', 'COMMON HISTORY'], ...opts]} val={per} set={setPer} />{g && g.dates.length > 0 && <span className="mut">from {dateLabel(g.dates[0])}</span>}<span className="sp" />{g && g.excluded.length > 0 && <span className="mut">younger than {per}, left out: {g.excluded.join(' ')}</span>}</div>
      <Canvas draw={draw} minH={240} />
    </div>
  );
}

// ---------------------------------------------------------------- COMP
const COMP_TABS = ['SUMMARY', 'GROWTH', 'ANNUAL', 'ROLLING', 'DRAWDOWN', 'HOLDINGS', 'VALUATION'];
const RISK_ROWS = [
  ['ann', 'Annualized return', (v) => fracSg(v, 2), 1], ['vol', 'Volatility', (v) => frac(v, 2), -1], ['downDev', 'Downside deviation', (v) => frac(v, 2), -1],
  ['sharpe', 'Sharpe ratio', (v) => (v == null ? '—' : v.toFixed(2)), 1], ['sortino', 'Sortino ratio', (v) => (v == null ? '—' : v.toFixed(2)), 1],
  ['mdd', 'Max drawdown (monthly)', (v) => frac(v, 1), 1], ['calmar', 'Calmar ratio', (v) => (v == null ? '—' : v.toFixed(2)), 1],
  ['beta', `Beta vs ${BENCH}`, (v) => (v == null ? '—' : v.toFixed(2)), 0], ['alpha', 'Alpha (annual)', (v) => fracSg(v, 2), 1], ['r2', 'R²', (v) => frac(v, 0), 0],
  ['corr', `Correlation to ${BENCH}`, (v) => (v == null ? '—' : v.toFixed(2)), 0], ['upCap', 'Up capture', (v) => frac(v, 0), 1], ['downCap', 'Down capture', (v) => frac(v, 0), -1],
  ['te', 'Tracking error', (v) => frac(v, 2), 0], ['ir', 'Information ratio', (v) => (v == null ? '—' : v.toFixed(2)), 1],
  ['best', 'Best month', (v) => fracSg(v, 1), 1], ['worst', 'Worst month', (v) => fracSg(v, 1), 1], ['pctPos', 'Positive months', (v) => frac(v, 0), 1],
  ['best12', 'Best 12 months', (v) => fracSg(v, 1), 1], ['worst12', 'Worst 12 months', (v) => fracSg(v, 1), 1],
];
const TR_KEYS = ['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y', '10Y', '15Y', '20Y', 'SI'];

/** Index of the best value in a row: dir 1 = highest, -1 = lowest, 0 = none. */
const bestIdx = (vals, dir) => { if (!dir) return -1; let bi = -1; vals.forEach((v, i) => { if (v == null || !Number.isFinite(v)) return; if (bi < 0 || (dir > 0 ? v > vals[bi] : v < vals[bi])) bi = i; }); return vals.filter((v) => v != null).length > 1 ? bi : -1; };

/**
 * Weekly-return correlation between two funds over the last 3 years (from the dividend-adjusted
 * weekly closes the ETF screen loads), or null with fewer than a year of overlapping weeks.
 */
function corr3y(a, b) {
  const A = S.long[a], B = S.long[b];
  if (!A || !B || !A.pts || !B.pts) return null;
  const cut = new Date(Date.now() - 3 * 365.25 * 864e5).toISOString().slice(0, 10);
  const mb = new Map(B.pts.filter((p) => p.t >= cut).map((p) => [p.t, p.v]));
  const pa = A.pts.filter((p) => p.t >= cut && mb.has(p.t));
  if (pa.length < 53) return null;
  const ra = [], rb = [];
  for (let i = 1; i < pa.length; i++) {
    ra.push(pa[i].v / pa[i - 1].v - 1);
    rb.push(mb.get(pa[i].t) / mb.get(pa[i - 1].t) - 1);
  }
  return pearson(ra, rb);
}

/**
 * What else to compare against, one click each, most relevant first:
 *  - a stock: its peers (same sub-industry, closest in size, then Yahoo's similar stocks, which can
 *    be outside the S&P 500), then its sector fund;
 *  - a fund: the funds that move most like it (3-year weekly correlation), at most one per theme so
 *    the choices differ (QQQM: QQQ, a growth fund, a tech fund…), or same-theme funds before the
 *    histories load;
 *  - the S&P 500 last, and only when no broad U.S. benchmark is in the comparison yet.
 */
function compSuggestions(syms, pr) {
  const out = [], add = (sym, why, tip) => { if (sym && !syms.includes(sym) && !out.some((x) => x[0] === sym)) out.push([sym, why, tip || why]); };
  const eq = syms.find((s) => getMeta(s).type === 'EQUITY'), fund = ETF_INFO[syms[0]] ? syms[0] : null;
  if (eq && !fund) {
    const u = S.universe && S.universe.holdings.find((h) => h.sym === eq), etf = u && SECTOR_ETFS.find((x) => x[1] === u.sector);
    if (pr && pr.peers) {
      // a mix: the two closest same-industry peers, one of Yahoo's similar stocks (often outside the
      // S&P 500), the sector fund, then the rest
      const ind = pr.peers.filter((p) => p.why !== 'similar'), simi = pr.peers.filter((p) => p.why === 'similar');
      const peer = (p) => add(p.sym, 'peer', `Peer of ${eq}: same industry (${p.why}), close in size`);
      const like = (p) => add(p.sym, 'similar', `Similar stock to ${eq} (Yahoo Finance)`);
      ind.slice(0, 2).forEach(peer); simi.slice(0, 1).forEach(like);
      if (pr.sectorEtf) add(pr.sectorEtf, 'sector', `${pr.sector || 'Sector'} sector fund`);
      ind.slice(2).forEach(peer); simi.slice(1).forEach(like);
    } else {
      (peersOf(eq, 4) || []).slice(1, 3).forEach((p) => add(p, 'peer', `Peer of ${eq}: same sector (${u ? u.sector : ''})`));
      if (etf) add(etf[0], 'sector', `${u.sector} sector fund`);
    }
  }
  if (fund) {
    const ranked = ETF_ALL.filter((x) => x !== fund && !syms.includes(x)).map((x) => ({ x, c: corr3y(fund, x) }))
      .filter((r) => r.c != null && r.c > 0.6).sort((a, b) => b.c - a.c);
    const themes = new Set(syms.map((x) => ETF_INFO[x] && ETF_INFO[x].theme).filter(Boolean));
    for (const r of ranked) {
      const th = ETF_INFO[r.x].theme;
      if (themes.has(th) && r.x !== ranked[0].x) continue; // one per theme, so the suggestions differ
      themes.add(th);
      add(r.x, 'similar', `Moves closely with ${fund}: ${r.c.toFixed(2)} correlation of weekly returns over 3 years (${th})`);
      if (out.length >= 3) break;
    }
    if (!out.length) for (const g of THEME_GROUPS) for (const [name, list] of g.themes) if (list.includes(fund)) list.forEach((x) => add(x, 'similar', `Another fund tracking ${name}`));
  }
  const broad = ['SPY', 'VOO', 'IVV', 'SPYM', 'VTI', 'ITOT', 'SCHB', '^GSPC'];
  // no broad benchmark yet: the S&P 500 always gets one of the (up to four) visible slots
  if (!syms.some((x) => broad.includes(x)) && !out.some((x) => x[0] === BENCH)) out.splice(Math.min(3, out.length), 0, [BENCH, 'S&P 500', 'The S&P 500, the standard U.S. benchmark']);
  return out.slice(0, 5);
}

/** Compare's two-column sections (profile | risk, …) sit side by side only when each half fits its
 *  widest table: the row labels (~200px) plus ~105px per ticker (profile values such as "Consumer
 *  Defensive" or "$767.3B" are the longest). Otherwise they stack into one full-width column, so no
 *  table is ever squeezed or cut off. */
const cmpCols = (n) => ({ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${200 + 105 * n}px), 1fr))` }); // min(100%…): one column on a phone

/** Up to six side by side: enough for a real comparison, and every table, chart legend and colour
 *  stays readable (six distinct line colours, six value columns). */
export const COMP_MAX = 6;

/**
 * The comparison's tickers as chips. Any of them can be removed with × (SPY included, and the
 * security you started from), down to one; a box adds a ticker and one-click suggestions offer
 * sensible things to compare against. Names shorten as the row fills so it never gets crowded.
 */
function CompPicker({ syms, onChange, onPick }) {
  const [txt, setTxt] = useState('');
  const room = COMP_MAX - syms.length;
  const eq = syms.find((s) => getMeta(s).type === 'EQUITY');
  const pr = useAsync(() => (eq && isLive() ? cachedApi('/api/peers?sym=' + encodeURIComponent(eq), 86400e3, 30000) : null), [eq]);
  // comparing a fund: load every ETF's weekly history once (cached), so its closest matches can be ranked
  const fund0 = ETF_INFO[syms[0]] ? syms[0] : null;
  const fl = useAsync(() => (fund0 && isLive() ? ensureLong([...new Set([fund0, ...ETF_ALL])]).then(() => true) : null), [fund0]);
  void fl;
  const sugg = room > 0 ? compSuggestions(syms, pr.data).slice(0, Math.min(4, room)) : [];
  const nameLen = syms.length <= 2 ? 24 : syms.length <= 4 ? 12 : 0;
  const addSym = (x) => { const t = String(x || '').trim().toUpperCase(); setTxt(''); if (t && !syms.includes(t) && syms.length < COMP_MAX) onChange([...syms, t]); };
  return (
    <div className="sub cmp-pick">
      {syms.map((s, i) => {
        const name = (ETF_INFO[s] && ETF_INFO[s].what) || String(getMeta(s).name || '');
        return (
          <span key={s} className="cmp-chip" title={name}>
            <span style={{ color: PAL(i) }}>■</span> <b className="amb click" onClick={() => onPick(s, 'DES')} title={`Open ${s}`}>{s}</b>
            {nameLen > 0 && <span className="dim">{name.length > nameLen ? name.slice(0, nameLen - 1) + '…' : name}</span>}
            {syms.length > 1 && <button className="cmp-x" onClick={() => onChange(syms.filter((x) => x !== s))} title={`Remove ${s}`} aria-label={`Remove ${s}`}>×</button>}
          </span>
        );
      })}
      {room > 0 ? (
        <input className="cmp-add" value={txt} placeholder="+ ADD TICKER" maxLength={14} spellCheck={false}
          onChange={(e) => setTxt(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === 'Enter') addSym(txt); e.stopPropagation(); }} title={`Type a ticker and press Enter (up to ${COMP_MAX})`} />
      ) : <span className="mut" title="Remove one to add another">{COMP_MAX} MAX</span>}
      {!!sugg.length && <span className="mut">ADD:</span>}
      {sugg.map(([sym, why, tip]) => <button key={sym} className="btn" onClick={() => addSym(sym)} title={`Add ${sym}: ${tip}`}>{sym} <span className="mut">{why}</span></button>)}
    </div>
  );
}

export function COMPView({ syms, tab0, note, onPick, tick, onChange }) {
  const [tab, setTab] = useState(tab0 || 'SUMMARY'), [per, setPer] = useState('MAX'), [roll, setRoll] = useState('3Y');
  const st = useAsync(async () => {
    const all = [...new Set([...syms, BENCH])], errs = [];
    await Promise.all(all.map((s) => ensureMax(s).catch((e) => errs.push(`${s}: ${e.message}`))));
    const eq = syms.filter((s) => getMeta(s).type === 'EQUITY');
    await Promise.all([ensureProfiles(syms), ensureQX(syms), ...eq.map(ensureFin)]);
    return { errs };
  }, [syms.join(',')]);
  const rf = riskFree();
  const D = useMemo(() => {
    if (!st.data) return null;
    const ser = Object.fromEntries([...syms, BENCH].map((s) => [s, totalReturnSeries(s)]));
    const firsts = syms.map((s) => ser[s][0].t), common = firsts.reduce((a, b) => (a > b ? a : b));
    const last = syms.map((s) => ser[s][ser[s].length - 1].t).reduce((a, b) => (a < b ? a : b));
    const years = { '1Y': 1, '3Y': 3, '5Y': 5, '10Y': 10, '20Y': 20 }[per];
    const from = years ? new Date(Date.parse(last) - years * 365.25 * 864e5).toISOString().slice(0, 10) : common;
    const start = from < common ? common : from;
    const mon = Object.fromEntries(Object.entries(ser).map(([s, v]) => [s, monthlyReturns(v)]));
    const cut = start.slice(0, 7), mWin = (s) => mon[s].filter((x) => x.m > cut);
    const risk = syms.map((s) => riskStats(mWin(s), mWin(BENCH), rf));
    return { ser, common, start, last, mon, mWin, risk, tr: syms.map((s) => trailingReturns(ser[s])), shortWindow: years && from < common };
  }, [st.data, per, Math.floor(Date.now() / 120e3)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (st.loading) return <Loading what={`FULL HISTORIES FOR ${syms.join(', ')}`} />;
  if (!D) return <Empty msg={'Could not load: ' + (st.err || '')} />;
  // Only offer what the common history can actually fill: no 10Y view of a 3-year-old fund, no
  // calendar-year chart without a full year, no holdings for stocks, no valuation for funds.
  const yrs = yearsBetween(D.common, D.last), lastY = +D.last.slice(0, 4);
  const perOpts = [['MAX', 'COMMON HISTORY'], ...['20Y', '10Y', '5Y', '3Y', '1Y'].filter((p) => yrs >= parseInt(p, 10) * 0.98)];
  const rollOpts = ['1Y', '3Y', '5Y', '10Y'].filter((w) => yrs >= parseInt(w, 10) + 0.5);
  const tabs = COMP_TABS.filter((t) => (t === 'ANNUAL' ? D.common <= `${lastY - 1}-01-15`
    : t === 'ROLLING' ? rollOpts.length > 0
      : t === 'HOLDINGS' ? syms.some((x) => getProfile(x) && getProfile(x).fund)
        : t === 'VALUATION' ? syms.some((x) => getMeta(x).type === 'EQUITY') : true));
  // a choice that no longer applies falls back to one that does (a longer period would equal MAX anyway)
  const tabE = tabs.includes(tab) ? tab : 'SUMMARY', perE = perOpts.some((o) => (Array.isArray(o) ? o[0] : o) === per) ? per : 'MAX';
  const rollE = rollOpts.includes(roll) ? roll : rollOpts[rollOpts.length - 1];
  const head = (
    <>
      <Head title="COMPARE" right={<Seg opts={tabs} val={tabE} set={setTab} />} />
      <CompPicker syms={syms} onPick={onPick} onChange={(list) => onChange && onChange(list, tabE)} />
      {['SUMMARY', 'GROWTH', 'DRAWDOWN'].includes(tabE) && <div className="sub"><span className="mut">{tabE === 'SUMMARY' ? 'RISK STATISTICS OVER' : 'PERIOD'}</span>{perOpts.length > 1 && <Seg opts={perOpts} val={perE} set={setPer} />}
        <span className="mut">{dateLabel(D.start)} → {dateLabel(D.last)} ({yearsBetween(D.start, D.last).toFixed(1)} yrs){D.shortWindow ? ` · limited by the youngest fund (from ${dateLabel(D.common)})` : ''}</span>
        </div>}
    </>
  );
  let body;
  if (tabE === 'SUMMARY') body = <CompSummary syms={syms} D={D} />;
  else if (tabE === 'GROWTH') body = <CompGrowth syms={syms} D={D} />;
  else if (tabE === 'ANNUAL') body = <CompAnnual syms={syms} D={D} />;
  else if (tabE === 'ROLLING') body = <CompRolling syms={syms} D={D} roll={rollE} setRoll={setRoll} opts={rollOpts} />;
  else if (tabE === 'DRAWDOWN') body = <CompDrawdown syms={syms} D={D} />;
  else if (tabE === 'HOLDINGS') body = <CompHoldings syms={syms} onPick={onPick} />;
  else body = syms.some((s) => getMeta(s).type === 'EQUITY') ? <RVView tickers={syms} note={note || 'Trailing valuation, margins, analyst upside and returns'} onPick={onPick} tick={tick} />
    : <Empty msg="Valuation (multiples, margins, analyst targets) applies to stocks. For funds, see SUMMARY and HOLDINGS." />;
  EXP.view = () => ({ name: 'COMP_' + syms.join('_'), header: ['metric', ...syms], rows: [
    ...TR_KEYS.map((k) => [k + (['3Y', '5Y', '10Y', '15Y', '20Y', 'SI'].includes(k) ? ' ann' : ''), ...D.tr.map((t) => (t[k] ? annOr(t[k]) : null))]),
    ...RISK_ROWS.map(([k, l]) => [l, ...D.risk.map((r) => (r ? r[k] : null))]),
  ] });
  return <div className="fill">{head}{body}{st.data.errs.length > 0 && <Note><span className="neg">{st.data.errs.join(' · ')}</span></Note>}</div>;
}

/** Currency prefix for money values: $ for U.S. dollars, the symbol or code otherwise (London prices are in pence, GBp). */
const CCY = { USD: '$', EUR: '€', GBP: '£', GBp: 'GBp ', JPY: '¥', CNY: 'CN¥', HKD: 'HK$', CAD: 'C$', AUD: 'A$', CHF: 'CHF ', INR: '₹', KRW: '₩' };
const ccyPre = (c) => CCY[c] || (c ? c + ' ' : '$');

function CompSummary({ syms, D }) {
  const facts = syms.map((s) => {
    const m = getMeta(s), f = fundFacts(s), p = getProfile(s), fund = p && p.fund;
    return { s, type: m.type, cat: fund ? fund.category : (ETF_INFO[s] || {}).what || (p && p.about && p.about.sector) || m.type, first: D.ser[s][0].t,
      size: m.type === 'ETF' ? f.aum : (p && p.stats && p.stats.mcap) || (S.qx[s] && S.qx[s].marketCap), er: m.type === 'ETF' ? f.er : null, yld: f.yld, px: quote(s).last,
      ccy: m.ccy || 'USD' };
  });
  const mixedCcy = new Set(facts.map((f) => f.ccy)).size > 1;
  const Row = ({ label, vals, fmt, dir, tip }) => { const bi = bestIdx(vals, dir); return <tr title={tip}><td className="l">{label}</td>{vals.map((v, i) => <td key={i} className={(i === bi ? 'amb b ' : '') + (dir && fmt === pct1 ? cls(v) : '')}>{fmt(v, i)}</td>)}</tr>; };
  const corr = syms.map((a) => syms.map((b) => { const ma = new Map(D.mWin(a).map((x) => [x.m, x.r])), mb = D.mWin(b).filter((x) => ma.has(x.m)); return mb.length > 6 ? pearson(mb.map((x) => ma.get(x.m)), mb.map((x) => x.r)) : null; }));
  return (
    <div className="cmpg" style={cmpCols(syms.length)}>
      <div>
        <div className="kvh">PROFILE</div>
        <div className="tsc"><table className="t"><thead><tr><th className="l" />{syms.map((s, i) => <th key={s} style={{ color: PAL(i) }}>{s}</th>)}</tr></thead><tbody>
          <tr><td className="l">Type</td>{facts.map((f) => <td key={f.s}>{f.type}</td>)}</tr>
          <tr><td className="l">Category</td>{facts.map((f) => <td key={f.s} className="ell" style={{ maxWidth: 120 }} title={f.cat}>{f.cat}</td>)}</tr>
          <Row label="Inception / first data" vals={facts.map((f) => f.first)} fmt={(v) => dateLabel(v)} />
          {/* each listing's own currency, not converted; sizes in different currencies aren't ranked against each other */}
          <Row label="AUM / market cap" vals={facts.map((f) => f.size)} fmt={(v, i) => (v ? ccyPre(facts[i].ccy) + fbig(v, 1) : '—')} dir={mixedCcy ? null : 1} />
          <Row label="Expense ratio" vals={facts.map((f) => f.er)} fmt={(v) => (v == null ? '—' : (v * 100).toFixed(2) + '%')} dir={-1} />
          <Row label="Yield (TTM)" vals={facts.map((f) => f.yld)} fmt={(v) => frac(v, 2)} dir={1} />
          <Row label="Price" vals={facts.map((f) => f.px)} fmt={(v, i) => (facts[i].ccy !== 'USD' && v != null ? ccyPre(facts[i].ccy) : '') + fx(v)} />
          <tr><td className="l">Cost of $10K / year</td>{facts.map((f) => <td key={f.s}>{f.er == null ? '—' : '$' + (f.er * 1e4).toFixed(0)}</td>)}</tr>
        </tbody></table></div>
        <div className="kvh">TRAILING TOTAL RETURNS <span className="mut">(3Y+ annualized)</span></div>
        <div className="tsc"><table className="t"><thead><tr><th className="l" />{syms.map((s, i) => <th key={s} style={{ color: PAL(i) }}>{s}</th>)}</tr></thead><tbody>
          {TR_KEYS.map((k) => { const vals = D.tr.map((t) => (t[k] ? annOr(t[k]) : null)); if (vals.every((v) => v == null)) return null; return <Row key={k} label={k === 'SI' ? 'Since inception' : k} vals={vals} fmt={pct1} dir={1} tip={k === 'SI' ? D.tr.map((t, i) => `${syms[i]} from ${t.SI && t.SI.from}`).join(' · ') : null} />; })}
        </tbody></table></div>
      </div>
      <div>
        <div className="kvh">RISK & RETURN · MONTHLY RETURNS {dateLabel(D.start)} → {dateLabel(D.last)}</div>
        <div className="tsc"><table className="t"><thead><tr><th className="l" />{syms.map((s, i) => <th key={s} style={{ color: PAL(i) }}>{s}</th>)}</tr></thead><tbody>
          {RISK_ROWS.map(([k, l, f, dir]) => <Row key={k} label={l} vals={D.risk.map((r) => (r ? r[k] : null))} fmt={f} dir={dir} />)}
        </tbody></table></div>
        <div className="kvh">CORRELATION OF MONTHLY RETURNS</div>
        <div className="tsc"><table className="t"><thead><tr><th className="l" />{syms.map((s) => <th key={s}>{s}</th>)}</tr></thead><tbody>
          {syms.map((a, i) => <tr key={a}><td className="l amb">{a}</td>{syms.map((b, j) => <td key={b} style={{ background: i === j ? '#111' : heat(corr[i][j] == null ? NaN : corr[i][j]) }}>{corr[i][j] == null ? '—' : corr[i][j].toFixed(2)}</td>)}</tr>)}
        </tbody></table></div>
      </div>
      <Note>{mixedCcy ? `Prices and sizes are in each listing's own currency (${[...new Set(facts.map((f) => f.ccy))].join(', ')}), not converted, so sizes aren't ranked against each other. ` : ''}Amber marks the best value in each row. Statistics use month-end total returns (dividends reinvested) over the window shown; Sharpe and Sortino use the current 3-month T-bill yield. Up/down capture: the fund's return in months when {BENCH} rose / fell, relative to {BENCH} (below 100% on the way down is good).</Note>
    </div>
  );
}

/** Rebase every series to a common date grid (the first symbol's dates), carrying values forward over gaps. */
function onGrid(syms, D, from, map) {
  const base = D.ser[syms[0]].filter((p) => p.t >= from).map((p) => p.t);
  return { dates: base, series: syms.map((s, i) => { const pts = map(D.ser[s], s), mp = new Map(pts.map((p) => [p.t, p.v])); let last = null; return { name: s, color: PAL(i), v: base.map((d) => (mp.has(d) ? (last = mp.get(d)) : last)) }; }) };
}

function CompGrowth({ syms, D }) {
  const g = useMemo(() => onGrid(syms, D, D.start, (s) => rebase(s, D.start, 1e4)), [D, syms]);
  const draw = useCallback((ctx, W, H, hv) => drawLines(ctx, W, H, hv, { x: g.dates, yFmt: (v) => '$' + fbig(v, 1), series: g.series, title: `GROWTH OF $10,000 FROM ${dateLabel(D.start)} · dividends reinvested` }), [g, D.start]);
  const ends = g.series.map((s) => s.v[s.v.length - 1]), yrs = yearsBetween(D.start, D.last);
  return (
    <div className="fill">
      <Canvas draw={draw} minH={240} />
      <div className="tsc"><table className="t"><thead><tr><th className="l">$10,000 INVESTED {dateLabel(D.start)}</th>{syms.map((s, i) => <th key={s} style={{ color: PAL(i) }}>{s}</th>)}</tr></thead><tbody>
        <tr><td className="l">Ending value</td>{ends.map((v, i) => <td key={i} className="w b">{'$' + fx(v, 0)}</td>)}</tr>
        <tr><td className="l">Total return</td>{ends.map((v, i) => <td key={i} className={cls(v - 1e4)}>{fracSg(v / 1e4 - 1, 1)}</td>)}</tr>
        <tr><td className="l">Annualized</td>{ends.map((v, i) => <td key={i} className={cls(v - 1e4)}>{fracSg(Math.pow(v / 1e4, 1 / yrs) - 1, 2)}</td>)}</tr>
      </tbody></table></div>
    </div>
  );
}

function CompAnnual({ syms, D }) {
  const ys = syms.map((s) => Object.fromEntries(yearlyReturns(D.ser[s]).map((y) => [y.year, y])));
  const first = +D.common.slice(0, 4), lastY = +D.last.slice(0, 4), years = [];
  for (let y = Math.max(first, lastY - 14); y <= lastY; y++) years.push(y);
  const draw = useCallback((ctx, W, H, hv) => drawBars(ctx, W, H, hv, { labels: years.map((y) => String(y).slice(2)), yFmt: (v) => v.toFixed(0) + '%',
    series: syms.map((s, i) => ({ name: s, color: PAL(i), v: years.map((y) => (ys[i][y] ? ys[i][y].ret * 100 : null)) })) }), [D]); // eslint-disable-line react-hooks/exhaustive-deps
  const stat = (i, f) => { const v = years.map((y) => ys[i][y]).filter((x) => x && !x.partial && !x.ytd).map((x) => x.ret); return v.length ? f(v) : null; };
  return (
    <div className="fill">
      <Canvas draw={draw} minH={200} />
      <div className="tsc"><table className="t"><thead><tr><th className="l">YEAR</th>{syms.map((s, i) => <th key={s} style={{ color: PAL(i) }}>{s}</th>)}<th>SPREAD</th></tr></thead><tbody>
        {years.slice().reverse().map((y) => { const vals = ys.map((m) => (m[y] ? m[y].ret : null)), bi = bestIdx(vals, 1), ok = vals.filter((v) => v != null);
          return <tr key={y}><td className="l">{y}{ys.some((m) => m[y] && m[y].ytd) ? ' YTD' : ys.some((m) => m[y] && m[y].partial) ? ' (part)' : ''}</td>{vals.map((v, i) => <td key={i} className={(i === bi ? 'b ' : '') + cls(v)} style={{ background: v == null ? null : heat(v / 0.35) }}>{pct1(v)}</td>)}<td className="dim">{ok.length > 1 ? frac(Math.max(...ok) - Math.min(...ok), 1) : '—'}</td></tr>; })}
        <tr className="tot"><td className="l">AVERAGE (full years)</td>{syms.map((_, i) => <td key={i}>{pct1(stat(i, (v) => v.reduce((a, x) => a + x, 0) / v.length))}</td>)}<td /></tr>
        <tr><td className="l">Best year</td>{syms.map((_, i) => <td key={i} className="pos">{pct1(stat(i, (v) => Math.max(...v)))}</td>)}<td /></tr>
        <tr><td className="l">Worst year</td>{syms.map((_, i) => <td key={i} className="neg">{pct1(stat(i, (v) => Math.min(...v)))}</td>)}<td /></tr>
        <tr><td className="l">Positive years</td>{syms.map((_, i) => <td key={i}>{stat(i, (v) => `${v.filter((x) => x > 0).length}/${v.length}`) || '—'}</td>)}<td /></tr>
        <tr><td className="l">Years ranked #1</td>{syms.map((_, i) => <td key={i}>{years.filter((y) => bestIdx(ys.map((m) => (m[y] ? m[y].ret : null)), 1) === i).length}</td>)}<td /></tr>
      </tbody></table></div>
    </div>
  );
}

function CompRolling({ syms, D, roll, setRoll, opts }) {
  const years = { '1Y': 1, '3Y': 3, '5Y': 5, '10Y': 10 }[roll];
  const g = useMemo(() => {
    const rs = syms.map((s) => rollingReturns(D.ser[s].filter((p) => p.t >= D.common), years));
    const base = rs[0].map((p) => p.t);
    return { dates: base, rs, series: syms.map((s, i) => { const mp = new Map(rs[i].map((p) => [p.t.slice(0, 7), p.v])); return { name: s, color: PAL(i), v: base.map((d) => mp.get(d.slice(0, 7)) ?? null) }; }) };
  }, [D, roll]); // eslint-disable-line react-hooks/exhaustive-deps
  const draw = useCallback((ctx, W, H, hv) => drawLines(ctx, W, H, hv, { x: g.dates, zero: true, yFmt: (v) => (v * 100).toFixed(0) + '%', series: g.series, title: `ROLLING ${roll} ANNUALIZED RETURN (month ends, common history)` }), [g, roll]);
  const med = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
  return (
    <div className="fill">
      <div className="sub"><span className="mut">WINDOW</span><Seg opts={opts} val={roll} set={setRoll} /></div>
      {g.dates.length < 3 ? <Empty msg={`Not enough common history for ${roll} rolling windows.`} /> : <Canvas draw={draw} minH={220} />}
      <div className="tsc"><table className="t"><thead><tr><th className="l">ROLLING {roll} (annualized)</th>{syms.map((s, i) => <th key={s} style={{ color: PAL(i) }}>{s}</th>)}</tr></thead><tbody>
        {[['Latest', (v) => v[v.length - 1]], ['Median', med], ['Best', (v) => Math.max(...v)], ['Worst', (v) => Math.min(...v)], ['% of windows positive', (v) => v.filter((x) => x > 0).length / v.length, true]].map(([l, f, p]) => (
          <tr key={l}><td className="l">{l}</td>{g.rs.map((r, i) => { const v = r.map((x) => x.v); const x = v.length ? f(v) : null; return <td key={i} className={p ? '' : cls(x)}>{p ? frac(x, 0) : pct1(x)}</td>; })}</tr>
        ))}
        <tr><td className="l">Windows</td>{g.rs.map((r, i) => <td key={i} className="dim">{r.length}</td>)}</tr>
      </tbody></table></div>
      <Note>Each point is the annualized return over the preceding {roll}. Rolling windows show how consistent a fund's results were, not just the single start date a trailing return depends on.</Note>
    </div>
  );
}

function CompDrawdown({ syms, D }) {
  const g = useMemo(() => onGrid(syms, D, D.start, (s) => drawdowns(s.filter((p) => p.t >= D.start))), [D, syms]);
  const draw = useCallback((ctx, W, H, hv) => drawLines(ctx, W, H, hv, { x: g.dates, zero: true, yFmt: (v) => (v * 100).toFixed(0) + '%', series: g.series, title: 'DRAWDOWN FROM PEAK (daily, total return)' }), [g]);
  const info = syms.map((s) => {
    const dd = drawdowns(D.ser[s].filter((p) => p.t >= D.start));
    let mi = 0;
    dd.forEach((p, i) => { if (p.v < dd[mi].v) mi = i; });
    const rec = dd.slice(mi).find((p) => p.v >= -1e-9);
    let pk = mi; while (pk > 0 && dd[pk].v < -1e-9) pk--;
    return { mdd: dd[mi].v, trough: dd[mi].t, peak: dd[pk].t, rec: rec ? rec.t : null, cur: dd[dd.length - 1].v };
  });
  return (
    <div className="fill">
      <Canvas draw={draw} minH={220} />
      <div className="tsc"><table className="t"><thead><tr><th className="l" />{syms.map((s, i) => <th key={s} style={{ color: PAL(i) }}>{s}</th>)}</tr></thead><tbody>
        <tr><td className="l">Max drawdown</td>{info.map((x, i) => <td key={i} className="neg b">{frac(x.mdd, 1)}</td>)}</tr>
        <tr><td className="l">Peak</td>{info.map((x, i) => <td key={i}>{dateLabel(x.peak)}</td>)}</tr>
        <tr><td className="l">Trough</td>{info.map((x, i) => <td key={i}>{dateLabel(x.trough)}</td>)}</tr>
        <tr><td className="l">Recovered</td>{info.map((x, i) => <td key={i} className={x.rec ? '' : 'neg'}>{x.rec ? dateLabel(x.rec) : 'not yet'}</td>)}</tr>
        <tr><td className="l">Peak to recovery</td>{info.map((x, i) => <td key={i}>{x.rec ? `${Math.round(yearsBetween(x.peak, x.rec) * 12)} months` : '—'}</td>)}</tr>
        <tr><td className="l">Current drawdown</td>{info.map((x, i) => <td key={i} className={cls(x.cur)}>{frac(x.cur, 1)}</td>)}</tr>
      </tbody></table></div>
    </div>
  );
}

const GICS_FROM_YAHOO = { Technology: 'Information Technology', 'Financial Services': 'Financials', Healthcare: 'Health Care', 'Consumer Cyclical': 'Consumer Discretionary',
  'Consumer Defensive': 'Consumer Staples', 'Basic Materials': 'Materials' };
export const gicsName = (k) => GICS_FROM_YAHOO[k] || k;

function CompHoldings({ syms, onPick }) {
  const funds = syms.filter((s) => getProfile(s) && getProfile(s).fund);
  if (!funds.length) return <Empty msg={isLive() ? 'No fund holdings data for these securities (holdings are available for ETFs and mutual funds).' : 'Holdings need the data server, or pick ETFs.'} />;
  const F = funds.map((s) => getProfile(s).fund);
  const secs = [...new Set(F.flatMap((f) => f.sectors.map((x) => gicsName(x.k))))];
  const secW = F.map((f) => Object.fromEntries(f.sectors.map((x) => [gicsName(x.k), x.w])));
  const assets = ['stock', 'bond', 'cash', 'other', 'preferred', 'convertible'].filter((k) => F.some((f) => f.assets[k] > 0.001));
  return (
    <div className="cmpg" style={cmpCols(syms.length)}>
      <div>
        {funds.length > 1 && <>
          <div className="kvh">OVERLAP OF TOP HOLDINGS <span className="mut">(sum of the smaller weight in each shared holding)</span></div>
          <div className="tsc"><table className="t"><thead><tr><th className="l" />{funds.map((s) => <th key={s}>{s}</th>)}</tr></thead><tbody>
            {funds.map((a, i) => <tr key={a}><td className="l amb">{a}</td>{funds.map((b, j) => { const o = holdingsOverlap(F[i].holdings, F[j].holdings); return <td key={b} style={{ background: i === j ? '#111' : heat(o.w * 2) }}>{i === j ? '—' : `${frac(o.w, 1)} (${o.n})`}</td>; })}</tr>)}
          </tbody></table></div>
        </>}
        <div className="kvh">ASSET ALLOCATION</div>
        <div className="tsc"><table className="t"><thead><tr><th className="l" />{funds.map((s) => <th key={s}>{s}</th>)}</tr></thead><tbody>
          {assets.map((k) => <tr key={k}><td className="l">{k[0].toUpperCase() + k.slice(1)}</td>{F.map((f, i) => <td key={i}>{frac(f.assets[k], 1)}</td>)}</tr>)}
        </tbody></table></div>
        {secs.length > 0 && <><div className="kvh">SECTOR WEIGHTS</div>
          <div className="tsc"><table className="t"><thead><tr><th className="l" />{funds.map((s) => <th key={s}>{s}</th>)}</tr></thead><tbody>
            {secs.sort((a, b) => (secW[0][b] || 0) - (secW[0][a] || 0)).map((k) => <tr key={k}><td className="l">{k}</td>{secW.map((w, i) => <td key={i} style={{ background: heat((w[k] || 0) * 2.5) }}>{frac(w[k] || 0, 1)}</td>)}</tr>)}
          </tbody></table></div></>}
        <div className="kvh">CHARACTERISTICS</div>
        <div className="tsc"><table className="t"><thead><tr><th className="l" />{funds.map((s) => <th key={s}>{s}</th>)}</tr></thead><tbody>
          {[['P/E', (f) => f.equity && f.equity.pe, (v) => (v ? v.toFixed(1) + 'x' : '—')], ['P/B', (f) => f.equity && f.equity.pb, (v) => (v ? v.toFixed(1) + 'x' : '—')],
            ['Duration (yrs)', (f) => f.bond && f.bond.duration, (v) => (v ? v.toFixed(1) : '—')], ['Turnover', (f) => f.turnover, (v) => frac(v, 0)],
            ['Top-10 concentration', (f) => f.holdings.reduce((a, h) => a + h.w, 0), (v) => frac(v, 1)]].map(([l, g, f]) => <tr key={l}><td className="l">{l}</td>{F.map((x, i) => <td key={i}>{f(g(x))}</td>)}</tr>)}
        </tbody></table></div>
      </div>
      <div>
        {funds.map((s, i) => (
          <div key={s}>
            <div className="kvh"><span style={{ color: PAL(syms.indexOf(s)) }}>■</span> {s} · TOP HOLDINGS</div>
            <div className="tsc"><table className="t"><tbody>{F[i].holdings.map((h, k) => <tr key={k} className={h.sym ? 'click' : ''} onClick={() => h.sym && onPick(h.sym)}><td className="l amb" style={{ width: 70 }}>{h.sym || ''}</td><td className="l dim ell" style={{ maxWidth: 220 }}>{h.name}</td><td>{frac(h.w, 2)}</td><td className="l"><Bar v={h.w} max={F[i].holdings[0] ? F[i].holdings[0].w : 1} w={70} one /></td></tr>)}</tbody></table></div>
          </div>
        ))}
      </div>
      <Note>Yahoo publishes each fund's top holdings (usually ten), so overlap is a lower bound measured on those positions. Sector names follow Yahoo's (Morningstar) classification mapped to GICS names.</Note>
    </div>
  );
}

// ---------------------------------------------------------------- fund DES
export function FundDES({ sym, tick, onPick, onCmd }) {
  const [, force] = useState(0);
  useEffect(() => { let on = true; Promise.all([ensureProfile(sym), ensureQX([sym]), ensureLong([sym, BENCH])]).then(() => on && force((x) => x + 1)); return () => { on = false; }; }, [sym]);
  const p = getProfile(sym), fund = p && p.fund, f = fundFacts(sym), m = getMeta(sym), q = quote(sym), dp = dps(sym);
  const pts = weeklySeries(sym), bpts = weeklySeries(BENCH);
  const tr = pts ? trailingReturns(pts) : {}, btr = bpts ? trailingReturns(bpts) : {};
  const ann = useMemo(() => (pts ? yearlyReturns(pts).filter((y) => !y.partial) : []), [pts && pts.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const bAnn = useMemo(() => (bpts ? Object.fromEntries(yearlyReturns(bpts).map((y) => [y.year, y.ret])) : {}), [bpts && bpts.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const catAnn = fund ? Object.fromEntries(fund.annual.map((a) => [a.year, a.cat])) : {};
  const shown = ann.slice(-12);
  const drawAnn = useCallback((ctx, W, H, hv) => drawBars(ctx, W, H, hv, { labels: shown.map((y) => String(y.year).slice(2) + (y.ytd ? '*' : '')), yFmt: (v) => v.toFixed(0) + '%',
    series: [{ name: sym, color: C.amber, v: shown.map((y) => y.ret * 100) }, ...(Object.keys(catAnn).length ? [{ name: 'CATEGORY', color: '#888', v: shown.map((y) => (catAnn[y.year] == null ? null : catAnn[y.year] * 100)) }] : []), { name: BENCH, color: C.white, v: shown.map((y) => (bAnn[y.year] == null ? null : bAnn[y.year] * 100)) }] }), [shown, sym]); // eslint-disable-line react-hooks/exhaustive-deps
  const growth = useMemo(() => (pts ? pts.map((x) => x.v / pts[0].v * 1e4) : null), [pts && pts.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const drawG = useCallback((ctx, W, H, hv) => pts && drawLines(ctx, W, H, hv, { x: pts.map((x) => x.t), legend: false, yFmt: (v) => '$' + fbig(v, 1), series: [{ name: sym, color: C.amber, v: growth, width: 1.4 }] }), [growth]); // eslint-disable-line react-hooks/exhaustive-deps
  const yrsLive = pts ? yearsBetween(pts[0].t, pts[pts.length - 1].t) : null;
  EXP.view = () => ({ name: 'DES_' + sym, header: ['period', 'fund_ann', BENCH], rows: TR_KEYS.map((k) => [k, tr[k] ? annOr(tr[k]) : null, btr[k] ? annOr(btr[k]) : null]) });

  const facts = [
    ['FUND FAMILY', fund ? fund.family || '—' : '…'], ['CATEGORY', fund ? fund.category || '—' : (ETF_INFO[sym] || {}).what || '—'],
    ['STRUCTURE', fund ? fund.legalType || '—' : '—'], ['INCEPTION', f.first ? `${dateLabel(f.first)}${yrsLive ? ` (${yrsLive.toFixed(1)} yrs)` : ''}` : '—'],
    ['ASSETS (AUM)', f.aum ? '$' + fbig(f.aum, 2) + (f.aumFundLevel ? '†' : '') : '—', '', f.aumFundLevel ? "Yahoo's whole-fund figure, including the fund's other share classes" : 'Assets of the ETF itself'],
    ['THEME', f.theme ? `${f.theme} (${f.group.toLowerCase()})` : '—'], ['EXPENSE RATIO', f.er == null ? '—' : (f.er * 100).toFixed(2) + '%', '', 'Annual cost as a share of assets'],
    ['COST PER $10K / YEAR', f.er == null ? '—' : '$' + (f.er * 1e4).toFixed(0)], ['YIELD (TTM)', frac(f.yld, 2)], ['TURNOVER', fund ? frac(fund.turnover, 0) : '—'],
    ['NAV', fund && fund.nav ? fx(fund.nav, dp) : '—'], ['PREMIUM / DISCOUNT', fund && fund.premium != null ? fracSg(fund.premium, 2) : '—', fund && Math.abs(fund.premium || 0) > 0.005 ? 'amb' : '', 'Market price vs net asset value'],
    ['BETA (3Y)', fund && fund.beta3y != null ? fund.beta3y.toFixed(2) : '—'],
  ];
  const TRS = ['1M', '3M', 'YTD', '1Y', '3Y', '5Y', '10Y', '15Y', '20Y', 'SI'];
  return (
    <div>
      {p === undefined && <Loading what="FUND PROFILE" />}
      {p === null && <Note><span className="neg">Fund profile unavailable{S.profErr[sym] ? `: ${S.profErr[sym]}` : ''}.</span> Returns below are computed from prices.</Note>}
      <div className="desg wide">
        <KV title="FUND" rows={facts} />
        <div>
          <div className="kvh">TOTAL RETURNS <span className="mut">(3Y+ annualized)</span></div>
          <div className="tsc"><table className="t"><thead><tr><th className="l" /><th>{sym}</th>{fund && <th title="Yahoo / Morningstar category average">CATEGORY</th>}<th>{BENCH}</th></tr></thead><tbody>
            {TRS.map((k) => { const v = tr[k] ? annOr(tr[k]) : null, bv = btr[k] ? annOr(btr[k]) : null, cv = fund && fund.trailingCat[k];
              if (v == null && k !== 'SI') return null;
              return <tr key={k}><td className="l" title={k === 'SI' && pts ? `From ${dateLabel(pts[0].t)}, the first price Yahoo has` : ''}>{k === 'SI' ? `Since ${yr(pts && pts[0].t)}` : k}</td><td className={'b ' + cls(v)}>{pct1(v)}</td>{fund && <td className="dim">{cv == null ? '—' : pct1(cv)}</td>}<td className={cls(bv)}>{k === 'SI' ? '' : pct1(bv)}</td></tr>; })}
          </tbody></table></div>
          {fund && fund.risk.length > 0 && <>
            <div className="kvh">RISK <span className="mut">fund · category in grey</span></div>
            <div className="tsc"><table className="t"><thead><tr><th className="l" />{[...fund.risk].sort((a, b) => parseInt(a.period) - parseInt(b.period)).map((r) => <th key={r.period}>{String(r.period).toUpperCase()}</th>)}</tr></thead><tbody>
              {[['Std dev %', 'stdDev', (v) => (v == null ? '—' : v.toFixed(1))], ['Sharpe', 'sharpeRatio', (v) => (v == null ? '—' : v.toFixed(2))], ['Beta', 'beta', (v) => (v == null ? '—' : v.toFixed(2))],
                ['Alpha', 'alpha', (v) => (v == null ? '—' : v.toFixed(2))], ['R²', 'rSquared', (v) => (v == null ? '—' : v.toFixed(0))]].map(([l, k, fm]) => (
                <tr key={k}><td className="l">{l}</td>{[...fund.risk].sort((a, b) => parseInt(a.period) - parseInt(b.period)).map((r) => <td key={r.period} title={r.cat && r.cat[k] != null ? `Category: ${fm(r.cat[k])}` : ''}>{fm(r[k])}<span className="mut sm">{r.cat && r.cat[k] != null ? ` ${fm(r.cat[k])}` : ''}</span></td>)}</tr>))}
            </tbody></table></div></>}
        </div>
        <div>
          <div className="kvh">ALLOCATION</div>
          {fund ? <div className="tsc"><table className="t"><tbody>{Object.entries(fund.assets).filter(([, v]) => v > 0.001).sort((a, b) => b[1] - a[1]).map(([k, v]) => <tr key={k}><td className="l">{k[0].toUpperCase() + k.slice(1)}</td><td>{frac(v, 1)}</td><td className="l"><Bar v={v} max={1} w={60} one /></td></tr>)}</tbody></table></div> : <div className="mut">—</div>}
          {fund && fund.sectors.length > 0 && <><div className="kvh">SECTORS</div><div className="tsc"><table className="t"><tbody>{fund.sectors.slice(0, 11).map((x) => <tr key={x.k}><td className="l ell" style={{ maxWidth: 150 }}>{gicsName(x.k)}</td><td>{frac(x.w, 1)}</td><td className="l"><Bar v={x.w} max={fund.sectors[0].w} w={60} one /></td></tr>)}</tbody></table></div></>}
          {fund && fund.bond && (fund.bond.duration || (fund.bond.ratings || []).length > 0) && <><div className="kvh">BONDS</div>
            {fund.bond.duration != null && <div className="kvr"><span>DURATION</span><span>{fund.bond.duration.toFixed(1)} yrs</span></div>}
            {fund.bond.maturity != null && <div className="kvr"><span>AVG MATURITY</span><span>{fund.bond.maturity.toFixed(1)} yrs</span></div>}
            {(fund.bond.ratings || []).map((x) => <div className="kvr" key={x.k}><span>{x.k}</span><span>{frac(x.w, 1)}</span></div>)}</>}
          {fund && fund.equity && fund.equity.pe && <><div className="kvh">EQUITY CHARACTERISTICS</div>
            <div className="kvr"><span>P/E</span><span>{fund.equity.pe.toFixed(1)}x</span></div>{fund.equity.pb && <div className="kvr"><span>P/B</span><span>{fund.equity.pb.toFixed(1)}x</span></div>}</>}
        </div>
        <div>
          <div className="kvh">TOP HOLDINGS {fund && fund.holdings.length ? `· ${frac(fund.holdings.reduce((a, h) => a + h.w, 0), 1)} of assets` : ''}</div>
          {fund && fund.holdings.length ? <div className="tsc"><table className="t"><tbody>{fund.holdings.map((h, k) => (
            <tr key={k} className={h.sym ? 'click' : ''} onClick={() => h.sym && onPick(h.sym)}><td className="l amb">{h.sym || ''}</td><td className="l dim ell" style={{ maxWidth: 160 }}>{h.name}</td><td>{frac(h.w, 2)}</td></tr>))}</tbody></table></div> : <div className="mut">{fund ? 'Not published' : '—'}</div>}
          <div className="kvh">GROWTH OF $10K SINCE INCEPTION</div>
          {pts && <Canvas draw={drawG} minH={110} />}
        </div>
      </div>
      {shown.length > 0 && <><div className="kvh" style={{ margin: '4px 6px' }}>CALENDAR-YEAR TOTAL RETURNS vs {fund && Object.keys(catAnn).length ? 'CATEGORY AND ' : ''}{BENCH} {shown.some((y) => y.ytd) ? '(* = year to date)' : ''}</div><Canvas draw={drawAnn} minH={170} /></>}
      <Note>Profile, holdings, category averages and risk statistics: Yahoo Finance (Morningstar data). Returns are computed from dividend-adjusted weekly closes since inception. COMPARE ▸ puts this fund next to the largest funds in its category.</Note>
    </div>
  );
}
