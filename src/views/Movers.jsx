// Markets > MOVERS (today's biggest gainers, losers, most active and unusual volume in the S&P 500)
// and Markets > EARNINGS (S&P 500 companies reporting over the next two weeks). Both read the same
// live batch quote as the screener (/api/movers), so they add no requests per company.
import React, { useState, useEffect, useMemo } from 'react';
import { api, cachedApi, isLive } from '../lib/data.js';
import { fx, fpct, fbig, cls, nyParts, nyDate, sessionInfo, dateLabel } from '../lib/format.js';
import { Head, Seg, Note, Empty, Loading } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';

/** S&P 500 quotes from the server, refreshed every `every` ms while in use. */
export function useSP500(every) {
  const live = isLive();
  const [data, setData] = useState(null), [err, setErr] = useState(null);
  useEffect(() => {
    if (!live) return undefined;
    let on = true;
    let first = true;
    const load = () => (document.hidden && !first ? Promise.resolve(null) : first ? cachedApi('/api/movers', 30e3, 120000) : api('/api/movers', 120000)).then((j) => { if (on && j) { setData(j); setErr(null); } }).catch((e) => on && setErr(e.message));
    load(); first = false;
    const id = setInterval(load, every);
    return () => { on = false; clearInterval(id); };
  }, [live, every]);
  return { live, data, err };
}

