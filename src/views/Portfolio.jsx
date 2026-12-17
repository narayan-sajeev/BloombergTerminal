// PORT (positions, P&L, performance vs the S&P 500) and RISK (portfolio risk analytics).
import React, { useMemo, useCallback } from 'react';
import { getBars, quote, dps, uniEntry, getMeta, riskFree } from '../lib/data.js';
import { alignCloses, simpleReturns, portfolioRisk } from '../lib/analytics.js';
import { fx, fsg, fpct, frac, cls, dateLabel } from '../lib/format.js';
import { drawLines, C } from '../lib/charts.js';
import { BENCH, MODEL } from '../lib/universe.js';
import { Canvas, Head, Note, Empty, Bar } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';
import { getProfile } from '../lib/funds.js';
import { ETF_INFO } from '../lib/universe.js';
import { gicsName } from './Funds.jsx';

/** Asset class of a holding: ETF category, else the instrument type. */
const assetClass = (sym) => {
  const t = getMeta(sym).type, e = ETF_INFO[sym], p = getProfile(sym), f = p && p.fund;
  if (e) return e.asset;
  if (f && f.assets) { const a = f.assets; if ((a.bond || 0) > 0.6) return 'Fixed income'; if ((a.stock || 0) > 0.6) return 'Equity (fund)'; }
  return { EQUITY: 'U.S. equity', ETF: 'Funds (other)', FX: 'Currencies', FUT: 'Commodities', CRYPTO: 'Crypto', INDEX: 'Index' }[t] || t;
};

function rowsOf(port) {
  return port.positions.map((p) => {
    const q = quote(p.sym), mv = p.sh * q.last, cb = p.sh * p.cost;
    return { ...p, last: q.last, pct: q.pct, mv, cb, pnl: mv - cb, pnlp: cb ? (mv / cb - 1) * 100 : 0, day: p.sh * q.chg };
  });
}

