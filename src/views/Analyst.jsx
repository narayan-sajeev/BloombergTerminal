// Street views for equities: ANR (analyst ratings and price targets), EE (earnings estimates and
// surprises), HDS (institutional and insider ownership, short interest) and EVTS (earnings calendar).
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { S, isLive, getMeta, getBars, quote, dps } from '../lib/data.js';
import { ensureProfile, ensureProfiles, getProfile, RATING_LABEL } from '../lib/funds.js';
import { fx, fpct, frac, fracSg, fbig, cls, dateLabel } from '../lib/format.js';
import { drawLines, drawBars, C } from '../lib/charts.js';
import { Canvas, Head, Note, Empty, Loading, KV, Bar, useAsync } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';

function useProfile(sym) {
  const [, force] = useState(0);
  useEffect(() => { let on = true; ensureProfile(sym).then(() => on && force((x) => x + 1)); return () => { on = false; }; }, [sym]);
  return getProfile(sym);
}

/** Guards shared by the equity-only views. Returns an element to render instead, or null. */
function guard(sym, p, what, part) {
  const t = getMeta(sym).type;
  if (t !== 'EQUITY') return <Empty msg={`${what} covers individual stocks; ${sym} is ${t === 'ETF' ? 'an ETF. Try DES ' + sym + ' for its holdings and performance, or COMP to compare funds.' : 'a ' + t.toLowerCase() + '.'}`} />;
  if (p === undefined) return <Loading what={what} />;
  if (p === null) return <Empty msg={`${what} unavailable for ${sym}${S.profErr[sym] ? ': ' + S.profErr[sym] : ''}.`} />;
  if (!p[part]) return <Empty msg={`Yahoo Finance has no ${what.toLowerCase()} for ${sym}.`} />;
  return null;
}
const SIMNOTE = (p) => (p && p.sim ? <span className="amb"> Simulated data (the data server isn't running); firm names are placeholders.</span> : null);

// ---------------------------------------------------------------- ANR
const ACT = { up: ['UPGRADE', 'pos'], down: ['DOWNGRADE', 'neg'], init: ['INITIATED', 'amb'], main: ['MAINTAINED', 'dim'], reit: ['REITERATED', 'dim'] };

export function ANRView({ sym, tick }) {
  const p = useProfile(sym), g = guard(sym, p, 'ANALYST RATINGS', 'analyst');
  const a = p && p.analyst, b = getBars(sym), px = quote(sym).last, dp = dps(sym);
  const draw = useCallback((ctx, W, H, hv) => {
    if (!a) return;
    const bars = b.slice(-252), n = bars.length, ext = 60, x = [...bars.map((z) => z.t)];
    const last = Date.parse(bars[n - 1].t);
    for (let i = 1; i <= ext; i++) x.push(new Date(last + i * 6.1 * 864e5).toISOString().slice(0, 10)); // ~12 months ahead, drawn compressed
    const pad = (v) => [...bars.map(() => null), ...Array(ext).fill(v)];
    const line = (v, i) => { const arr = pad(v); arr[n - 1] = bars[n - 1].c; return arr; };
    const series = [{ name: 'PRICE', color: C.white, v: [...bars.map((z) => z.c), ...Array(ext).fill(null)], width: 1.3 }];
    if (a.tgtHigh) series.push({ name: 'HIGH ' + fx(a.tgtHigh, dp), color: C.up, v: line(a.tgtHigh), dash: [4, 3] });
    if (a.tgtMean) series.push({ name: 'MEAN ' + fx(a.tgtMean, dp), color: C.amber, v: line(a.tgtMean), width: 1.6 });
    if (a.tgtLow) series.push({ name: 'LOW ' + fx(a.tgtLow, dp), color: C.dn, v: line(a.tgtLow), dash: [4, 3] });
    drawLines(ctx, W, H, hv, { x, yFmt: (v) => fx(v, dp), series, vline: n - 1 });
  }, [a, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (g) return g;
  const cur = a.trend.find((t) => t.period === '0m') || a.trend[0], tot = cur ? cur.sb + cur.b + cur.h + cur.s + cur.ss : 0;
  const score = (t) => { const n = t.sb + t.b + t.h + t.s + t.ss; return n ? (t.sb + 2 * t.b + 3 * t.h + 4 * t.s + 5 * t.ss) / n : null; };
  const up = (t) => (t && px ? t / px - 1 : null);
  const seg = [['sb', 'STRONG BUY', '#00CC44'], ['b', 'BUY', '#66E066'], ['h', 'HOLD', '#888'], ['s', 'SELL', '#FF7744'], ['ss', 'STRONG SELL', '#FF2B2B']];
  const pct = a.mean ? ((a.mean - 1) / 4) * 100 : null;
  EXP.view = () => ({ name: 'ANR_' + sym, header: ['date', 'firm', 'action', 'from', 'to', 'pt_prior', 'pt'], rows: a.actions.map((x) => [x.date, x.firm, x.action, x.from, x.to, x.ptPrior, x.pt]) });
  const PERIOD = { '0m': 'THIS MONTH', '-1m': '1 MONTH AGO', '-2m': '2 MONTHS AGO', '-3m': '3 MONTHS AGO' };
  return (
    <div>
      <Head title={`ANALYST RECOMMENDATIONS · ${sym}`}><span className="mut">{getMeta(sym).name}</span></Head>
      <div className="anrg">
        <div>
          <div className="kvh">CONSENSUS</div>
          <div className="anr-big"><b className={a.mean <= 2.5 ? 'pos' : a.mean <= 3.5 ? 'amb' : 'neg'}>{RATING_LABEL(a.mean)}</b><span className="mut"> {a.mean ? a.mean.toFixed(2) : '—'} on a 1 (strong buy) – 5 (strong sell) scale · {a.n || tot} analysts</span></div>
          {pct != null && <div className="gauge"><i style={{ left: `calc(${pct.toFixed(1)}% - 2px)` }} /><span>BUY</span><span>HOLD</span><span>SELL</span></div>}
          {cur && <div className="stack">{seg.map(([k, l, c]) => cur[k] ? <i key={k} title={`${l}: ${cur[k]}`} style={{ width: (cur[k] / tot) * 100 + '%', background: c }}>{cur[k]}</i> : null)}</div>}
        </div>
        <KV title="12-MONTH PRICE TARGETS" rows={[
          ['LAST PRICE', fx(px, dp)], ['MEAN TARGET', fx(a.tgtMean, dp), 'amb'], ['UPSIDE TO MEAN', fracSg(up(a.tgtMean), 1), cls(up(a.tgtMean))],
          ['MEDIAN TARGET', fx(a.tgtMedian, dp)], ['HIGH TARGET', `${fx(a.tgtHigh, dp)} (${fracSg(up(a.tgtHigh), 0)})`, 'pos'],
          ['LOW TARGET', `${fx(a.tgtLow, dp)} (${fracSg(up(a.tgtLow), 0)})`, 'neg'], ['TARGET SPREAD', a.tgtHigh && a.tgtLow && a.tgtMean ? frac((a.tgtHigh - a.tgtLow) / a.tgtMean, 0) : '—', '', 'High minus low, relative to the mean: a wide spread means analysts disagree'],
        ]} />
        <div className="anr-chart"><div className="kvh">1-YEAR PRICE AND THE TARGET RANGE</div><Canvas draw={draw} minH={190} /></div>
        <div className="anr-trend">
          <div className="kvh">RATINGS OVER THE LAST 4 MONTHS</div>
          <div className="tsc"><table className="t"><thead><tr><th className="l" />{seg.map(([k, l, c]) => <th key={k} style={{ color: c }}>{l.replace('STRONG ', 'STR ')}</th>)}<th>SCORE</th></tr></thead><tbody>
            {a.trend.map((t) => <tr key={t.period}><td className="l">{PERIOD[t.period] || t.period}</td>{seg.map(([k]) => <td key={k}>{t[k]}</td>)}<td className="b">{score(t) ? score(t).toFixed(2) : '—'}</td></tr>)}
          </tbody></table></div>
        </div>
      </div>
      <div className="kvh" style={{ margin: '4px 6px' }}>RATING CHANGES · newest first</div>
      <div className="tsc"><table className="t">
        <thead><tr><th className="l">DATE</th><th className="l">FIRM</th><th className="l">ACTION</th><th className="l">RATING</th><th>PRIOR TARGET</th><th>TARGET</th><th>CHANGE</th><th>vs PRICE</th></tr></thead>
        <tbody>{a.actions.slice(0, 40).map((x, i) => { const [al, ac] = ACT[x.action] || [String(x.action || '').toUpperCase(), '']; const ch = x.pt && x.ptPrior ? x.pt / x.ptPrior - 1 : null;
          return <tr key={i}><td className="l">{dateLabel(x.date)}</td><td className="l w">{x.firm}</td><td className={'l ' + ac}>{al}</td><td className="l">{x.from && x.from !== x.to ? <><span className="dim">{x.from}</span> → </> : ''}<b>{x.to}</b></td>
            <td className="dim">{x.ptPrior ? fx(x.ptPrior, dp) : '—'}</td><td className="w">{x.pt ? fx(x.pt, dp) : '—'}</td><td className={cls(ch)}>{fracSg(ch, 1)}</td><td className={cls(up(x.pt))}>{x.pt ? fracSg(up(x.pt), 0) : '—'}</td></tr>; })}</tbody>
      </table></div>
      <Note>Consensus, targets and rating changes: Yahoo Finance.{SIMNOTE(p)} Targets are typically 12-month views; the chart extends them to the right of today for comparison.</Note>
    </div>
  );
}

// ---------------------------------------------------------------- EE
const PER = { '0q': 'CURRENT QTR', '+1q': 'NEXT QTR', '0y': 'CURRENT FY', '+1y': 'NEXT FY' };

export function EEView({ sym, tick }) {
  const p = useProfile(sym), g = guard(sym, p, 'EARNINGS ESTIMATES', 'estimates');
  const e = p && p.estimates, px = quote(sym).last;
  const draw = useCallback((ctx, W, H, hv) => {
    if (!e || !e.history.length) return;
    drawBars(ctx, W, H, hv, { labels: e.history.map((h) => dateLabel(h.date).slice(3)), yFmt: (v) => '$' + v.toFixed(2),
      series: [{ name: 'ESTIMATE', color: '#888', v: e.history.map((h) => h.est) }, { name: 'ACTUAL', color: C.amber, v: e.history.map((h) => h.actual) }],
      hoverExtra: (i) => [[`Surprise ${fracSg(e.history[i].surprise, 1)}`, e.history[i].surprise >= 0 ? C.up : C.dn]] });
  }, [e]);
  if (g) return g;
  const P = e.periods.filter((x) => PER[x.period]), yrs = P.filter((x) => x.period.endsWith('y'));
  const money = (v) => (v == null ? '—' : '$' + v.toFixed(2)), big = (v) => (v == null ? '—' : '$' + fbig(v, 2));
  const nx = e.next.earnings && e.next.earnings[0], days = nx ? Math.round((Date.parse(nx) - Date.now()) / 864e5) : null;
  EXP.view = () => ({ name: 'EE_' + sym, header: ['period', 'end', 'eps_avg', 'eps_low', 'eps_high', 'analysts', 'year_ago_eps', 'rev_avg'], rows: P.map((x) => [x.period, x.end, x.eps.avg, x.eps.low, x.eps.high, x.eps.n, x.eps.yearAgo, x.rev.avg]) });
  const row = (label, f, c) => <tr><td className="l">{label}</td>{P.map((x) => <td key={x.period} className={c ? c(x) : ''}>{f(x)}</td>)}</tr>;
  return (
    <div>
      <Head title={`EARNINGS ESTIMATES · ${sym}`}><span className="mut">{getMeta(sym).name}</span></Head>
      <div className="stats">
        <div className="stat"><span>NEXT EARNINGS</span><b className="amb">{nx ? `${dateLabel(nx)}${days != null && days >= 0 ? ` (in ${days}d)` : ''}` : '—'}</b></div>
        {e.next.epsAvg != null && <div className="stat"><span>EPS ESTIMATE</span><b className="w">{money(e.next.epsAvg)}</b></div>}
        {yrs.map((x) => <div key={x.period} className="stat" title="Price / consensus EPS for the fiscal year"><span>P/E ON {PER[x.period]}</span><b className="w">{x.eps.avg > 0 ? (px / x.eps.avg).toFixed(1) + 'x' : 'n/m'}</b></div>)}
        {e.next.exDiv && <div className="stat"><span>EX-DIVIDEND</span><b className="w">{dateLabel(e.next.exDiv)}</b></div>}
      </div>
      <div className="tsc"><table className="t">
        <thead><tr><th className="l">CONSENSUS</th>{P.map((x) => <th key={x.period}>{PER[x.period]}{x.end ? <span className="mut"> {x.end.slice(0, 7)}</span> : ''}</th>)}</tr></thead>
        <tbody>
          <tr className="grp"><td colSpan={P.length + 1}><span>EPS</span></td></tr>
          {row('Average estimate', (x) => <b className="w">{money(x.eps.avg)}</b>)}{row('Low', (x) => money(x.eps.low))}{row('High', (x) => money(x.eps.high))}
          {row('Analysts', (x) => x.eps.n ?? '—')}{row('Year-ago EPS', (x) => money(x.eps.yearAgo))}
          {row('Growth', (x) => fracSg(x.eps.growth ?? x.growth, 1), (x) => cls(x.eps.growth ?? x.growth))}
          <tr className="grp"><td colSpan={P.length + 1}><span>REVENUE</span></td></tr>
          {row('Average estimate', (x) => <b className="w">{big(x.rev.avg)}</b>)}{row('Low', (x) => big(x.rev.low))}{row('High', (x) => big(x.rev.high))}
          {row('Analysts', (x) => x.rev.n ?? '—')}{row('Year-ago revenue', (x) => big(x.rev.yearAgo))}{row('Growth', (x) => fracSg(x.rev.growth, 1), (x) => cls(x.rev.growth))}
          <tr className="grp"><td colSpan={P.length + 1}><span>EPS ESTIMATE TREND</span></td></tr>
          {[['current', 'Current'], ['7daysAgo', '7 days ago'], ['30daysAgo', '30 days ago'], ['60daysAgo', '60 days ago'], ['90daysAgo', '90 days ago']].map(([k, l]) => <React.Fragment key={k}>{row(l, (x) => money(x.trend[k]))}</React.Fragment>)}
          {row('Change over 90 days', (x) => fracSg(x.trend.current && x.trend['90daysAgo'] ? x.trend.current / x.trend['90daysAgo'] - 1 : null, 1), (x) => cls(x.trend.current - x.trend['90daysAgo']))}
          <tr className="grp"><td colSpan={P.length + 1}><span>REVISIONS</span></td></tr>
          {row('Up / down, last 7 days', (x) => <><span className="pos">{x.revisions.up7 ?? 0}</span> / <span className="neg">{x.revisions.down7 ?? 0}</span></>)}
          {row('Up / down, last 30 days', (x) => <><span className="pos">{x.revisions.up30 ?? 0}</span> / <span className="neg">{x.revisions.down30 ?? 0}</span></>)}
        </tbody>
      </table></div>
      {e.history.length > 0 && <>
        <div className="kvh" style={{ margin: '6px' }}>EARNINGS SURPRISES · last {e.history.length} quarters</div>
        <div className="split2">
          <Canvas draw={draw} minH={160} />
          <div className="tsc"><table className="t"><thead><tr><th className="l">QUARTER</th><th>ESTIMATE</th><th>ACTUAL</th><th>SURPRISE</th></tr></thead><tbody>
            {e.history.slice().reverse().map((h) => <tr key={h.date}><td className="l">{dateLabel(h.date)}</td><td>{money(h.est)}</td><td className="w">{money(h.actual)}</td><td className={cls(h.surprise)}>{fracSg(h.surprise, 1)}</td></tr>)}
            <tr className="tot"><td className="l">BEAT RATE</td><td /><td /><td>{e.history.filter((h) => h.surprise > 0).length}/{e.history.length}</td></tr>
          </tbody></table></div>
        </div></>}
      <Note>Consensus estimates, revisions and surprise history: Yahoo Finance.{SIMNOTE(p)} Rising estimates (positive revisions) tend to matter more to prices than the level of the estimate itself.</Note>
    </div>
  );
}

// ---------------------------------------------------------------- HDS
export function HDSView({ sym, tick }) {
  const p = useProfile(sym), g = guard(sym, p, 'OWNERSHIP', 'holders');
  if (g) return g;
  const h = p.holders, st = p.stats || {};
  EXP.view = () => ({ name: 'HDS_' + sym, header: ['holder', 'pct_held', 'shares', 'value', 'pct_change', 'report_date'], rows: h.inst.map((x) => [x.name, x.pct, x.shares, x.value, x.chg, x.date]) });
  const tbl = (title, rows) => rows.length > 0 && <>
    <div className="kvh" style={{ margin: '6px' }}>{title}</div>
    <div className="tsc"><table className="t"><thead><tr><th className="l">HOLDER</th><th>% OF SHARES</th><th className="l" /><th>SHARES</th><th>VALUE</th><th>CHANGE</th><th>AS OF</th></tr></thead>
      <tbody>{rows.map((x, i) => <tr key={i}><td className="l w">{x.name}</td><td className="b">{frac(x.pct, 2)}</td><td className="l"><Bar v={x.pct} max={rows[0].pct || 1} w={90} one /></td><td>{x.shares ? fbig(x.shares, 1) : '—'}</td><td>{x.value ? '$' + fbig(x.value, 1) : '—'}</td><td className={cls(x.chg)}>{fracSg(x.chg, 1)}</td><td className="dim">{dateLabel(x.date)}</td></tr>)}</tbody>
    </table></div></>;
  return (
    <div>
      <Head title={`OWNERSHIP · ${sym}`}><span className="mut">{getMeta(sym).name}</span></Head>
      <div className="desg">
        <KV title="WHO OWNS IT" rows={[['INSTITUTIONS', frac(h.institutions, 1)], ['INSTITUTIONS, % OF FLOAT', frac(h.instFloat, 1)], ['NUMBER OF INSTITUTIONS', h.instCount ? fx(h.instCount, 0) : '—'], ['INSIDERS', frac(h.insiders, 2)]]} />
        <KV title="SHORT INTEREST" rows={[['SHARES SHORT', st.sharesShort ? fbig(st.sharesShort, 1) : '—'], ['% OF FLOAT', frac(st.shortFloat, 2), st.shortFloat > 0.1 ? 'neg' : ''],
          ['DAYS TO COVER', st.shortRatio ? st.shortRatio.toFixed(1) : '—', '', 'Shares short / average daily volume'], ['FLOAT', st.floatShares ? fbig(st.floatShares, 2) : '—'], ['AS OF', dateLabel(st.shortAsOf)]]} />
      </div>
      {tbl('TOP INSTITUTIONAL HOLDERS (13F)', h.inst)}
      {tbl('TOP MUTUAL FUND HOLDERS', h.funds)}
      <Note>Ownership from Yahoo Finance, compiled from 13F and fund filings, which lag by up to a quarter. Short interest is reported twice a month.{SIMNOTE(p)} For insider transactions run INS {sym}.</Note>
    </div>
  );
}

// ---------------------------------------------------------------- EVTS
export function EVTSView({ syms, onPick, tick }) {
  const st = useAsync(() => ensureProfiles(syms.filter((s) => getMeta(s).type === 'EQUITY')), [syms.join(',')]);
  const rows = useMemo(() => {
    if (st.loading) return [];
    const today = new Date().toISOString().slice(0, 10), out = [];
    for (const s of syms) {
      const p = getProfile(s), e = p && p.estimates && p.estimates.next;
      if (!e) continue;
      const a = p.analyst;
      if (e.earnings && e.earnings[0] && e.earnings[0] >= today) out.push({ date: e.earnings[0], sym: s, ev: 'EARNINGS', est: e.epsAvg, rev: e.revAvg, range: e.earnings[1] && e.earnings[1] !== e.earnings[0] ? e.earnings[1] : null, rating: a && a.mean });
      if (e.exDiv && e.exDiv >= today) out.push({ date: e.exDiv, sym: s, ev: 'EX-DIVIDEND' });
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.sym < b.sym ? -1 : 1));
  }, [st.loading, syms.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  EXP.view = () => ({ name: 'EVTS', header: ['date', 'ticker', 'event', 'eps_estimate', 'revenue_estimate'], rows: rows.map((r) => [r.date, r.sym, r.ev, r.est, r.rev]) });
  if (st.loading) return <Loading what="EVENT CALENDAR" />;
  const missing = syms.filter((s) => getMeta(s).type === 'EQUITY' && !getProfile(s));
  let lastWeek = null;
  return (
    <div>
      <Head title="EARNINGS & DIVIDEND CALENDAR"><span className="mut">Your portfolio holdings and the ten largest S&P 500 companies</span></Head>
      {!rows.length ? <Empty msg="No upcoming events found." /> : (
        <div className="tsc"><table className="t">
          <thead><tr><th className="l">DATE</th><th>IN</th><th className="l">TICKER</th><th className="l">COMPANY</th><th className="l">EVENT</th><th>EPS EST</th><th>REVENUE EST</th><th>CONSENSUS</th></tr></thead>
          <tbody>{rows.map((r, i) => {
            const wk = r.date.slice(0, 8) + String(Math.floor((+r.date.slice(8)) / 7));
            const sep = wk !== lastWeek; lastWeek = wk;
            const d = Math.round((Date.parse(r.date) - Date.now()) / 864e5);
            return <tr key={i} className={'click' + (sep && i ? ' sepr' : '')} onClick={() => onPick(r.sym, r.ev === 'EARNINGS' ? 'EE' : 'DVD')}>
              <td className="l w">{dateLabel(r.date)}{r.range ? <span className="mut"> – {dateLabel(r.range)}</span> : ''}</td><td className="dim">{d <= 0 ? 'today' : d + 'd'}</td>
              <td className="l amb">{r.sym}</td><td className="l dim ell" style={{ maxWidth: 200 }}>{getMeta(r.sym).name}</td><td className={'l ' + (r.ev === 'EARNINGS' ? 'w' : 'dim')}>{r.ev}</td>
              <td>{r.est != null ? '$' + r.est.toFixed(2) : ''}</td><td>{r.rev ? '$' + fbig(r.rev, 1) : ''}</td><td className="dim">{r.rating ? RATING_LABEL(r.rating) : ''}</td></tr>;
          })}</tbody>
        </table></div>)}
      <Note>Dates from Yahoo Finance; companies confirm earnings dates a few weeks ahead, so far-off dates are estimates (a date range means unconfirmed).{missing.length ? ` No data for ${missing.join(', ')}.` : ''}{!isLive() ? ' Simulated dates.' : ''} Click an event for estimates or dividend history.</Note>
    </div>
  );
}
