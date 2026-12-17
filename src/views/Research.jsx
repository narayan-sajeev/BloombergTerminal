// ECO (macro), CF (SEC filings), INS (insider trades), DVD (dividends).
import React, { useState, useMemo, useCallback } from 'react';
import { api, cachedApi, isLive, S, getBars, quote, dps, getMeta } from '../lib/data.js';
import { cagr } from '../lib/analytics.js';
import { fx, fsg, fpct, fbig, cls, dateLabel, frac } from '../lib/format.js';
import { drawLines, C } from '../lib/charts.js';
import { ECO } from '../lib/universe.js';
import { Canvas, Head, Note, Empty, Loading, Seg, Spark, useAsync, usePan } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';

const NEEDS_SERVER = (what) => <Empty msg={`${what} needs the local data server. Run python3 terminal_server.py and open http://127.0.0.1:8765.`} />;

// ---------------------------------------------------------------- ECO
/** Apply the display transform: level, year-over-year %, or month-over-month difference. */
function transform(def, dates, values) {
  const sc = def.scale || 1;
  if (def.tf === 'level') return { dates, v: values.map((x) => x * sc) };
  if (def.tf === 'diff') return { dates: dates.slice(1), v: values.slice(1).map((x, i) => x - values[i]) };
  // yoy: match each observation with the one a year earlier (monthly or weekly series)
  const idx = new Map(dates.map((d, i) => [d, i])), outD = [], outV = [];
  dates.forEach((d, i) => {
    const prior = `${+d.slice(0, 4) - 1}${d.slice(4)}`;
    if (idx.has(prior)) { outD.push(d); outV.push((values[i] / values[idx.get(prior)] - 1) * 100); }
  });
  return { dates: outD, v: outV };
}

export function ECOView({ tick }) {
  const live = isLive(), [sel0, setSel] = useState(null), [attempt, setAttempt] = useState(0);
  const st = useAsync(() => (live ? cachedApi('/api/fred?ids=' + ECO.map((e) => e.id).join(','), 3600e3, 120000) : null), [live, attempt]);
  const series = useMemo(() => {
    if (!st.data) return null;
    return Object.fromEntries(ECO.map((def) => { const s = st.data.series[def.id]; return [def.id, s ? transform(def, s.dates, s.values) : null]; }));
  }, [st.data]);
  const sel = sel0 && series && series[sel0] ? sel0 : (series && (ECO.find((e) => series[e.id]) || ECO[0]).id) || ECO[0].id;
  const def = ECO.find((e) => e.id === sel), cur = series && series[sel];
  const nAll = cur ? cur.dates.length : 0, nWin = Math.min(nAll, def.id.startsWith('D') || def.id.startsWith('T') ? 2600 : 130);
  const { pan, onPan } = usePan(nWin, nAll, sel);
  const draw = useCallback((ctx, W, H, hv) => {
    if (!cur) return;
    const end = nAll - pan, from = Math.max(0, end - nWin);
    drawLines(ctx, W, H, hv, { x: cur.dates.slice(from, end), measure: def.unit === '%' || def.tf !== 'level' ? 'diff' : 'pct', diffFmt: (v) => fx(v, 2) + (def.unit === '%' ? ' pts' : def.unit || ''), zero: def.tf !== 'level' || def.id === 'T10Y2Y', yFmt: (v) => fx(v, Math.abs(v) >= 100 ? 0 : 2) + (def.unit === '%' ? '%' : def.unit ? def.unit : ''),
      title: `${def.name.toUpperCase()} · FRED ${def.id}`, series: [{ name: def.id, color: C.amber, v: cur.v.slice(from, end), width: 1.5 }] });
  }, [cur, def, pan, nAll, nWin]);
  if (!live) return NEEDS_SERVER('ECO');
  if (st.loading && !st.data) return <Loading what="ECONOMIC DATA FROM FRED" />;
  if (st.err) return <div className="empty"><span className="neg">FRED unavailable: {st.err}</span><br /><br /><button className="btn" onClick={() => setAttempt((a) => a + 1)}>RETRY</button> <span className="mut">The server window shows the detailed error.</span></div>;
  const fmtV = (d, v) => (v == null ? '—' : fx(v, Math.abs(v) >= 100 ? 0 : 2) + (d.unit === '%' ? '%' : d.unit ? d.unit : ''));
  EXP.view = () => ({ name: 'ECO_' + sel, header: ['date', sel], rows: cur ? cur.dates.map((d, i) => [d, cur.v[i]]) : [] });
  let group = null;
  return (
    <div className="fill">
      <Head title="U.S. ECONOMY"><span className="mut">latest release of each series · click a row to chart it</span></Head>
      <div className="row2 eco-row" style={{ flex: 1, minHeight: 0 }}>
        <div className="scroll">
          <div className="tsc"><table className="t">
            <thead><tr><th className="l">INDICATOR</th><th>LATEST</th><th>PRIOR</th><th>CHANGE</th><th>AS OF</th><th className="l">TREND</th></tr></thead>
            <tbody>{ECO.map((d) => {
              const s = series[d.id], n = s ? s.v.length : 0, last = n ? s.v[n - 1] : null, prev = n > 1 ? s.v[n - 2] : null;
              const head = d.g !== group ? (group = d.g) : null;
              return (
                <React.Fragment key={d.id}>
                  {head && <tr className="grp"><td colSpan={6}><span>{head}</span></td></tr>}
                  <tr className={'click' + (d.id === sel ? ' sel' : '')} onClick={() => setSel(d.id)}>
                    <td className="l w">{d.name}</td><td className="b">{fmtV(d, last)}</td><td className="dim">{fmtV(d, prev)}</td>
                    <td className={cls(last - prev)}>{last == null || prev == null ? '—' : fsg(last - prev, 2)}</td><td className="dim">{n ? dateLabel(s.dates[n - 1]) : '—'}</td>
                    <td className="l" style={{ width: 90 }}>{s && <Spark vals={s.v.slice(-24)} h={16} color="#FB8B1E" />}</td>
                  </tr>
                </React.Fragment>
              );
            })}</tbody>
          </table></div>
          {Object.keys(st.data.errors || {}).length > 0 && <Note>Unavailable: {Object.keys(st.data.errors).join(', ')} <button className="btn" onClick={() => setAttempt((a) => a + 1)}>RETRY</button></Note>}
        </div>
        <Canvas draw={draw} onPan={onPan} />
      </div>
      <Note>Source: FRED, Federal Reserve Bank of St. Louis. Year-over-year changes compare each release with the same month a year earlier. Daily series show 10 years; others show about 10 years of releases.</Note>
    </div>
  );
}