export function PORTView({ port, onPick, onCmd, tick }) {
  const rows = rowsOf(port), T = rows.reduce((a, r) => ({ mv: a.mv + r.mv, cb: a.cb + r.cb, day: a.day + r.day }), { mv: 0, cb: 0, day: 0 });
  const perf = useMemo(() => {
    if (!port.positions.length) return null;
    const syms = port.positions.map((p) => p.sym), { dates, closes } = alignCloses([...syms, BENCH].map(getBars));
    const n = Math.min(dates.length, MODEL.lookback + 1);
    if (n < 20) return null;
    const ds = dates.slice(-n), cs = closes.map((c) => c.slice(-n));
    const val = ds.map((_, t) => port.positions.reduce((a, p, k) => a + p.sh * cs[k][t], 0));
    const b = cs[cs.length - 1], scale = val[0] / b[0];
    return { ds, val, bench: b.map((x) => x * scale) };
  }, [JSON.stringify(port.positions), Math.floor(tick / 6)]); // eslint-disable-line react-hooks/exhaustive-deps
  const draw = useCallback((ctx, W, H, hv) => {
    if (!perf) return;
    drawLines(ctx, W, H, hv, { x: perf.ds, yFmt: (v) => '$' + fx(v, 0), title: 'VALUE OF CURRENT HOLDINGS vs SAME $ IN THE S&P 500',
      series: [{ name: 'PORTFOLIO', color: C.amber, v: perf.val, width: 1.6 }, { name: BENCH, color: C.white, v: perf.bench, width: 1 }] });
  }, [perf]);
  EXP.view = () => ({ name: 'PORT', header: ['ticker', 'shares', 'avg_cost', 'last', 'market_value', 'unrealized_pnl', 'weight_pct'], rows: rows.map((r) => [r.sym, r.sh, r.cost, r.last, r.mv, r.pnl, T.mv ? (r.mv / T.mv) * 100 : 0]) });
  const pr = perf ? (perf.val[perf.val.length - 1] / perf.val[0] - 1) * 100 : null, br = perf ? (perf.bench[perf.bench.length - 1] / perf.bench[0] - 1) * 100 : null;
  const stat = (l, v, c) => <div className="stat"><span>{l}</span><b className={c || 'w'}>{v}</b></div>;
  return (
    <div className="fill">
      <Head title="PORTFOLIO" right={<span className="mut">PORT BUY|SELL &lt;T&gt; &lt;SH&gt; [PX] · PORT DEL &lt;T&gt; · PORT RESET · PORT CLEAR</span>}>
        <span className="mut">{port.model ? `Model: $${fx(port.model.notional, 0)} in the ${MODEL.n} largest S&P 500 companies, weighted by index weight, bought ${dateLabel(port.model.date)}` : 'Custom portfolio · saved in this browser'}</span>
      </Head>
      <div className="stats">
        {stat('MARKET VALUE', '$' + fx(T.mv, 0))}{stat('COST BASIS', '$' + fx(T.cb, 0))}
        {stat('UNREALIZED P&L', `${fsg(T.mv - T.cb, 0)} (${fpct(T.cb ? (T.mv / T.cb - 1) * 100 : 0)})`, cls(T.mv - T.cb))}
        {stat('REALIZED P&L', fsg(port.realized || 0, 0), cls(port.realized))}
        {stat('TODAY', `${fsg(T.day, 0)} (${fpct(T.mv - T.day ? (T.day / (T.mv - T.day)) * 100 : 0)})`, cls(T.day))}
        {perf && stat(`1Y vs ${BENCH}`, `${fpct(pr, 1)} vs ${fpct(br, 1)}`, cls(pr - br))}
      </div>
      {!rows.length ? <Empty msg="No positions. Example: PORT BUY AAPL 25 (uses the last price) or PORT RESET for the model portfolio." /> : (
        <>
          <div className="tsc"><table className="t">
            <thead><tr><th className="l">TICKER</th><th>SHARES</th><th>AVG COST</th><th>LAST</th><th>DAY %</th><th>DAY P&L</th><th>MKT VALUE</th><th>UNRL P&L</th><th>P&L %</th><th className="l">WEIGHT</th><th className="l">INDEX WT</th><th /></tr></thead>
            <tbody>
              {rows.sort((a, b) => b.mv - a.mv).map((r) => {
                const wt = T.mv ? (r.mv / T.mv) * 100 : 0, u = uniEntry(r.sym);
                return (
                  <tr key={r.sym} className="click" onClick={() => onPick(r.sym)}>
                    <td className="l amb">{r.sym}</td><td>{fx(r.sh, r.sh % 1 ? 3 : 0)}</td><td>{fx(r.cost)}</td><td className="w">{fx(r.last, dps(r.sym))}</td>
                    <td className={cls(r.pct)}>{fpct(r.pct)}</td><td className={cls(r.day)}>{fsg(r.day, 0)}</td><td className="w">{fx(r.mv, 0)}</td>
                    <td className={cls(r.pnl)}>{fsg(r.pnl, 0)}</td><td className={cls(r.pnlp)}>{fpct(r.pnlp, 1)}</td>
                    <td className="l"><span className="wbar"><i style={{ width: Math.min(100, wt * 2) + '%' }} /></span>{wt.toFixed(1)}%</td>
                    <td className="l dim">{u ? u.weight.toFixed(2) + '%' : '—'}</td>
                    <td><button className="btn" onClick={(e) => { e.stopPropagation(); onCmd('PORT DEL ' + r.sym); }}>DEL</button></td>
                  </tr>
                );
              })}
              <tr className="tot"><td className="l">TOTAL</td><td /><td /><td /><td /><td className={cls(T.day)}>{fsg(T.day, 0)}</td><td>{fx(T.mv, 0)}</td><td className={cls(T.mv - T.cb)}>{fsg(T.mv - T.cb, 0)}</td><td className={cls(T.mv - T.cb)}>{fpct(T.cb ? (T.mv / T.cb - 1) * 100 : 0, 1)}</td><td className="l">100%</td><td /><td /></tr>
            </tbody>
          </table></div>
          <Canvas draw={draw} minH={160} />
        </>
      )}
      <Note>Average-cost accounting; SELL books realized P&L. The chart replays today's share counts over the past year, so it shows how these holdings performed, not a trade history. INDEX WT is the S&P 500 weight. Run RISK for beta, VaR and risk contribution.</Note>
    </div>
  );
}

