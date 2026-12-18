// Markets > SECTORS and RATES tabs, and the VALUATION table used by Compare.
import React, { useState, useMemo, useCallback } from 'react';
import { getMeta, getBars, quote, priceStats, dps, valuation, betaVs, uniEntry, S, periodReturn, curveAt, curveIsReal, TENORS, sectorWeights, isLive } from '../lib/data.js';
import { alignCloses, logReturns, pearson, std, mean } from '../lib/analytics.js';
import { fx, fpct, frac, fbig, fmult, cls, fbp } from '../lib/format.js';
import { drawCurve, C } from '../lib/charts.js';
import { SECTOR_ETFS, CROSS_ASSET, FX_CCYS, BENCH } from '../lib/universe.js';
import { Canvas, Head, Seg, Note, Bar, heat, Empty } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';
import { analystSummary, RATING_LABEL } from '../lib/funds.js';

const median = (a) => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); if (!b.length) return null; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

// ---------------------------------------------------------------- RV
const RV_COLS = [
  ['mcap', 'MKT CAP', fbig, 'hi'], ['pe', 'P/E', fmult, 'lo'], ['evE', 'EV/EBITDA', fmult, 'lo'], ['ps', 'P/S', fmult, 'lo'],
  ['gm', 'GROSS M', (x) => frac(x), 'hi'], ['om', 'OP M', (x) => frac(x), 'hi'], ['nm', 'NET M', (x) => frac(x), 'hi'],
  ['roe', 'ROE', (x) => frac(x), 'hi'], ['g', 'REV G', (x) => (x == null ? '—' : fpct(x * 100, 1)), 'hi', 1],
  ['upside', 'TGT UPSIDE', (x) => (x == null ? '—' : fpct(x * 100, 1)), 'hi', 1], ['score', 'RATING', (x) => (x == null ? '—' : x.toFixed(1)), 'lo'],
  ['ytd', 'YTD', fpct, 'hi', 1], ['r1y', '1Y', fpct, 'hi', 1], ['rv', 'VOL 20D', (x) => (x == null ? '—' : x.toFixed(1) + '%'), 'lo'], ['beta', 'BETA', (x) => (x == null ? '—' : x.toFixed(2)), null],
];

export function RVView({ tickers, note, onPick, tick }) {
  const rows = tickers.map((s) => {
    const m = getMeta(s), q = quote(s), st = priceStats(getBars(s)), v = m.type === 'EQUITY' ? valuation(s, q.last) : null;
    const a = analystSummary(s);
    return { s, name: m.name, last: q.last, pct: q.pct, ...(v || {}), upside: a && a.upside, score: a && a.score, ytd: st.ytd, r1y: st.r1y, rv: st.rv, beta: betaVs(s) };
  });
  const best = {};
  for (const [k, , , dir] of RV_COLS) {
    if (!dir) continue;
    let bi = -1, bv = null;
    rows.forEach((r, i) => { const v = r[k]; if (v == null || !Number.isFinite(v) || ((k === 'pe' || k === 'evE' || k === 'ps') && v <= 0)) return; if (bv == null || (dir === 'hi' ? v > bv : v < bv)) { bv = v; bi = i; } });
    best[k] = bi;
  }
  EXP.view = () => ({ name: 'RV_' + tickers.join('_'), header: ['ticker', 'last', ...RV_COLS.map((c) => c[1])], rows: rows.map((r) => [r.s, r.last, ...RV_COLS.map((c) => r[c[0]])]) });
  return (
    <div>
      <Head title="RELATIVE VALUE"><span className="mut">{note}</span></Head>
      <div className="tsc"><table className="t">
        <thead><tr><th className="l">TICKER</th><th className="l">NAME</th><th>LAST</th><th>%CHG</th>{RV_COLS.map((c) => <th key={c[0]}>{c[1]}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.s} className="click" onClick={() => onPick(r.s)}>
              <td className="l amb">{r.s}</td><td className="l dim ell" style={{ maxWidth: 170 }}>{r.name}</td><td className="w">{fx(r.last, dps(r.s))}</td><td className={cls(r.pct)}>{fpct(r.pct)}</td>
              {RV_COLS.map(([k, , f, , sg]) => <td key={k} className={(best[k] === i && rows.length > 1 ? 'amb b ' : '') + (sg ? cls(r[k]) : '')}>{f(r[k])}</td>)}
            </tr>
          ))}
          <tr className="tot"><td className="l">MEDIAN</td><td /><td /><td />{RV_COLS.map(([k, , f]) => <td key={k}>{f(median(rows.map((r) => r[k])))}</td>)}</tr>
        </tbody>
      </table></div>
      <Note>Amber = best in column (lowest multiple, highest margin or return). TGT UPSIDE is the mean analyst price target vs the last price; RATING is the consensus on a 1 (strong buy) to 5 (strong sell) scale. Multiples use trailing-twelve-month results; margins and ROE likewise. Beta is 2 years of daily returns vs {BENCH}. Click a row to load it.</Note>
    </div>
  );
}

