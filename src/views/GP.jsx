// Security > CHART tab: price chart with indicators.
import React, { useMemo, useCallback, useEffect, useState } from 'react';
import { getBars, getMeta, quote, dps, isLive, isSimSym, api, S, windowStart, simIntradaySeries, TFS } from '../lib/data.js';
import { sma, bollinger, rsi, macd, alignCloses, simpleReturns, std, mean, pearson, beta, maxDrawdown } from '../lib/analytics.js';
import { fx, fsg, fpct, cls } from '../lib/format.js';
import { drawPrice, drawLines, C } from '../lib/charts.js';
import { Canvas, Head, Seg, Empty, usePan, useFullHistory, TOUCH } from '../ui.jsx';
import { fullBars, fullEvents } from '../lib/funds.js';
import { EXP } from '../lib/exporter.js';

/** Indicators are computed on the full history, then sliced to the window, so the first bars aren't warm-up artefacts. */
function dailySeries(all0, tf, pan = 0) {
  const len = all0.length - windowStart(all0, tf), end = Math.max(len, all0.length - pan);
  // indicators see everything up to the window's end, so a panned window is computed the same way
  const all = all0.slice(0, end), c = all.map((b) => b.c), st = end - len;
  const s50 = sma(c, 50), s200 = sma(c, 200), bb = bollinger(c, 20, 2), r = rsi(c, 14), m = macd(c);
  const cut = (a) => a.slice(st);
  return { bars: all.slice(st), prevClose: st > 0 ? all[st - 1].c : null,
    ind: { s50: cut(s50), s200: cut(s200), bb: { up: cut(bb.up), mid: cut(bb.mid), lo: cut(bb.lo) }, rsi: cut(r), macd: { line: cut(m.line), signal: cut(m.signal), hist: cut(m.hist) } } };
}
/** Intraday bars from..to (indexes into all). Indicators use the bars before the window too. */
function intraSeries(all, from = 0, to = all.length) {
  const bars = all.slice(0, to), c = bars.map((b) => b.c), r = rsi(c, 14), m = macd(c), bb = bollinger(c, 20, 2);
  const cut = (a) => a.slice(from);
  return { bars: bars.slice(from), prevClose: from > 0 ? all[from - 1].c : null,
    ind: { s50: null, s200: null, bb: { up: cut(bb.up), mid: cut(bb.mid), lo: cut(bb.lo) }, rsi: cut(r), macd: { line: cut(m.line), signal: cut(m.signal), hist: cut(m.hist) } } };
}
/** First index in bars whose date is on or after d (bars sorted by t). */
function firstOnOrAfter(bars, d) {
  let lo = 0, hi = bars.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].t.slice(0, 10) < d) lo = m + 1; else hi = m; }
  return lo;
}
/**
 * Chart markers for dividends, splits and earnings inside the visible window. Each earnings marker
 * carries the stock's reaction: the next session's move for releases after the close, otherwise the
 * same session's move, both measured from the prior close.
 */