export function RISKView({ port, bench, onPick, tick }) {
  const R = useMemo(() => {
    if (port.positions.length < 1) return null;
    const syms = port.positions.map((p) => p.sym), { dates, closes } = alignCloses([...syms, bench].map(getBars));
    const n = Math.min(dates.length, 253);
    if (n < 40) return null;
    const cs = closes.map((c) => c.slice(-n)), ds = dates.slice(-n), rets = cs.map(simpleReturns);
    const values = port.positions.map((p) => p.sh * quote(p.sym).last);
    return portfolioRisk({ syms, values, R: rets.slice(0, -1), bench: rets[rets.length - 1], dates: ds, rf: riskFree() });
  }, [JSON.stringify(port.positions), bench, Math.floor(tick / 10)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!R) return <Empty msg="RISK needs at least one position with 40+ common trading days. Add positions with PORT BUY." />;
  const V = R.value, money = (x) => '$' + fx(x * V, 0);
  // Look-through: an ETF's weight is spread across the sectors it holds (from its Yahoo profile).
  const sectors = {}, assets = {};
  let lookThrough = false;
  R.holdings.forEach((h) => {
    const p = getProfile(h.sym), f = p && p.fund, ac = assetClass(h.sym);
    assets[ac] = (assets[ac] || 0) + h.weight;
    if (f && f.sectors && f.sectors.length) {
      const tot = f.sectors.reduce((a, x) => a + x.w, 0);
      f.sectors.forEach((x) => { const k = gicsName(x.k); sectors[k] = (sectors[k] || 0) + (h.weight * x.w) / tot; });
      lookThrough = true;
    } else {
      const s = (uniEntry(h.sym) || {}).sector || (ETF_INFO[h.sym] ? ETF_INFO[h.sym].what : getMeta(h.sym).type);
      sectors[s] = (sectors[s] || 0) + h.weight;
    }
  });
  const shocks = [-0.05, -0.1, -0.2];
  EXP.view = () => ({ name: 'RISK', header: ['ticker', 'weight', 'ann_vol', 'beta', 'risk_contribution', 'corr_to_portfolio'], rows: R.holdings.map((h) => [h.sym, h.weight, h.vol, h.beta, h.contrib, h.corr]) });
  const stat = (l, v, c, tip) => <div className="stat" title={tip}><span>{l}</span><b className={c || 'w'}>{v}</b></div>;
  return (
    <div>
      <Head title="PORTFOLIO RISK" right={<span className="mut">RISK &lt;BENCH&gt; to change benchmark</span>}><span className="mut">{R.n} daily returns · benchmark {bench} · current market values</span></Head>
      <div className="stats">
        {stat('VALUE', '$' + fx(V, 0))}{stat('BETA', R.beta.toFixed(2), 'w', `Sensitivity to ${bench}`)}{stat('VOLATILITY', frac(R.vol))}
        {stat('TRACKING ERROR', frac(R.te), 'w', `Volatility of returns minus ${bench}`)}{stat('SHARPE', R.sharpe == null ? '—' : R.sharpe.toFixed(2), 'w', 'Excess over the 3M Treasury yield')}
        {stat('1Y RETURN', `${fpct(R.ret * 100, 1)} vs ${fpct(R.benchRet * 100, 1)}`, cls(R.ret - R.benchRet))}{stat('MAX DRAWDOWN', frac(R.mdd), 'neg')}
        {stat('AVG CORRELATION', R.avgCorr == null ? '—' : R.avgCorr.toFixed(2), 'w', 'Average pairwise correlation between holdings')}
      </div>
      <div className="split2">
        <div className="tsc"><table className="t">
          <thead><tr><th className="l">1-DAY LOSS MEASURES</th><th>% OF VALUE</th><th>$</th></tr></thead>
          <tbody>
            <tr><td className="l">VaR 95% (historical)</td><td className="neg">{frac(R.var95, 2)}</td><td className="neg">{money(R.var95)}</td></tr>
            <tr><td className="l">VaR 99% (historical)</td><td className="neg">{frac(R.var99, 2)}</td><td className="neg">{money(R.var99)}</td></tr>
            <tr><td className="l">VaR 95% (parametric)</td><td className="neg">{frac(R.pvar95, 2)}</td><td className="neg">{money(R.pvar95)}</td></tr>
            <tr><td className="l">CVaR 95% (expected shortfall)</td><td className="neg">{frac(R.cvar95, 2)}</td><td className="neg">{money(R.cvar95)}</td></tr>
          </tbody>
        </table></div>
        <div className="tsc"><table className="t">
          <thead><tr><th className="l">SCENARIO</th><th>PORTFOLIO</th><th>$</th></tr></thead>
          <tbody>
            {shocks.map((s) => <tr key={s}><td className="l">{bench} {(s * 100).toFixed(0)}% (beta-implied)</td><td className="neg">{fpct(R.beta * s * 100, 1)}</td><td className="neg">{'$' + fx(R.beta * s * V, 0)}</td></tr>)}
            <tr><td className="l">Worst day in sample ({R.worstDay.date})</td><td className="neg">{fpct(R.worstDay.ret * 100, 2)}</td><td className="neg">{money(R.worstDay.ret)}</td></tr>
            <tr><td className="l">Worst 5 days (to {R.worst5.end})</td><td className="neg">{fpct(R.worst5.ret * 100, 2)}</td><td className="neg">{money(R.worst5.ret)}</td></tr>
          </tbody>
        </table></div>
      </div>
      <div className="tsc"><table className="t">
        <thead><tr><th className="l">HOLDING</th><th>WEIGHT</th><th>ANN. VOL</th><th>BETA</th><th>RISK CONTRIBUTION</th><th className="l" /><th>RISK / WEIGHT</th><th>CORR TO PORTFOLIO</th></tr></thead>
        <tbody>{R.holdings.slice().sort((a, b) => b.contrib - a.contrib).map((h) => (
          <tr key={h.sym} className="click" onClick={() => onPick(h.sym)}>
            <td className="l amb">{h.sym}</td><td>{frac(h.weight)}</td><td>{frac(h.vol)}</td><td>{h.beta.toFixed(2)}</td>
            <td className="b">{frac(h.contrib)}</td><td className="l"><Bar v={h.contrib} max={Math.max(...R.holdings.map((x) => Math.abs(x.contrib)))} w={120} /></td>
            <td className={h.contrib / h.weight > 1.15 ? 'neg' : h.contrib / h.weight < 0.85 ? 'pos' : ''}>{(h.contrib / h.weight).toFixed(2)}x</td><td>{h.corr.toFixed(2)}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <div className="split2">
        <div><div className="kvh" style={{ margin: '6px' }}>EXPOSURE BY ASSET CLASS</div>
          <div className="tsc"><table className="t"><tbody>{Object.entries(assets).sort((a, b) => b[1] - a[1]).map(([s, w]) => <tr key={s}><td className="l">{s}</td><td>{frac(w)}</td><td className="l"><Bar v={w} max={1} w={140} one /></td></tr>)}</tbody></table></div></div>
        <div><div className="kvh" style={{ margin: '6px' }}>EXPOSURE BY SECTOR{lookThrough ? ' (looking through ETFs)' : ''}</div>
          <div className="tsc"><table className="t"><tbody>{Object.entries(sectors).sort((a, b) => b[1] - a[1]).map(([s, w]) => <tr key={s}><td className="l">{s}</td><td>{frac(w)}</td><td className="l"><Bar v={w} max={1} w={140} one /></td></tr>)}</tbody></table></div></div>
      </div>
      <Note>Risk contribution splits portfolio volatility across holdings (Euler decomposition; sums to 100%). RISK / WEIGHT above 1 means a holding adds more risk than its weight suggests. Historical figures use the last year of daily returns and assume today's weights throughout.</Note>
    </div>
  );
}