// ---------------------------------------------------------------- SECT
const PERIODS = ['1D', '1W', '1M', '3M', 'YTD', '1Y'];
export function SECTView({ onPick, tick }) {
  const [p, setP] = useState('1M');
  const sw = sectorWeights(), hasW = Object.keys(sw).length > 10;
  const bench = periodReturn(BENCH, p);
  const rows = SECTOR_ETFS.map(([sym, name]) => ({ sym, name, last: quote(sym).last, ret: periodReturn(sym, p), w: sw[name] }))
    .sort((a, b) => (b.ret ?? -1e9) - (a.ret ?? -1e9));
  const mx = Math.max(...rows.map((r) => Math.abs(r.ret || 0)), 0.01);
  const multi = PERIODS.map((q) => [q, Object.fromEntries(SECTOR_ETFS.map(([s]) => [s, periodReturn(s, q)]))]);
  EXP.view = () => ({ name: 'SECT_' + p, header: ['etf', 'sector', 'index_weight_pct', ...PERIODS], rows: SECTOR_ETFS.map(([s, n]) => [s, n, sw[n], ...multi.map(([, m]) => m[s])]) });
  return (
    <div>
      <Head title="S&P 500 SECTORS" right={<Seg opts={PERIODS} val={p} set={setP} />}><span className="mut">Select Sector SPDR ETFs · S&P 500 ({BENCH}) {fpct(bench)} over {p}</span></Head>
      <div className="tsc"><table className="t">
        <thead><tr><th className="l">SECTOR</th><th className="l">ETF</th>{hasW && <th>INDEX WEIGHT</th>}<th>LAST</th><th>{p} RETURN</th><th className="l" /><th>vs S&P 500</th>{PERIODS.filter((q) => q !== p).map((q) => <th key={q}>{q}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.sym} className="click" onClick={() => onPick(r.sym)}>
            <td className="l w">{r.name}</td><td className="l amb">{r.sym}</td>{hasW && <td>{r.w == null ? '—' : r.w.toFixed(1) + '%'}</td>}
            <td>{fx(r.last)}</td><td className={'b ' + cls(r.ret)}>{fpct(r.ret)}</td><td className="l"><Bar v={r.ret} max={mx} w={140} /></td>
            <td className={cls(r.ret - bench)}>{r.ret == null ? '—' : fpct(r.ret - bench) .replace('%', 'pp')}</td>
            {PERIODS.filter((q) => q !== p).map((q) => { const v = multi.find((x) => x[0] === q)[1][r.sym]; return <td key={q} className={cls(v)} style={{ background: heat((v || 0) / 15) }}>{fpct(v, 1)}</td>; })}
          </tr>
        ))}</tbody>
      </table></div>
      <Note>Price returns of the eleven Select Sector SPDR ETFs, which divide the S&P 500 by GICS sector.{hasW ? ` Index weights are summed from ${S.universe.source}${S.universe.asOf ? ' as of ' + S.universe.asOf : ''}.` : ''} Click a sector to chart it.</Note>
    </div>
  );
}

