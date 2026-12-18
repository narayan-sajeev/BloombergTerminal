// Markets > INDICES, CURRENCIES, COMMODITIES and CRYPTO tabs: one monitor layout for each asset class.
import React, { useState, useMemo, useCallback } from 'react';
import { S, getBars, getMeta, quote, dps, isLive, isSimSym, curveAt, curveIsReal } from '../lib/data.js';
import { trailingReturns, logReturns, std } from '../lib/analytics.js';
import { fx, fpct, frac, fracSg, fbig, fbp, cls, MON, dateLabel } from '../lib/format.js';
import { drawLines, C } from '../lib/charts.js';
import { MONITORS } from '../lib/universe.js';
import { upcoming, whenLabel, time12, focusIndicator } from '../lib/calendar.js';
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
      if (multi && !rank && !mixed) out.sort(byP); // the overview keeps its fixed order (yields by maturity)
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
      {mixed && <OverviewCards onTab={onTab} />}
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

// ---------------------------------------------------------------- MACRO OVERVIEW cards
// Two boxed summaries above the overview table, styled differently from the table's own rows so the
// screen reads top-down: the Treasury curve (key yields, the two spreads people quote, and the
// curve's shape today vs a month ago), then the next scheduled releases. Each heading opens its tab.

const TENOR = ['3M', '6M', '2Y', '5Y', '10Y', '30Y'], TX = [0.25, 0.5, 2, 5, 10, 30];

/** The curve's shape: today (amber) vs a month ago (grey, dashed), on a square-root maturity axis. */
function CurveShape({ now, ago }) {
  const W = 150, H = 46, xs = TX.map((t) => 6 + ((Math.sqrt(t) - Math.sqrt(0.25)) / (Math.sqrt(30) - Math.sqrt(0.25))) * (W - 12));
  const all = [...now, ...(ago || [])], lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const pts = (r) => r.map((v, i) => `${xs[i].toFixed(1)},${(H - 6 - ((v - lo) / span) * (H - 12)).toFixed(1)}`).join(' ');
  return (
    <svg className="mo-shape" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-label="Yield curve today vs a month ago">
      {ago && <polyline points={pts(ago)} fill="none" stroke="#666" strokeWidth="1" strokeDasharray="3 3" />}
      <polyline points={pts(now)} fill="none" stroke="#FB8B1E" strokeWidth="1.6" />
      {now.map((v, i) => <circle key={i} cx={xs[i]} cy={H - 6 - ((v - lo) / span) * (H - 12)} r="1.8" fill="#FB8B1E" />)}
    </svg>
  );
}

function CurveCard({ onTab }) {
  if (isLive() && !curveIsReal()) return null; // the Treasury's curve is still loading
  const c = curveAt(0), y = curveAt(1), m = curveAt(21);
  if (!c) return null;
  const bp = (a, b) => Math.round((a - b) * 100), sg = (v) => (v > 0 ? '+' : '') + v;
  const s210 = bp(c[4], c[2]), s310 = bp(c[4], c[0]);
  return (
    <div className="mo-card">
      <div className="mo-h click" onClick={() => onTab && onTab('RATES')} title="Open MACRO › RATES for the full curve">TREASURY CURVE <span>▸</span>{!curveIsReal() && <em> MODELED</em>}</div>
      <div className="mo-curve">
        <div className="mo-tenors">
          {[0, 2, 4, 5].map((i) => (
            <div key={i} className="mo-ten">
              <label>{TENOR[i]}</label><b>{c[i].toFixed(2)}%</b>
              {y && <small className={cls(c[i] - y[i])} title="Change since the previous day">{sg(bp(c[i], y[i]))}bp</small>}
            </div>
          ))}
        </div>
        <CurveShape now={c} ago={m} />
        <div className="mo-spreads">
          <div><label>2s10s</label><b className={s210 < 0 ? 'neg' : 'w'}>{sg(s210)}bp</b></div>
          <div><label>3M–10Y</label><b className={s310 < 0 ? 'neg' : 'w'}>{sg(s310)}bp</b></div>
          <div className={'mo-tag ' + (s310 < 0 || s210 < 0 ? 'neg' : 'pos')}>{s310 < 0 || s210 < 0 ? 'INVERTED' : 'NORMAL'}</div>
        </div>
      </div>
      <div className="mo-foot">curve <span className="amb">today</span> vs <span className="dim">a month ago</span> · changes since the previous day</div>
    </div>
  );
}

const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const EV_NAME = { FOMC: 'Fed rate decision', CPI: 'CPI inflation', JOBS: 'Jobs report', PCE: 'PCE inflation', GDP: 'GDP' };
/** What a release covers: '· Dec data', '· Q3 third estimate', '· with projections'. */
const evRef = (e) => (!e.ref ? '' : e.kind === 'FOMC' ? ' · with projections' : e.kind === 'GDP' ? ` · ${e.ref} estimate` : ` · ${e.ref} data`);

function EventsCard({ onTab }) {
  const ev = upcoming(3, 60);
  if (!ev.length) return null; // no schedule (simulated mode, or the agencies' pages couldn't be read)
  return (
    <div className="mo-card" title="Scheduled U.S. releases, Eastern time, read live from the Federal Reserve, BLS and BEA calendars">
      <div className="mo-h click" onClick={() => onTab && onTab('ECONOMY')} title="Open MACRO › ECONOMY">NEXT RELEASES <span>▸</span></div>
      <div className="mo-evs">
        {ev.map((e) => (
          <div key={e.kind + e.date} className="mo-ev click" title="Open this indicator's full-size chart on ECONOMY" onClick={() => { focusIndicator(e.kind); onTab && onTab('ECONOMY'); }}>
            <span className="mo-what">
              <b className="w">{EV_NAME[e.kind] || e.name}</b>{evRef(e) && <span className="mut">{evRef(e)}</span>}
              <small><span className="amb">{WD[new Date(e.date + 'T12:00:00Z').getUTCDay()]} {dateLabel(e.date).slice(0, 6)}</span> · {time12(e.time)} ET</small>
            </span>
            <span className={'mo-when ' + (e.days <= 2 ? 'soon' : '')}>{whenLabel(e.days)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function OverviewCards({ onTab }) {
  const a = CurveCard({ onTab }), b = EventsCard({ onTab });
  if (!a && !b) return null;
  return <div className={'mo-cards' + (a && b ? '' : ' one')}>{a}{b}</div>;
}
