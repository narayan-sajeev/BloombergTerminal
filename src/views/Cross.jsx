// Markets > INDICES, CURRENCIES, COMMODITIES and CRYPTO tabs: one monitor layout for each asset class.
import React, { useState, useMemo, useCallback } from 'react';
import { S, getBars, getMeta, quote, dps, isLive, isSimSym, curveAt, curveIsReal } from '../lib/data.js';
import { trailingReturns, logReturns, std } from '../lib/analytics.js';
import { fx, fpct, frac, fracSg, fbig, fbp, cls, MON, dateLabel } from '../lib/format.js';
import { drawLines, C } from '../lib/charts.js';
import { MONITORS } from '../lib/universe.js';
import { upcoming, whenLabel, time12 } from '../lib/calendar.js';
import { Canvas, Head, Seg, Note, Empty, Loading, Bar, Spark, heat, useAsync } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';

export const MON_KINDS = Object.keys(MONITORS);
const PERIODS = ['1D', '1W', '1M', '3M', 'YTD', '1Y', '3Y', '5Y'];
const SPAN = { '1W': 5 };

/** Changes in a yield (percentage points) over each period, for rows marked 'rate'. */
function rateRow(sym) {
  const b = getBars(sym), n = b.length, last = b[n - 1].c;
  const at = (days) => { const t = new Date(Date.parse(b[n - 1].t) - days * 864e5).toISOString().slice(0, 10); let i = n - 1; while (i > 0 && b[i].t > t) i--; return b[i].c; };
  const ytd = b.find((x) => x.t.slice(0, 4) === b[n - 1].t.slice(0, 4));
  const r = { '1D': n > 1 ? last - b[n - 2].c : null, '1W': n > 5 ? last - b[n - 6].c : null, '1M': last - at(30), '3M': last - at(91), YTD: ytd && n > 1 ? last - b[Math.max(0, b.indexOf(ytd) - 1)].c : null, '1Y': last - at(365), '3Y': last - at(1096), '5Y': last - at(1826) };
  const yr = b.slice(-252), hi = Math.max(...yr.map((x) => x.h)), lo = Math.min(...yr.map((x) => x.l));
  return { sym, last, r, vol: null, hi, lo, pos: hi > lo ? (last - lo) / (hi - lo) : 0.5, spark: b.slice(-63).map((x) => x.c), rate: true };
}

/** Returns for one instrument; inverted for USD/XXX pairs so the number is the currency's move vs the dollar. */
function monRow(sym, inv) {
  const b = getBars(sym), n = b.length, last = b[n - 1].c, series = b.map((x) => ({ t: x.t, v: x.c })), tr = trailingReturns(series, ['1M', '3M', 'YTD', '1Y', '3Y', '5Y']);
  const conv = (r) => (r == null ? null : inv ? 1 / (1 + r) - 1 : r);
  const r = {
    '1D': n > 1 ? last / b[n - 2].c - 1 : null, '1W': n > 5 ? last / b[n - 1 - SPAN['1W']].c - 1 : null,
    '1M': tr['1M'] && tr['1M'].ret, '3M': tr['3M'] && tr['3M'].ret, YTD: tr.YTD && tr.YTD.ret, '1Y': tr['1Y'] && tr['1Y'].ret,
    '3Y': tr['3Y'] && tr['3Y'].ann, '5Y': tr['5Y'] && tr['5Y'].ann,
  };
  for (const k in r) r[k] = conv(r[k]);
  const yr = b.slice(-252), hi = Math.max(...yr.map((x) => x.h)), lo = Math.min(...yr.map((x) => x.l));
  const vol = std(logReturns(yr.map((x) => x.c))) * Math.sqrt(/-USD$/.test(sym) ? 365 : 252);
  return { sym, last, r, vol, hi, lo, pos: hi > lo ? (last - lo) / (hi - lo) : 0.5, spark: b.slice(-63).map((x) => (inv ? 1 / x.c : x.c)) };
}