// ---------------------------------------------------------------- CF
const FORM_GROUPS = [['ALL', 'ALL'], ['ANNUAL', '10-K'], ['QUARTER', '10-Q'], ['8-K', '8-K'], ['PROXY', 'PROXY'], ['4', 'FORM 4']];
const inGroup = (g, f) => g === 'ALL' || (g === 'ANNUAL' && /^(10-K|20-F|40-F)/.test(f)) || (g === 'QUARTER' && f.startsWith('10-Q')) || (g === '8-K' && f.startsWith('8-K')) || (g === 'PROXY' && /^(DEF|DEFA|PRE) 14/.test(f)) || (g === '4' && f === '4');

export function CFView({ sym }) {
  const live = isLive(), [g, setG] = useState('ALL');
  const st = useAsync(() => (live && getMeta(sym).type === 'EQUITY' ? cachedApi('/api/filings?sym=' + encodeURIComponent(sym), 3600e3, 40000) : null), [sym, live]);
  if (!live) return NEEDS_SERVER('CF');
  if (getMeta(sym).type !== 'EQUITY') return <Empty msg={`CF lists SEC filings for companies. ${sym} is ${getMeta(sym).type === 'INDEX' ? 'an' : 'a'} ${getMeta(sym).type}.`} />;
  if (st.loading) return <Loading what={`${sym} FILINGS FROM SEC EDGAR`} />;
  if (st.err) return <Empty msg={`Filings unavailable: ${st.err}`} />;
  const rows = st.data.filings.filter((f) => inGroup(g, f.form));
  EXP.view = () => ({ name: 'CF_' + sym, header: ['form', 'filed', 'period', 'description', 'url'], rows: rows.map((f) => [f.form, f.date, f.period, f.desc, f.url]) });
  return (
    <div>
      <Head title={sym} right={<Seg opts={FORM_GROUPS} val={g} set={setG} />}><span className="dim">{st.data.name}</span><span className="mut">CIK {st.data.cik} · {rows.length} filings</span></Head>
      <div className="tsc"><table className="t">
        <thead><tr><th className="l">FILED</th><th className="l">FORM</th><th className="l">PERIOD</th><th className="l">DESCRIPTION</th><th className="l">LINKS</th></tr></thead>
        <tbody>{rows.map((f, i) => (
          <tr key={i}><td className="l">{f.date}</td><td className="l amb">{f.form}</td><td className="l dim">{f.period || ''}</td><td className="l ell" style={{ maxWidth: 420 }}>{f.desc}</td>
            <td className="l">{f.url && <a className="lnk" href={f.url} target="_blank" rel="noopener noreferrer">DOCUMENT ↗</a>} <a className="lnk mut" href={f.index} target="_blank" rel="noopener noreferrer">INDEX ↗</a></td></tr>
        ))}</tbody>
      </table></div>
      <Note>Source: SEC EDGAR submissions, most recent 150 filings. Links open on sec.gov.</Note>
    </div>
  );
}

