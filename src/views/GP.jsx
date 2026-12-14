// Security > CHART tab: price chart with indicators.
import React, { useMemo, useCallback, useEffect, useState } from 'react';
import { getBars, getMeta, quote, dps, isLive, isSimSym, api, S, windowStart, simIntradaySeries, TFS } from '../lib/data.js';
import { sma, bollinger, rsi, macd, alignCloses, simpleReturns, std, mean, pearson, beta, maxDrawdown } from '../lib/analytics.js';
import { fx, fsg, fpct, cls } from '../lib/format.js';
import { drawPrice, drawLines, C } from '../lib/charts.js';
import { Canvas, Head, Seg, Empty } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';

/** Indicators are computed on the full history, then sliced to the window, so the first bars aren't warm-up artefacts. */
function dailySeries(sym, tf) {
  const all = getBars(sym), c = all.map((b) => b.c), st = windowStart(all, tf);
  const s50 = sma(c, 50), s200 = sma(c, 200), bb = bollinger(c, 20, 2), r = rsi(c, 14), m = macd(c);
  const cut = (a) => a.slice(st);
  return { bars: all.slice(st), prevClose: st > 0 ? all[st - 1].c : null,
    ind: { s50: cut(s50), s200: cut(s200), bb: { up: cut(bb.up), mid: cut(bb.mid), lo: cut(bb.lo) }, rsi: cut(r), macd: { line: cut(m.line), signal: cut(m.signal), hist: cut(m.hist) } } };
}
function intraSeries(bars) {
  const c = bars.map((b) => b.c), r = rsi(c, 14), m = macd(c), bb = bollinger(c, 20, 2);
  return { bars, ind: { s50: null, s200: null, bb, rsi: r, macd: m } };
}

export function GPView({ syms, tf, onTf, tick, opt, setOpt }) {
  return <Single sym={syms[0]} tf={tf} onTf={onTf} tick={tick} opt={opt} setOpt={setOpt} />;
}

function Single({ sym, tf, onTf, tick, opt, setOpt }) {
  const intra = tf === '1D' || tf === '5D', liveIntra = isLive() && intra && !S.csv.has(sym) && !isSimSym(sym);
  const [ib, setIb] = useState(null), [ie, setIe] = useState(null), bucket = Math.floor(tick / 3);
  useEffect(() => {
    if (!liveIntra) return;
    let on = true;
    setIe(null);
    api(`/api/intraday?sym=${encodeURIComponent(sym)}&tf=${tf}`).then((j) => on && setIb({ key: sym + tf, bars: j.bars || [] })).catch((e) => on && setIe(e.message));
    return () => { on = false; };
  }, [sym, tf, bucket, liveIntra]);
  const D = useMemo(() => {
    let d;
    if (liveIntra) { if (!ib || ib.key !== sym + tf || ib.bars.length < 2) return null; d = intraSeries(ib.bars); }
    else if (intra) d = intraSeries(simIntradaySeries(sym, tf));
    else d = dailySeries(sym, tf);
    return { ...d, dp: dps(sym), tf, intra };
  }, [sym, tf, tick, ib, liveIntra]); // eslint-disable-line react-hooks/exhaustive-deps
  const draw = useCallback((ctx, W, H, hv) => {
    if (D) drawPrice(ctx, W, H, hv, D, { ...opt, sma: opt.sma && !intra });
    else { ctx.fillStyle = C.gray; ctx.textAlign = 'left'; ctx.fillText(ie ? 'INTRADAY UNAVAILABLE: ' + ie : 'LOADING INTRADAY…', 12, 16); }
  }, [D, opt, ie, intra]);
  EXP.view = D && (() => ({ name: `GP_${sym}_${tf}`, header: ['time', 'open', 'high', 'low', 'close', 'volume'], rows: D.bars.map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]) }));

  const m = getMeta(sym), q = quote(sym), dp = dps(sym);
  const pr = D && D.bars.length > 1 ? (D.bars[D.bars.length - 1].c / (D.prevClose ?? D.bars[0].o) - 1) * 100 : null;
  const tog = (k, v) => setOpt((o) => ({ ...o, [k]: v ?? !o[k] }));
  return (
    <div className="fill">
      <Head title={tf} right={<>
        <Seg opts={TFS} val={tf} set={onTf} />
        <span className="vsep" />
        <Seg opts={[['AUTO', 'AUTO'], ['CANDLE', 'CNDL'], ['LINE', 'LINE']]} val={opt.style} set={(v) => tog('style', v)} title="Chart style" />
        <button className={'btn' + (opt.sma && !intra ? ' on' : '')} disabled={intra} onClick={() => tog('sma')} title="50 and 200-day simple moving averages (daily charts)"><i className="sw" style={{ background: C.s50 }} />SMA</button>
        <button className={'btn' + (opt.bb ? ' on' : '')} onClick={() => tog('bb')} title="Bollinger bands, 20 periods, 2 standard deviations">BOLL</button>
        <button className={'btn' + (opt.log ? ' on' : '')} onClick={() => tog('log')} title="Logarithmic price scale">LOG</button>
        <Seg opts={['VOL', 'RSI', 'MACD', 'NONE']} val={opt.lower} set={(v) => tog('lower', v)} title="Lower panel" />
      </>}>
        <span className={cls(pr)} title="Return over the chart's period">{fpct(pr)}</span>
        {isSimSym(sym) && <span className="neg">[SIMULATED · NO LIVE DATA]</span>}
      </Head>
      <Canvas draw={draw} />
    </div>
  );
}