const asOf = (t) => { const p = nyParts(new Date(t * 1000)); return String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0'); };
const fvol = (v) => (v == null ? '—' : fbig(v, 1));
const frv = (v) => (v == null ? '—' : v.toFixed(1) + 'x');

// ---------------------------------------------------------------- MOVERS
/**
 * Relative volume: today's volume against the 3-month daily average, scaled to how much of the
 * session has passed (a stock that has traded half its normal volume by noon is on pace for 1.0x).
 * Linear pacing understates the busy open and close a little, so early readings run high.
 */
function rvolOf(r, frac) {
  return r.vol > 0 && r.avgVol > 0 ? r.vol / (r.avgVol * frac) : null;
}

const LISTS = [
  ['GAINERS', 'Largest % gains today', (a, b) => b.chg - a.chg, (r) => r.chg != null],
  ['LOSERS', 'Largest % declines today', (a, b) => a.chg - b.chg, (r) => r.chg != null],
  ['MOST ACTIVE', 'Most traded by dollar value (price × shares) today', (a, b) => b.dv - a.dv, (r) => r.dv > 0],
  ['UNUSUAL VOLUME', 'Highest volume relative to normal for this time of day: often the first sign of news', (a, b) => b.rv - a.rv, (r) => r.rv != null],
];

function MoverTable({ title, tip, rows, onPick, mine, metric }) {
  return (
    <div className="mov">
      <div className="kvh" title={tip}>{title}</div>
      <div className="tsc"><table className="t">
        <thead><tr><th className="l">TICKER</th><th className="l">NAME</th><th>LAST</th><th>%CHG</th>
          <th title={metric === 'dv' ? 'Dollar volume traded today' : 'Volume vs normal for this time of day'}>{metric === 'dv' ? '$ VOL' : 'REL VOL'}</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.sym} className="click" onClick={() => onPick(r.sym)} title={`${r.name || r.sym}${r.sector ? ' · ' + r.sector : ''}`}>
            <td className="l"><span className={mine.has(r.sym) ? 'yl b' : 'w'}>{r.sym}</span></td>
            <td className="l ell nm" style={{ maxWidth: 150 }}>{r.name}</td>
            <td>{fx(r.px, 2)}</td>
            <td className={cls(r.chg)}>{fpct(r.chg)}</td>
            <td className={metric === 'rv' && r.rv >= 2 ? 'amb' : 'mut'}>{metric === 'dv' ? '$' + fvol(r.dv) : frv(r.rv)}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}

export function MOVView({ onPick, mine = new Set() }) {
  const { live, data, err } = useSP500(30000);
  const [n, setN] = useState(10);
  // share of today's session that has passed (a half day is 210 minutes, not 390)
  const ses = sessionInfo(), frac = Math.max(ses.elapsed, 15) / (ses.len || 390);
  const rows = useMemo(() => (data ? data.rows.filter((r) => r.px > 0).map((r) => ({ ...r, dv: r.vol > 0 ? r.vol * r.px : 0, rv: rvolOf(r, frac) })) : []), [data, frac]);
  const lists = useMemo(() => LISTS.map(([k, tip, sort, ok]) => [k, tip, rows.filter(ok).sort(sort).slice(0, n)]), [rows, n]);
  const up = rows.filter((r) => r.chg > 0).length, dn = rows.filter((r) => r.chg < 0).length;

  EXP.view = data && (() => ({ name: 'MOVERS_SP500', header: ['list', 'symbol', 'name', 'last', 'pct_change', 'dollar_volume', 'rel_volume'],
    rows: lists.flatMap(([k, , rs]) => rs.map((r) => [k, r.sym, r.name, r.px, r.chg, r.dv, r.rv])) }));

  if (!live) return <Empty msg="Movers need the local data server. Run python3 terminal_server.py and open http://127.0.0.1:8765." />;
  if (!data) return err ? <Empty msg={'Movers unavailable: ' + err} /> : <Loading what="S&P 500 MOVERS" />;
  return (
    <div className="fill">
      <Head title="S&P 500 MOVERS" right={<Seg opts={[[10, 'TOP 10'], [25, 'TOP 25']]} val={n} set={setN} title="How many names per list" />}>
        <span className="mut">AS OF {asOf(data.asOf)} NY</span>
        <span className="mut" title="Advancers vs decliners among S&P 500 companies">BREADTH <span className="pos">{up} UP</span> · <span className="neg">{dn} DOWN</span></span>
        {err && <span className="neg" title={err}>UPDATE FAILED · RETRYING</span>}
      </Head>
      <div className="scroll"><div className="movg">
        {lists.map(([k, tip, rs]) => <MoverTable key={k} title={k} tip={tip} rows={rs} onPick={onPick} mine={mine} metric={k === 'MOST ACTIVE' ? 'dv' : 'rv'} />)}
      </div>
      <Note>S&P 500 companies only, so leveraged and inverse ETFs (which move 2–3× the market by design) don’t crowd the lists. Lists refresh every 30 seconds; some of Yahoo’s quotes may be delayed. Relative volume compares today’s volume with the 3-month average, scaled to the share of the session elapsed.{mine.size ? ' Names in MY LIST are in yellow.' : ''}</Note></div>
    </div>
  );
}

// ---------------------------------------------------------------- EARNINGS
/** Report timing from the announcement time in New York: before the open, after the close, or unknown (midnight). */
function timing(ts) {
  const p = nyParts(new Date(ts * 1000)), t = p.h * 60 + p.mi;
  if (t === 0) return null;
  return t < 570 ? 'BMO' : t >= 960 ? 'AMC' : 'DMH';
}
const TIMING_LABEL = { BMO: 'BEFORE OPEN', AMC: 'AFTER CLOSE', DMH: 'DURING HOURS' };
const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export function EARNView({ onPick, mine = new Set() }) {
  const { live, data, err } = useSP500(15 * 60000);
  const [only0, setOnly] = useState('ALL');
  const only = mine.size ? only0 : 'ALL';
  const today = nyDate();
  const days = useMemo(() => {
    if (!data) return [];
    const end = new Date(Date.parse(today + 'T12:00:00Z') + 14 * 864e5).toISOString().slice(0, 10);
    const start = new Date(Date.parse(today + 'T12:00:00Z') - 3 * 864e5).toISOString().slice(0, 10);
    const by = {};
    for (const r of data.rows) {
      const ts = r.earnTs || r.earnTs0;
      if (!ts) continue;
      const d = nyDate(new Date(ts * 1000));
      if (d < start || d > end || (only === 'MINE' && !mine.has(r.sym))) continue;
      (by[d] = by[d] || []).push({ ...r, date: d, ts, when: timing(ts), done: ts * 1000 <= Date.now() });
    }
    const order = { BMO: 0, DMH: 1, AMC: 2 };
    return Object.keys(by).sort().map((d) => [d, by[d].sort((a, b) => (order[a.when] ?? 3) - (order[b.when] ?? 3) || (b.mcap || 0) - (a.mcap || 0))]);
  }, [data, only, today, mine]);
  const count = days.reduce((s, [, rs]) => s + rs.length, 0);

  EXP.view = data && (() => ({ name: 'EARNINGS_CALENDAR_SP500', header: ['date', 'timing', 'symbol', 'name', 'sector', 'market_cap', 'pct_change_today', 'reported'],
    rows: days.flatMap(([, rs]) => rs.map((r) => [r.date, r.when, r.sym, r.name, r.sector, r.mcap, r.chg, r.done])) }));

  if (!live) return <Empty msg="The earnings calendar needs the local data server. Run python3 terminal_server.py and open http://127.0.0.1:8765." />;
  if (!data) return err ? <Empty msg={'Earnings calendar unavailable: ' + err} /> : <Loading what="EARNINGS CALENDAR" />;
  return (
    <div className="fill">
      <Head title="S&P 500 EARNINGS" right={mine.size ? <Seg opts={[['ALL', 'ALL'], ['MINE', 'MY LIST']]} val={only} set={setOnly} title="All S&P 500 companies, or only those in MY LIST" /> : null}>
        <span className="amb">{count}</span><span className="mut">reports · last 3 days and next 2 weeks</span>
      </Head>
      <div className="scroll">
        {!days.length && <Empty msg={only === 'MINE' ? 'None of your names report in this window.' : 'No S&P 500 reports in this window.'} />}
        {!!days.length && (
          <div className="tsc"><table className="t">
            <thead><tr><th className="l">TICKER</th><th className="l">NAME</th><th className="l">SECTOR</th><th className="l">TIMING</th><th>MKT CAP</th><th title="Change today: for a report before today's open or after yesterday's close, this is the market's reaction">DAY</th><th className="l">STATUS</th></tr></thead>
            <tbody>{days.map(([d, rs]) => (
              <React.Fragment key={d}>
                <tr className="grp"><td colSpan={7}><span>{WD[new Date(d + 'T12:00:00Z').getUTCDay()]} {dateLabel(d)}{d === today ? ' · TODAY' : ''} <span className="nm" style={{ fontWeight: 400 }}>· {rs.length}</span></span></td></tr>
                {rs.map((r) => (
                  <tr key={r.sym} className="click" onClick={() => onPick(r.sym)}>
                    <td className="l"><span className={mine.has(r.sym) ? 'yl b' : 'w'}>{r.sym}</span></td>
                    <td className="l ell" style={{ maxWidth: 190 }} title={r.name}>{r.name}</td>
                    <td className="l ell mut" style={{ maxWidth: 140 }}>{r.sector}</td>
                    <td className="l mut" title={r.when ? TIMING_LABEL[r.when] : 'Time not announced'}>{r.when || '—'}</td>
                    <td>{r.mcap ? '$' + fbig(r.mcap, 1) : '—'}</td>
                    <td className={cls(r.chg)}>{fpct(r.chg)}</td>
                    <td className={'l ' + (r.done ? 'mut' : 'amb')}>{r.done ? 'REPORTED' : 'UPCOMING'}</td>
                  </tr>
                ))}
              </React.Fragment>
            ))}</tbody>
          </table></div>
        )}
        <Note>Dates and times are Yahoo Finance’s; some are estimates until the company confirms them. BMO = before the open, AMC = after the close. Each company’s past results, with EPS vs estimate, are on its chart (E markers) and its ANALYSTS tab.{mine.size ? ' Names in MY LIST are in yellow.' : ''}</Note>
      </div>
    </div>
  );
}
