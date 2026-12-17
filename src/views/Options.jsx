// OMON (option chain) and OVOL (volatility analytics). Real Cboe chains when the server runs.
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { getMeta, quote, dps, isLive, isSimSym, api, cachedApi, S, riskFree, dividendTTM } from '../lib/data.js';
import { simChain } from '../lib/sim.js';
import { sideGreeks, skew25, expectedMove } from '../lib/analytics.js';
import { fx, fpct, cls, dateLabel } from '../lib/format.js';
import { drawLines, C } from '../lib/charts.js';
import { Canvas, Empty, Loading, Note, Head, Seg } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';

/** Chain for a symbol: real Cboe data in live mode, modeled otherwise (and labelled so). */
function useChain(sym, tick) {
  const live = isLive() && !S.csv.has(sym) && !isSimSym(sym), m = getMeta(sym), none = m.type === 'FX' || m.type === 'RATE' || m.type === 'CRYPTO';
  const [st, setSt] = useState({ data: null, err: null }), bucket = Math.floor(tick / 6);
  useEffect(() => {
    if (!live || none) return;
    let on = true;
    cachedApi('/api/options?sym=' + encodeURIComponent(sym), 50e3, 40000).then((j) => on && setSt({ data: j, err: null })).catch((e) => on && setSt((s) => ({ data: s.data && s.data.sym === sym ? s.data : null, err: e.message })));
    return () => { on = false; };
  }, [sym, bucket, live, none]);
  const modeled = useMemo(() => {
    if (none) return null;
    const S0 = quote(sym).last;
    return { sym, spot: S0, expiries: simChain(sym, S0, m.vol, riskFree()), modeled: true };
  }, [sym, none, Math.floor(tick / 20)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (none) return { none: true };
  if (!live) return { chain: modeled };
  if (st.data && st.data.sym === sym) return { chain: st.data };
  if (st.err) return { chain: modeled, err: st.err };
  return { loading: true };
}

function pickDefault(exps) { const i = exps.findIndex((e) => e.days >= 5); return i < 0 ? 0 : i; }

function Header({ sym, ch, ex, extra, list, ei, setEi }) {
  const q = quote(sym), S0 = ch.spot || q.last;
  return (
    <Head title={sym} right={<span className="seg">{list.map((e, i) => <button key={e.ds} className={'btn' + (i === ei ? ' on' : '')} onClick={() => setEi(i)} title={`${e.days} days`}>{e.ds.slice(5)}{e.monthly ? '·M' : ''}</button>)}</span>}>
      <span className="w b">{fx(S0, dps(sym))}</span><span className={cls(q.pct)}>{fpct(q.pct)}</span>
      <span className="mut">EXPIRY</span><span className="w">{dateLabel(ex.ds)} ({ex.days}D)</span>
      {extra}
      {ch.modeled && <span className="neg">MODELED</span>}
    </Head>
  );
}

const srcNote = (ch, err) => ch.modeled
  ? (isLive() ? `Cboe chain unavailable${err ? ` (${err})` : ''}. Showing MODELED Black-Scholes prices around the real spot; these are not market quotes.` : 'Simulated: Black-Scholes prices on a modeled volatility smile. Volume and open interest are simulated.')
  : `Cboe delayed quotes${ch.asOf ? ' as of ' + ch.asOf : ''}${ch.stale ? ' (STALE COPY)' : ''}. Greeks from Cboe, gaps filled with Black-Scholes (r = 3M Treasury, q = trailing dividend yield).`;

export function OMONView({ sym, tick }) {
  const { chain: ch, loading, none, err } = useChain(sym, tick);
  const [ei, setEi] = useState(null), [width, setWidth] = useState(10);
  if (none) return <Empty msg={`No listed options are modeled for ${sym} (${getMeta(sym).type}). Try OMON SPY or OMON AAPL.`} />;
  if (loading) return <Loading what={`${sym} OPTION CHAIN FROM CBOE`} />;
  if (!ch.expiries.length) return <Empty msg={`No option expiries for ${sym}.`} />;
  const k = Math.min(ei ?? pickDefault(ch.expiries), ch.expiries.length - 1), ex = ch.expiries[k], S0 = ch.spot || quote(sym).last;
  const T = Math.max(ex.days, 0.5) / 365, r = riskFree(), q = (dividendTTM(sym) || {}).yld || 0;
  let atm = 0; ex.rows.forEach((row, i) => { if (Math.abs(row.K - S0) < Math.abs(ex.rows[atm].K - S0)) atm = i; });
  const rows = ex.rows.slice(Math.max(0, atm - width), atm + width + 1);
  const n2 = (x) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(2)), n1 = (x) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(1)), ni = (x) => (x == null || !Number.isFinite(x) ? '—' : Math.round(x).toLocaleString());
  const cells = (o, K, call) => {
    const itm = call ? K < S0 : K > S0, c = itm ? 'itm' : '';
    if (!o) return [0, 1, 2, 3, 4, 5, 6].map((i) => <td key={i} className={c + ' mut'}>—</td>);
    const g = sideGreeks(o, S0, K, T, r, q, call) || {};
    const cols = [<td key="b" className={c}>{n2(o.bid)}</td>, <td key="a" className={c}>{n2(o.ask)}</td>, <td key="l" className={'w ' + c}>{n2(o.last)}</td>,
      <td key="i" className={'amb ' + c}>{n1(o.iv)}</td>, <td key="v" className={c}>{ni(o.vol)}</td>, <td key="o" className={'dimc ' + c}>{ni(o.oi)}</td>, <td key="d" className={'dimc ' + c}>{n2(g.d)}</td>];
    return call ? cols.reverse() : cols;
  };
  EXP.view = () => ({ name: `OMON_${sym}_${ex.ds}`, header: ['strike', 'call_bid', 'call_ask', 'call_last', 'call_iv', 'call_vol', 'call_oi', 'put_bid', 'put_ask', 'put_last', 'put_iv', 'put_vol', 'put_oi'],
    rows: ex.rows.map((x) => [x.K, ...['bid', 'ask', 'last', 'iv', 'vol', 'oi'].map((f) => x.c && x.c[f]), ...['bid', 'ask', 'last', 'iv', 'vol', 'oi'].map((f) => x.p && x.p[f])]) });
  return (
    <div>
      <Header sym={sym} ch={ch} ex={ex} list={ch.expiries} ei={k} setEi={setEi} extra={<>
        <span className="mut">ATM IV</span><span className="amb">{ex.atmIV == null ? '—' : ex.atmIV.toFixed(1) + '%'}</span>
        <span className="mut">P/C VOL</span><span>{ex.cvol ? (ex.pvol / ex.cvol).toFixed(2) : '—'}</span>
        <span className="mut">P/C OI</span><span>{ex.coi ? (ex.poi / ex.coi).toFixed(2) : '—'}</span>
        <Seg opts={[[5, '±5'], [10, '±10'], [20, '±20']]} val={width} set={setWidth} title="Strikes either side of the money" />
      </>} />
      <div className="tsc"><table className="t om">
        <thead>
          <tr><th className="cs" colSpan={7}>CALLS</th><th className="cs" /><th className="cs" colSpan={7}>PUTS</th></tr>
          <tr><th>Δ</th><th>OI</th><th>VOL</th><th>IV%</th><th>LAST</th><th>ASK</th><th>BID</th><th className="c">STRIKE</th><th>BID</th><th>ASK</th><th>LAST</th><th>IV%</th><th>VOL</th><th>OI</th><th>Δ</th></tr>
        </thead>
        <tbody>{rows.map((x, i) => <tr key={x.K} className={x === ex.rows[atm] ? 'atm' : ''}>{cells(x.c, x.K, true)}<td className="k">{fx(x.K, x.K % 1 ? 2 : 0)}</td>{cells(x.p, x.K, false)}</tr>)}</tbody>
      </table></div>
      <Note>{srcNote(ch, err)} Shaded = in the money; outlined row = nearest the spot.</Note>
    </div>
  );
}