export function MONView({ kind, onPick, tick, onTab }) {
  const def = MONITORS[kind], [p, setP] = useState('1M'), [rank, setRank] = useState(false);
  // GROUPED: by region (or type), best to worst over the selected period within each group.
  // RANKED: one list across every group, best to worst, with the group shown on each row.
  // A single-group monitor (crypto) has nothing to group: its default order is by market cap.
  const multi = def.groups.length > 1, mixed = kind === 'MOVW'; // the overview mixes yields with prices, so ranking across it means nothing
  const groups = useMemo(() => {
    const byP = (a, b) => (b.r[p] ?? -Infinity) - (a.r[p] ?? -Infinity);
    const gs = def.groups.map(([g, rows]) => {
      const out = rows.filter(([s]) => S.bars[s]).map(([s, name, extra, inv, k]) => ({ ...(k === 'rate' ? rateRow(s) : monRow(s, inv)), name, extra, inv, g, mcap: S.qx[s] && S.qx[s].marketCap }));
      if (!multi && out.some((x) => x.mcap)) out.sort((a, b) => (b.mcap || 0) - (a.mcap || 0));
      if (multi && !rank) out.sort(byP);
      return { g, rows: out, missing: rows.filter(([s]) => !S.bars[s] || isSimSym(s)).map((x) => x[0]) };
    });
    if (!rank) return gs;
    return [{ g: null, rows: gs.flatMap((x) => x.rows).sort(byP), missing: gs.flatMap((x) => x.missing) }];
  }, [kind, p, rank, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = groups.flatMap((g) => g.rows), mx = Math.max(...all.filter((x) => !x.rate).map((x) => Math.abs(x.r[p] || 0)), 0.005), mxR = Math.max(...all.filter((x) => x.rate).map((x) => Math.abs(x.r[p] || 0)), 0.05);
  EXP.view = () => ({ name: kind, header: ['symbol', 'name', 'last', ...PERIODS, 'vol_1y', '52w_low', '52w_high'], rows: all.map((x) => [x.sym, x.name, x.last, ...PERIODS.map((k) => x.r[k]), x.vol, x.lo, x.hi]) });
  const missing = groups.flatMap((g) => g.missing);
  const colLabel = kind === 'WCRS' ? 'PAIR' : kind === 'CMDTY' ? 'UNIT' : kind === 'WEI' ? 'MKT' : 'CODE';
  return (
    <div>
      <Head title={def.title} right={<><span className="mut">BAR:</span><Seg opts={PERIODS} val={p} set={setP} />{!mixed && <Seg opts={[[false, multi ? 'GROUPED' : 'BY SIZE'], [true, 'RANKED']]} val={rank} set={setRank} title={multi ? 'GROUPED: by region, best to worst within each · RANKED: one list, best to worst' : 'BY SIZE: largest first · RANKED: best to worst over the selected period'} />}</>} />
      {mixed && <CurveStrip onTab={onTab} />}
      {mixed && <EventStrip onTab={onTab} />}
      <div className="tsc"><table className="t">
        <thead><tr>{rank && <th className="l">#</th>}<th className="l">NAME</th><th className="l">{colLabel}</th>{rank && multi && <th className="l">GROUP</th>}{kind === 'CRYPTO' && <th>MKT CAP</th>}<th>LAST</th>
          {PERIODS.map((k) => <th key={k} className={'click' + (k === p ? ' amb' : '')} onClick={() => setP(k)}>{k}{['3Y', '5Y'].includes(k) ? ' ANN' : ''}</th>)}
          <th className="l">{p}</th><th>VOL 1Y</th><th className="l">52-WEEK RANGE</th><th className="l">3M</th></tr></thead>
        <tbody>{groups.map(({ g, rows }) => (
          <React.Fragment key={g}>
            {g && multi && <tr className="grp"><td colSpan={19}><span>{g}</span></td></tr>}
            {rows.map((x, i) => (
              <tr key={x.sym} className="click" onClick={() => onPick(x.sym)} title={x.sym}>
                {rank && <td className="l mut">{i + 1}</td>}
                <td className="l w">{x.name}{isSimSym(x.sym) && <span className="neg nm"> SIM</span>}</td>
                <td className="l dim">{kind === 'WCRS' && x.extra !== 'USD' ? (x.inv ? `USD/${x.extra}` : `${x.extra}/USD`) : x.extra}</td>
                {rank && multi && <td className="l mut nm">{x.g}</td>}
                {kind === 'CRYPTO' && <td>{x.mcap ? '$' + fbig(x.mcap, 1) : '—'}</td>}
                <td className="w">{x.rate ? fx(x.last, 3) + '%' : fx(x.last, dps(x.sym))}</td>
                {PERIODS.map((k) => <td key={k} className={(k === p ? 'b ' : '') + cls(x.r[k])} style={{ background: heat((x.r[k] || 0) / (x.rate ? (k === '1D' ? 0.1 : k === '1W' ? 0.2 : 0.75) : k === '1D' ? 0.03 : k === '1W' ? 0.06 : 0.25)) }}>{x.rate ? (x.r[k] == null ? '—' : fbp(x.r[k], 0) + 'bp') : fracSg(x.r[k], 1)}</td>)}
                <td className="l"><Bar v={x.r[p]} max={x.rate ? mxR : mx} w={110} /></td>
                <td>{x.rate ? '—' : frac(x.vol, 0)}</td>
                <td className="l"><span className="rngm"><i style={{ left: `calc(${(x.pos * 100).toFixed(0)}% - 1px)` }} /></span></td>
                <td className="l" style={{ width: 80 }}><Spark vals={x.spark} h={16} /></td>
              </tr>
            ))}
          </React.Fragment>
        ))}</tbody>
      </table></div>
      <Note>{def.note} 3Y and 5Y are annualized. Click a row or a period heading{mixed ? '.' : '; GROUPED sorts within each group by the selected period, RANKED puts everything in one list.'}{missing.length ? <span className="neg"> No data: {missing.join(', ')}.</span> : null}</Note>
    </div>
  );
}

/** Macro overview: the Treasury curve in one line (from the Treasury's own data), linking to RATES. */
function CurveStrip({ onTab }) {
  if (isLive() && !curveIsReal()) return null; // the Treasury's curve is still loading
  const c = curveAt(0), y = curveAt(1);
  if (!c) return null;
  const lab = ['3M', '6M', '2Y', '5Y', '10Y', '30Y'], bp = (a, b) => Math.round((a - b) * 100);
  const s210 = bp(c[4], c[2]), s310 = bp(c[4], c[0]);
  return (
    <div className="sub click" onClick={() => onTab && onTab('RATES')} title="Open MACRO > RATES for the full curve">
      <span className="amb b">TREASURY CURVE</span>
      {[0, 2, 4, 5].map((i) => <span key={i}><span className="mut">{lab[i]}</span> <span className="w">{c[i].toFixed(2)}%</span> {y && <span className={'nm ' + cls(c[i] - y[i])} title="Change since the previous day">{(bp(c[i], y[i]) > 0 ? '+' : '') + bp(c[i], y[i])}bp</span>}</span>)}
      <span><span className="mut">2s10s</span> <span className={s210 < 0 ? 'neg' : 'w'}>{s210 > 0 ? '+' : ''}{s210}bp</span></span>
      <span><span className="mut">3M–10Y</span> <span className={s310 < 0 ? 'neg' : 'w'}>{s310 > 0 ? '+' : ''}{s310}bp{s310 < 0 ? ' INVERTED' : ''}</span></span>
      <span className="sp" />{!curveIsReal() && <span className="mut">MODELED</span>}<span className="nm">RATES ▸</span>
    </div>
  );
}

/** Macro overview: the next scheduled Fed decisions, CPI prints and jobs reports, linking to ECONOMY. */
function EventStrip({ onTab }) {
  const ev = upcoming(5, 45);
  if (!ev.length) return null; // no schedule (simulated mode, or the agencies' pages couldn't be read)
  const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  return (
    <div className="sub evs" title="Scheduled U.S. releases, Eastern time, read live from the Federal Reserve and BLS calendars. Click to see the indicators on ECONOMY.">
      <span className="amb b">UPCOMING</span>
      {ev.map((e) => (
        <span key={e.kind + e.date} className="click ev" onClick={() => onTab && onTab('ECONOMY')}>
          <b className={e.kind === 'FOMC' ? 'yl' : 'w'}>{e.kind === 'FOMC' ? 'FED' : e.kind}</b>{e.ref && e.kind !== 'FOMC' ? <span className="mut"> ({e.ref})</span> : null}
          {' '}<span className="dim">{WD[new Date(e.date + 'T12:00:00Z').getUTCDay()]} {dateLabel(e.date).slice(0, 6)} {time12(e.time)}</span>
          {' '}<span className={e.days <= 2 ? 'amb' : 'mut'}>{whenLabel(e.days)}</span>
        </span>
      ))}
    </div>
  );
}