// ---------------------------------------------------------------- YCRV
export function YCRVView({ tick }) {
  if (!curveIsReal()) {
    return <Empty msg={S.curveErr ? `Treasury curve unavailable (${S.curveErr}). It's retried hourly.` : 'Loading the Treasury curve from home.treasury.gov…'} />;
  }
  return <YCRVBody tick={tick} />;
}

function YCRVBody({ tick }) {
  const cur = curveAt(0), d1 = curveAt(1), w1 = curveAt(5), m1 = curveAt(21), y1 = curveAt(252);
  const draw = useCallback((ctx, W, H, hv) => drawCurve(ctx, W, H, hv, TENORS, [
    { v: y1, c: C.gray, lbl: '1Y AGO', dash: [2, 3] }, { v: m1, c: C.white, lbl: '1M AGO', dash: [4, 3] }, { v: cur, c: C.amber, lbl: 'CURRENT', w: 2, dots: true },
  ]), [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const bp = (x) => Math.round(x * 100), sp = (c) => [bp(c[4] - c[2]), bp(c[4] - c[0]), bp(c[5] - c[3]), bp(2 * c[3] - c[2] - c[4]), bp(c[5] - c[2])];
  const S0 = sp(cur), S1 = sp(d1), SM = sp(m1), SY = sp(y1), names = ['2s10s', '3M–10Y', '5s30s', '2s5s10s fly', '2s30s'];
  const bpc = (v) => <span className={cls(v)}>{v > 0 ? '+' : ''}{v}</span>;
  EXP.view = () => ({ name: 'YCRV', header: ['tenor', 'yield', 'chg_1d_bp', 'chg_1w_bp', 'chg_1m_bp', 'chg_1y_bp'], rows: TENORS.map((t, k) => [t[0], cur[k], bp(cur[k] - d1[k]), bp(cur[k] - w1[k]), bp(cur[k] - m1[k]), bp(cur[k] - y1[k])]) });
  return (
    <div className="fill">
      <Head title="U.S. TREASURY CURVE" right={cur[0] > cur[4] ? <span className="neg">3M–10Y INVERTED</span> : <span className="pos">3M–10Y POSITIVE</span>}>
        <span className="mut">{`par yields, end of day, as of ${S.curve.dates[S.curve.dates.length - 1]} · home.treasury.gov${S.curve.stale ? ' · STALE COPY' : ''}`}</span>
      </Head>
      <div className="row2" style={{ flex: 1, minHeight: 0 }}>
        <div className="scroll">
          <div className="tsc"><table className="t">
            <thead><tr><th className="l">TENOR</th><th>YIELD %</th><th>1D bp</th><th>1W bp</th><th>1M bp</th><th>1Y bp</th></tr></thead>
            <tbody>{TENORS.map((t, k) => <tr key={t[0]}><td className="l amb">{t[0]}</td><td className="w b">{cur[k].toFixed(3)}</td><td>{bpc(bp(cur[k] - d1[k]))}</td><td>{bpc(bp(cur[k] - w1[k]))}</td><td>{bpc(bp(cur[k] - m1[k]))}</td><td>{bpc(bp(cur[k] - y1[k]))}</td></tr>)}</tbody>
          </table></div>
          <div className="tsc"><table className="t" style={{ marginTop: 8 }}>
            <thead><tr><th className="l">SPREAD</th><th>NOW bp</th><th>1D</th><th>1M</th><th>1Y</th></tr></thead>
            <tbody>{names.map((n, i) => <tr key={n}><td className="l amb">{n}</td><td className={'b ' + cls(S0[i])}>{S0[i]}</td><td>{bpc(S0[i] - S1[i])}</td><td>{bpc(S0[i] - SM[i])}</td><td>{bpc(S0[i] - SY[i])}</td></tr>)}</tbody>
          </table></div>
          <Note>Curve inversions (short rates above long) have historically preceded U.S. recessions, with long and variable lags.</Note>
        </div>
        <Canvas draw={draw} />
      </div>
    </div>
  );
}

export { Empty };