// ---------------------------------------------------------------- INS
export function INSView({ sym }) {
  const live = isLive(), [only, setOnly] = useState('ALL');
  const st = useAsync(() => (live && getMeta(sym).type === 'EQUITY' ? cachedApi('/api/insiders?sym=' + encodeURIComponent(sym), 3600e3, 90000) : null), [sym, live]);
  if (!live) return NEEDS_SERVER('INS');
  if (getMeta(sym).type !== 'EQUITY') return <Empty msg={`INS covers company insiders. ${sym} is not a company.`} />;
  if (st.loading) return <Loading what={`${sym} FORM 4 FILINGS FROM SEC EDGAR (FIRST LOAD TAKES A FEW SECONDS)`} />;
  if (st.err) return <Empty msg={`Insider data unavailable: ${st.err}`} />;
  const all = st.data.rows, rows = only === 'OPEN' ? all.filter((r) => r.code === 'P' || r.code === 'S') : all;
  const cut = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
  const recent = all.filter((r) => r.date >= cut && (r.code === 'P' || r.code === 'S'));
  const val = (r) => (r.shares || 0) * (r.price || 0);
  const bought = recent.filter((r) => r.code === 'P').reduce((a, r) => a + val(r), 0), sold = recent.filter((r) => r.code === 'S').reduce((a, r) => a + val(r), 0);
  EXP.view = () => ({ name: 'INS_' + sym, header: ['date', 'owner', 'role', 'code', 'type', 'shares', 'price', 'acq_disp', 'owned_after', 'filed'], rows: rows.map((r) => [r.date, r.owner, r.role, r.code, r.type, r.shares, r.price, r.ad, r.after, r.filed]) });
  const stat = (l, v, c) => <div className="stat"><span>{l}</span><b className={c || 'w'}>{v}</b></div>;
  return (
    <div>
      <Head title={sym} right={<Seg opts={[['ALL', 'ALL TRANSACTIONS'], ['OPEN', 'OPEN-MARKET ONLY']]} val={only} set={setOnly} />}><span className="mut">insider transactions from the most recent 25 Form 4 filings</span></Head>
      <div className="stats">
        {stat('OPEN-MARKET BUYS (6M)', '$' + fbig(bought), bought ? 'pos' : 'w')}{stat('OPEN-MARKET SALES (6M)', '$' + fbig(sold), sold ? 'neg' : 'w')}
        {stat('NET', (bought - sold >= 0 ? '+$' : '-$') + fbig(Math.abs(bought - sold)), cls(bought - sold))}{stat('TRANSACTIONS', String(all.length))}
      </div>
      {!rows.length ? <Empty msg="No matching transactions in the recent filings." /> : (
        <div className="tsc"><table className="t">
          <thead><tr><th className="l">DATE</th><th className="l">INSIDER</th><th className="l">ROLE</th><th className="l">TRANSACTION</th><th>SHARES</th><th>PRICE</th><th>VALUE</th><th>OWNED AFTER</th><th className="l" /></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}><td className="l">{r.date}</td><td className="l w">{r.owner}</td><td className="l dim ell" style={{ maxWidth: 180 }}>{r.role}</td>
              <td className={'l ' + (r.code === 'P' ? 'pos' : r.code === 'S' ? 'neg' : 'dim')}>{r.code} · {r.type}</td>
              <td className={r.ad === 'A' ? 'pos' : r.ad === 'D' ? 'neg' : ''}>{r.ad === 'D' ? '-' : '+'}{fx(r.shares, 0)}</td><td>{r.price ? fx(r.price) : '—'}</td>
              <td>{r.price ? '$' + fbig(val(r)) : '—'}</td><td className="dim">{fx(r.after, 0)}</td><td className="l"><a className="lnk mut" href={r.url} target="_blank" rel="noopener noreferrer">FILING ↗</a></td></tr>
          ))}</tbody>
        </table></div>
      )}
      <Note>P = open-market purchase, S = open-market sale. Grants (A), option exercises (M) and tax withholding (F) are routine compensation events and say little about insider views. Source: SEC EDGAR Form 4.</Note>
    </div>
  );
}

// ---------------------------------------------------------------- DVD
/** Dividends and splits. `embedded` (the section at the bottom of OVERVIEW) shows nothing at all for a
 *  security that hasn't paid dividends, and leaves the screen's CSV export to the overview. */
