// Security > BACKTEST tab: a simple long/flat strategy vs buy-and-hold.
import React, { useMemo, useCallback } from 'react';
import { backtest, STRATS } from '../lib/analytics.js';
import { getBars, isSimSym, S } from '../lib/data.js';
import { fx, fpct, cls } from '../lib/format.js';
import { drawLines, C } from '../lib/charts.js';
import { Canvas, Empty, Seg, useFullHistory } from '../ui.jsx';
import { fullBars } from '../lib/funds.js';
import { EXP } from '../lib/exporter.js';

const COST = 0.0005;
const ROWS = [
  ['TOTAL RETURN', 'tot', fpct, 1, 'hi'], ['CAGR', 'cagr', fpct, 1, 'hi'], ['VOLATILITY', 'vol', (x) => x.toFixed(2) + '%', 0, 'lo'],
  ['SHARPE', 'sharpe', (x) => x.toFixed(2), 1, 'hi'], ['SORTINO', 'sortino', (x) => x.toFixed(2), 1, 'hi'],
  ['MAX DRAWDOWN', 'mdd', (x) => x.toFixed(2) + '%', 1, 'hi'], ['CALMAR', 'calmar', (x) => x.toFixed(2), 1, 'hi'],
  ['VAR 95% (1D)', 'var95', (x) => x.toFixed(2) + '%', 0, 'lo'], ['CVAR 95% (1D)', 'cvar95', (x) => x.toFixed(2) + '%', 0, 'lo'],
  ['WIN RATE', 'win', (x) => (x == null ? '—' : x.toFixed(1) + '%'), 0, null], ['TRADES', 'trades', String, 0, null],
  ['TIME IN MARKET', 'exposure', (x) => x.toFixed(0) + '%', 0, null], ['$10K BECOMES', 'end', (x) => '$' + fx(x, 0), 1, 'hi'],
];

export function BacktestPane({ bt, setBt, mode, setMode, tick }) {
  const k = Math.floor(tick / 6);
  // MAX runs the strategy over the full history since inception (fetched on first use)
  const full = bt.range === 'MAX', fh = useFullHistory(bt.sym, full), bars = full ? fullBars(bt.sym) : getBars(bt.sym);
  const R = useMemo(() => { try { return backtest(bars, bt.strat, bt.params, COST); } catch { return null; } }, [bt.sym, bt.strat, JSON.stringify(bt.params), k, bars]); // eslint-disable-line react-hooks/exhaustive-deps
  const draw = useCallback((ctx, W, H, hv) => {
    if (!R) return;
    const dd = mode === 'DD';
    drawLines(ctx, W, H, hv, {
      x: R.dates, zero: true, yFmt: (v) => v.toFixed(Math.abs(v) < 10 ? 1 : 0) + '%', title: dd ? 'DRAWDOWN FROM PEAK' : 'CUMULATIVE RETURN',
      series: [
        { name: 'B&H', color: dd ? C.dn : C.white, v: dd ? R.B.dd : R.cumB, width: 1, fill: dd ? 'rgba(255,43,43,.15)' : null },
        { name: 'STRAT', color: C.amber, v: dd ? R.S.dd : R.cumS, width: 1.5 },
      ],
    });
  }, [R, mode]);

  EXP.view = R && (() => ({
    name: `BT_${bt.sym}_${bt.strat}`, header: ['date', 'strategy_cum_pct', 'buyhold_cum_pct', 'position'],
    rows: R.dates.map((d, i) => [d, R.cumS[i].toFixed(4), R.cumB[i].toFixed(4), R.pos[i]]),
  }));

  const pstr = STRATS[bt.strat].params.map(([p]) => bt.params[p]).join(' / ');
  const head = (
    <div className="sub">
      <span className="amb b">{bt.sym}</span>
      <Seg opts={Object.keys(STRATS)} val={bt.strat} set={(s) => setBt((b) => ({ ...b, strat: s, params: Object.fromEntries(STRATS[s].params) }))} />
      <span className="mut" title={STRATS[bt.strat].desc(bt.params)}>{STRATS[bt.strat].desc(bt.params)}</span>
      <span className="sp" />
      {full && fh.loading && <span className="amb blink">LOADING FULL HISTORY…</span>}
      {full && fh.err && <span className="neg" title={fh.err}>FULL HISTORY UNAVAILABLE · USING 10Y</span>}
      {R && <span className="mut">{R.from} → {R.to}</span>}
      <Seg opts={[['10Y', '10Y'], ['MAX', 'MAX']]} val={full ? 'MAX' : '10Y'} set={(r) => setBt((b) => ({ ...b, range: r }))} title="History to test over: the last 10 years, or everything since the first trading day" />
      <Seg opts={[['EQ', 'RETURN'], ['DD', 'DRAWDOWN']]} val={mode} set={setMode} />
    </div>
  );
  if (!R) return <div className="fill">{head}<Empty msg={`Not enough history for ${bt.strat} (${pstr}) on ${bt.sym}.`} /></div>;
  return (
    <div className="fill">
      {head}
      <div className="bt">
        <div className="btl">
          <div className="tsc"><table className="t">
            <thead><tr><th className="l">METRIC</th><th>STRATEGY</th><th>BUY & HOLD</th></tr></thead>
            <tbody>
              {ROWS.map(([l, key, f, sg, dir]) => {
                const a = R.S[key], b = R.B[key];
                const aw = dir && a != null && b != null && (dir === 'hi' ? a > b : a < b), bw = dir && a != null && b != null && (dir === 'hi' ? b > a : b < a);
                return <tr key={l}><td className="l dimc">{l}</td><td className={(sg ? cls(a) : 'w') + (aw ? ' b' : '')}>{aw ? '▸ ' : ''}{f(a)}</td><td className={(sg ? cls(b) : 'w') + (bw ? ' b' : '')}>{bw ? '▸ ' : ''}{f(b)}</td></tr>;
              })}
              <tr><td className="l dimc">SIGNAL TODAY</td><td className={'b ' + (R.S.signal === 'BUY' || R.S.signal === 'LONG' ? 'pos' : 'neg')}>{R.S.signal}</td><td className="pos b">LONG</td></tr>
              <tr><td className="l dimc">STATE</td><td colSpan={2} className="amb">{R.state}</td></tr>
            </tbody>
          </table></div>
          <div className="note">
            Long/flat. Signal at the close, position from the next bar (no look-ahead). {COST * 1e4}bp per trade. rf = 0.
            {' '}{R.adjusted ? 'Dividend-adjusted (total return).' : 'Price return (no dividend data).'}
            {isSimSym(bt.sym) || S.mode === 'SIM' ? ' Simulated prices.' : ''}
          </div>
        </div>
        <div className="btr">
          <Canvas draw={draw} />
        </div>
      </div>
    </div>
  );
}
