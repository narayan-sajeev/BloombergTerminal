// Markets > INDICES, CURRENCIES, COMMODITIES and CRYPTO tabs: one monitor layout for each asset class.
import React, { useState, useMemo, useCallback } from 'react';
import { S, getBars, getMeta, quote, dps, isLive, isSimSym } from '../lib/data.js';
import { trailingReturns, logReturns, std } from '../lib/analytics.js';
import { fx, fpct, frac, fracSg, fbig, cls, MON, dateLabel } from '../lib/format.js';
import { drawLines, C } from '../lib/charts.js';
import { MONITORS } from '../lib/universe.js';
import { Canvas, Head, Seg, Note, Empty, Loading, Bar, Spark, heat, useAsync } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';

export const MON_KINDS = Object.keys(MONITORS);
const PERIODS = ['1D', '1W', '1M', '3M', 'YTD', '1Y', '3Y', '5Y'];
const SPAN = { '1W': 5 };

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

export function MONView({ kind, onPick, tick }) {
  const def = MONITORS[kind], [p, setP] = useState('1M'), [rank, setRank] = useState(false);
  const groups = useMemo(() => def.groups.map(([g, rows]) => {
    let out = rows.filter(([s]) => S.bars[s]).map(([s, name, extra, inv]) => ({ ...monRow(s, inv), name, extra, inv, mcap: S.qx[s] && S.qx[s].marketCap }));
    if (kind === 'CRYPTO' && out.some((x) => x.mcap)) out.sort((a, b) => (b.mcap || 0) - (a.mcap || 0));
    if (rank) out = [...out].sort((a, b) => (b.r[p] ?? -9) - (a.r[p] ?? -9));
    return { g, rows: out, missing: rows.filter(([s]) => !S.bars[s] || isSimSym(s)).map((x) => x[0]) };
  }), [kind, p, rank, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = groups.flatMap((g) => g.rows), mx = Math.max(...all.map((x) => Math.abs(x.r[p] || 0)), 0.005);
  EXP.view = () => ({ name: kind, header: ['symbol', 'name', 'last', ...PERIODS, 'vol_1y', '52w_low', '52w_high'], rows: all.map((x) => [x.sym, x.name, x.last, ...PERIODS.map((k) => x.r[k]), x.vol, x.lo, x.hi]) });
  const missing = groups.flatMap((g) => g.missing);
  const colLabel = kind === 'WCRS' ? 'PAIR' : kind === 'CMDTY' ? 'UNIT' : kind === 'WEI' ? 'MKT' : 'CODE';
  return (
    <div>
      <Head title={def.title} right={<><span className="mut">BAR:</span><Seg opts={PERIODS} val={p} set={setP} /><Seg opts={[[false, 'GROUPED'], [true, 'RANKED']]} val={rank} set={setRank} /></>} />
      <div className="tsc"><table className="t">
        <thead><tr><th className="l">NAME</th><th className="l">{colLabel}</th>{kind === 'CRYPTO' && <th>MKT CAP</th>}<th>LAST</th>
          {PERIODS.map((k) => <th key={k} className={'click' + (k === p ? ' amb' : '')} onClick={() => setP(k)}>{k}{['3Y', '5Y'].includes(k) ? ' ANN' : ''}</th>)}
          <th className="l">{p}</th><th>VOL 1Y</th><th className="l">52-WEEK RANGE</th><th className="l">3M</th></tr></thead>
        <tbody>{groups.map(({ g, rows }) => (
          <React.Fragment key={g}>
            {(def.groups.length > 1) && <tr className="grp"><td colSpan={19}><span>{g}</span></td></tr>}
            {rows.map((x) => (
              <tr key={x.sym} className="click" onClick={() => onPick(x.sym)} title={x.sym}>
                <td className="l w">{x.name}{isSimSym(x.sym) && <span className="neg nm"> SIM</span>}</td>
                <td className="l dim">{kind === 'WCRS' && x.extra !== 'USD' ? (x.inv ? `USD/${x.extra}` : `${x.extra}/USD`) : x.extra}</td>
                {kind === 'CRYPTO' && <td>{x.mcap ? '$' + fbig(x.mcap, 1) : '—'}</td>}
                <td className="w">{fx(x.last, dps(x.sym))}</td>
                {PERIODS.map((k) => <td key={k} className={(k === p ? 'b ' : '') + cls(x.r[k])} style={{ background: heat((x.r[k] || 0) / (k === '1D' ? 0.03 : k === '1W' ? 0.06 : 0.25)) }}>{fracSg(x.r[k], 1)}</td>)}
                <td className="l"><Bar v={x.r[p]} max={mx} w={110} /></td>
                <td>{frac(x.vol, 0)}</td>
                <td className="l"><span className="rngm"><i style={{ left: `calc(${(x.pos * 100).toFixed(0)}% - 1px)` }} /></span></td>
                <td className="l" style={{ width: 80 }}><Spark vals={x.spark} h={16} /></td>
              </tr>
            ))}
          </React.Fragment>
        ))}</tbody>
      </table></div>
      <Note>{def.note} 3Y and 5Y are annualized. Click a row to open it; RANKED sorts each group by the selected period.{missing.length ? <span className="neg"> No data: {missing.join(', ')}.</span> : null}</Note>
    </div>
  );
}