export function DVDView({ sym, embedded = false }) {
  const ev = S.events[sym];
  if (!isLive()) return embedded ? null : NEEDS_SERVER('DVD');
  if (!ev || (embedded && !(ev.div && ev.div.length))) return embedded ? null : <Empty msg={`No dividend data for ${sym}.`} />;
  const divs = ev.div || [], splits = ev.split || [], last = quote(sym);
  const byYear = {};
  divs.forEach((d) => { const y = d.t.slice(0, 4); byYear[y] = byYear[y] || { n: 0, amt: 0 }; byYear[y].n++; byYear[y].amt += d.amt; });
  const years = Object.keys(byYear).sort(), thisYear = String(new Date().getFullYear());
  const full = years.filter((y) => y !== thisYear);
  const cutoff = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10), ttm = divs.filter((d) => d.t > cutoff).reduce((a, d) => a + d.amt, 0);
  const freq = full.length ? Math.round(byYear[full[full.length - 1]].n) : null;
  const g5 = full.length >= 6 ? cagr(byYear[full[full.length - 6]].amt, byYear[full[full.length - 1]].amt, 5) : null;
  const streak = (() => { let s = 0; for (let i = full.length - 1; i > 0; i--) { if (byYear[full[i]].amt > byYear[full[i - 1]].amt * 1.001) s++; else break; } return s; })();
  if (!embedded) EXP.view = () => ({ name: 'DVD_' + sym, header: ['ex_date', 'amount'], rows: divs.map((d) => [d.t, d.amt]) });
  const stat = (l, v, c, tip) => <div className="stat" title={tip}><span>{l}</span><b className={c || 'w'}>{v}</b></div>;
  return (
    <div>
      {embedded ? <div className="kvh" style={{ margin: '8px 6px 4px' }}>DIVIDENDS <span className="mut" style={{ fontWeight: 400 }}>· last 10 years</span></div>
        : <Head title={sym}><span className="dim">{getMeta(sym).name}</span><span className="mut">dividends and splits, last 10 years · Yahoo Finance</span></Head>}
      {!divs.length ? <Empty msg={`${sym} paid no dividends in the last 10 years.`} /> : (
        <>
          <div className="stats">
            {stat('TRAILING 12M', '$' + ttm.toFixed(3))}{stat('YIELD', frac(last.last ? ttm / last.last : null, 2), 'amb', 'Trailing 12-month dividends / price')}
            {stat('FREQUENCY', freq ? `${freq}× a year` : '—')}{stat('5-YEAR GROWTH', g5 == null ? '—' : fpct(g5 * 100, 1) + '/yr', cls(g5), 'Compound annual growth of full-year dividends')}
            {stat('CONSECUTIVE RAISES', streak ? `${streak} years` : '—', 'w', 'Calendar years in a row with a higher total')}
          </div>
          <div className="split2">
            <div className="tsc"><table className="t">
              <thead><tr><th className="l">YEAR</th><th>PAYMENTS</th><th>TOTAL / SHARE</th><th>CHANGE</th></tr></thead>
              <tbody>{years.slice().reverse().map((y, i, a) => { const p = byYear[a[i + 1]]; const ch = p && y !== thisYear ? (byYear[y].amt / p.amt - 1) * 100 : null; return <tr key={y}><td className="l">{y}{y === thisYear ? ' YTD' : ''}</td><td>{byYear[y].n}</td><td className="w">${byYear[y].amt.toFixed(4)}</td><td className={cls(ch)}>{fpct(ch, 1)}</td></tr>; })}</tbody>
            </table></div>
            <div className="tsc"><table className="t">
              <thead><tr><th className="l">EX-DATE</th><th>AMOUNT</th><th>CHANGE</th></tr></thead>
              <tbody>{divs.slice(-16).reverse().map((d, i, a) => { const p = a[i + 1]; const ch = p ? (d.amt / p.amt - 1) * 100 : null; return <tr key={d.t}><td className="l">{dateLabel(d.t)}</td><td className="w">${d.amt.toFixed(4)}</td><td className={cls(ch)}>{ch && Math.abs(ch) > 0.05 ? fpct(ch, 1) : ''}</td></tr>; })}</tbody>
            </table></div>
          </div>
        </>
      )}
      {splits.length > 0 && <><div className="kvh" style={{ margin: 6 }}>STOCK SPLITS</div><div className="tsc"><table className="t" style={{ maxWidth: 360 }}><tbody>{splits.map((s) => <tr key={s.t}><td className="l">{dateLabel(s.t)}</td><td className="amb">{s.num}-for-{s.den}</td></tr>)}</tbody></table></div></>}
      <Note>Amounts are per share as Yahoo reports them (split-adjusted). Ex-dividend dates; payment dates are a few weeks later.</Note>
    </div>
  );
}