function eventMarks(all, win, ev, earn) {
  if (!win.length) return [];
  const t0 = win[0].t.slice(0, 10), t1 = win[win.length - 1].t.slice(0, 10), out = [];
  const add = (d, o) => { if (d >= t0 && d <= t1) out.push({ i: firstOnOrAfter(win, d), d, ...o }); };
  const divs = (ev && ev.div) || [];
  divs.forEach((x, n) => {
    // payments in the 350 days up to this one = payments a year (a slightly short window so a quarterly payer counts 4, not 5)
    const yrAgo = new Date(Date.parse(x.t) - 350 * 864e5).toISOString().slice(0, 10), per = divs.filter((y) => y.t > yrAgo && y.t <= x.t).length;
    const k = firstOnOrAfter(all, x.t), px = k < all.length ? all[Math.max(0, k - 1)].c : null;
    add(x.t, { k: 'D', amt: x.amt, prev: n ? divs[n - 1].amt : null, yld: px ? (x.amt * per) / px : null, per });
  });
  for (const x of (ev && ev.split) || []) add(x.t, { k: 'S', num: x.num, den: x.den });
  for (const e of (earn && earn.events) || []) {
    const k = firstOnOrAfter(all, e.date), on = k < all.length && all[k].t.slice(0, 10) === e.date;
    const j = e.time === 'AMC' && on ? k + 1 : k;
    const move = j > 0 && j < all.length ? all[j].c / all[j - 1].c - 1 : null;
    add(e.date, { k: 'E', ...e, move, moveDay: j < all.length ? all[j].t.slice(0, 10) : null, sameDay: j === k });
  }
  return out;
}
/** Index of the first bar of each session (calendar date) in a list of intraday bars. */
function sessionStarts(bars) {
  const out = [];
  bars.forEach((b, i) => { if (!i || b.t.slice(0, 10) !== bars[i - 1].t.slice(0, 10)) out.push(i); });
  return out;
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
  // earnings release dates (SEC 8-K filings) with Yahoo's EPS history, for the chart markers
  const [earn, setEarn] = useState(null);
  const isEq = getMeta(sym).type === 'EQUITY';
  useEffect(() => {
    if (!isLive() || !isEq || isSimSym(sym)) return undefined;
    let on = true;
    api(`/api/earnings?sym=${encodeURIComponent(sym)}`, 60000).then((j) => on && setEarn({ sym, ...j })).catch(() => on && setEarn({ sym, events: [] }));
    return () => { on = false; };
  }, [sym, isEq]);
  const earnOk = earn && earn.sym === sym ? earn : null;
  // MAX: the full history since inception, fetched the first time MAX is picked for a symbol
  const full = tf === 'MAX', fh = useFullHistory(sym, full), src = full ? fullBars(sym) : getBars(sym);

  // scroll sideways to move the window back in time: by bars on daily charts (periods shorter
  // than MAX), by whole sessions on live 1D/5D charts (the server keeps about 60 sessions)
  const ibOk = liveIntra && ib && ib.key === sym + tf && ib.bars.length > 1;
  const starts = useMemo(() => (ibOk ? sessionStarts(ib.bars) : []), [ibOk, ib]); // eslint-disable-line react-hooks/exhaustive-deps
  let nAll = 0, nWin = 0;
  if (intra) { if (ibOk) { nAll = starts.length; nWin = Math.min(nAll, tf === '1D' ? 1 : 5); } }
  else { nAll = src.length; nWin = nAll ? nAll - windowStart(src, tf) : 0; }
  // one chart-width of scrolling moves a whole window, except 1D where it moves three sessions
  const { pan, onPan, reset } = usePan(nWin, nAll, sym + '|' + tf, intra && tf === '1D' ? 3 : nWin);
  const D = useMemo(() => {
    let d;
    if (liveIntra) {
      if (!ibOk) return null;
      const e = Math.max(nWin, starts.length - pan), st = e - nWin;
      d = intraSeries(ib.bars, starts[st], e < starts.length ? starts[e] : ib.bars.length);
    } else if (intra) d = intraSeries(simIntradaySeries(sym, tf));
    else { d = dailySeries(src, tf, pan); d.marks = eventMarks(src, d.bars, full ? fullEvents(sym) : S.events[sym], earnOk); }
    return { ...d, dp: dps(sym), tf, intra };
  }, [sym, tf, tick, ib, liveIntra, pan, starts, nWin, earnOk, src]); // eslint-disable-line react-hooks/exhaustive-deps
  const draw = useCallback((ctx, W, H, hv) => {
    if (D) drawPrice(ctx, W, H, hv, D, { ...opt, sma: opt.sma && !intra, ev: opt.ev !== false && !intra });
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
        <button className={'btn' + (opt.ev !== false && !intra ? ' on' : '')} disabled={intra} onClick={() => tog('ev', opt.ev === false)} title="Earnings (E), dividend (D) and split (S) markers along the bottom of the chart; hover one for details">EVENTS</button>
        <Seg opts={['VOL', 'RSI', 'MACD', 'NONE']} val={opt.lower} set={(v) => tog('lower', v)} title="Lower panel" />
      </>}>
        <span className={cls(pr)} title="Return over the chart's period">{fpct(pr)}</span>
        {full && D && !D.intra && D.bars.length > 1 && <span className="mut">SINCE <span className="amb">{D.bars[0].t.slice(0, 10)}</span></span>}
        {full && fh.loading && <span className="amb blink">LOADING FULL HISTORY…</span>}
        {full && fh.err && <span className="neg" title={fh.err}>FULL HISTORY UNAVAILABLE · SHOWING 10Y</span>}
        {pan > 0 && D && <><span className="amb">{intra ? [...new Set([D.bars[0].t.slice(0, 10), D.bars[D.bars.length - 1].t.slice(0, 10)])].join(' → ') : `${D.bars[0].t} → ${D.bars[D.bars.length - 1].t}`}</span><button className="btn" onClick={reset} title="Jump back to the latest data">LATEST ▶▶</button></>}
        {isSimSym(sym) && <span className="neg">[SIMULATED · NO LIVE DATA]</span>}
        {earnOk && earnOk.next && earnOk.next >= new Date().toISOString().slice(0, 10) && <span className="mut" title="Next expected earnings release (Yahoo Finance)">NEXT EARNINGS <span className="amb">{earnOk.next}</span></span>}
        {pan === 0 && (TOUCH
          ? <span className="mut" title="Tap for prices, drag one finger to measure, drag two fingers sideways to move back and forward in time.">DRAG TO MEASURE · 2 FINGERS ⇆ TO PAN</span>
          : <span className="mut" title="Click and drag across the chart to measure the change between two dates. Scroll sideways (or Shift + wheel) to move back and forward in time.">DRAG TO MEASURE · SCROLL ⇆ TO PAN</span>)}
      </Head>
      <Canvas draw={draw} onPan={onPan} />
    </div>
  );
}
