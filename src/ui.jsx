// Shared UI building blocks.
import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';

const MONO = '"SF Mono",Menlo,Consolas,"Liberation Mono","DejaVu Sans Mono",monospace';

/** DPR-aware canvas that redraws on resize and on hover (crosshair). */
export function Canvas({ draw, onClick, minH }) {
  const wrap = useRef(null), cv = useRef(null), hv = useRef(null), raf = useRef(0);
  const [sz, setSz] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = wrap.current;
    const upd = () => { const r = el.getBoundingClientRect(); const w = Math.floor(r.width), h = Math.floor(r.height); setSz((s) => (s.w === w && s.h === h ? s : { w, h })); };
    upd();
    const ro = new ResizeObserver(upd); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const paint = useCallback(() => {
    const c = cv.current;
    if (!c || sz.w < 20 || sz.h < 20) return;
    const dpr = window.devicePixelRatio || 1, W = Math.round(sz.w * dpr), H = Math.round(sz.h * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, sz.w, sz.h);
    ctx.font = '11px ' + MONO; ctx.textBaseline = 'middle'; ctx.lineWidth = 1; ctx.setLineDash([]);
    try { draw(ctx, sz.w, sz.h, hv.current); } catch (e) { console.error(e); }
  }, [draw, sz]);
  useEffect(() => { paint(); }, [paint]);
  const move = (e) => { const r = cv.current.getBoundingClientRect(); hv.current = { x: e.clientX - r.left, y: e.clientY - r.top }; cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(paint); };
  const leave = () => { hv.current = null; cancelAnimationFrame(raf.current); paint(); };
  return (
    <div className="cvhost" style={minH ? { minHeight: minH } : null}>
      <div ref={wrap} className="cvwrap">
        <canvas ref={cv} style={{ width: sz.w + 'px', height: sz.h + 'px' }} onMouseMove={move} onMouseLeave={leave} onClick={onClick && ((e) => onClick(e, hv.current))} />
      </div>
    </div>
  );
}

export function Pane({ n, title, ctx, right, act, onFocus, sub, cls, children }) {
  return (
    <section className={'pane' + (act ? ' act' : '') + (cls ? ' ' + cls : '')} onMouseDown={onFocus}>
      <div className="ph"><span className="pn">{n}</span><span className="pt">{title}</span>{ctx && <span className="pctx">{ctx}</span>}<span className="sp" />{right}</div>
      {sub}
      <div className="pb">{children}</div>
    </section>
  );
}

/** Header strip at the top of a view: title, context, controls on the right. */
export function Head({ title, children, right }) {
  return <div className="sub"><span className="amb b">{title}</span>{children}<span className="sp" />{right}</div>;
}

export function Seg({ opts, val, set, title }) {
  return (
    <span className="seg" title={title}>
      {opts.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return <button key={v} className={'btn' + (v === val ? ' on' : '')} onClick={() => set(v)}>{l}</button>; })}
    </span>
  );
}

export function KV({ title, rows }) {
  return (
    <div>
      <div className="kvh">{title}</div>
      {rows.filter(Boolean).map(([k, v, c, tip], i) => <div className="kvr" key={i} title={tip}><span>{k}</span><span className={c || ''}>{v}</span></div>)}
    </div>
  );
}

export const Empty = ({ msg, children }) => <div className="empty">{msg}{children}</div>;
export const Note = ({ children }) => <div className="note">{children}</div>;
export const Loading = ({ what }) => <div className="empty"><span className="blink">■</span> LOADING {what}…</div>;

export function Spark({ vals, h = 46, color }) {
  if (!vals || vals.length < 2) return null;
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi === lo) hi = lo + 1;
  const W = 300, pts = vals.map((v, i) => `${((i / (vals.length - 1)) * W).toFixed(1)},${(((hi - v) / (hi - lo)) * (h - 4) + 2).toFixed(1)}`).join(' ');
  const up = vals[vals.length - 1] >= vals[0];
  return <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" style={{ width: '100%', height: h, display: 'block' }}><polyline points={pts} fill="none" stroke={color || (up ? '#00FF00' : '#FF3333')} strokeWidth="1.2" vectorEffect="non-scaling-stroke" /></svg>;
}

/** Inline horizontal bar for tables; v in [-max, max]. */
export function Bar({ v, max, w = 80, one }) {
  if (v == null || !Number.isFinite(v) || !max) return <span className="hbar" style={{ width: w }} />;
  if (one) return <span className="hbar" style={{ width: w }}><i style={{ left: 0, width: Math.min(1, Math.max(0, v) / max) * w, background: 'var(--am)' }} /></span>;
  const f = Math.min(1, Math.abs(v) / max) * (w / 2);
  return (
    <span className="hbar" style={{ width: w }}>
      <i style={{ left: v >= 0 ? w / 2 : w / 2 - f, width: f, background: v >= 0 ? '#00FF00' : '#FF3333' }} />
      <b style={{ left: w / 2 }} />
    </span>
  );
}

/** Background color for a heatmap cell; v in [-1, 1]. */
export const heat = (v) => (!Number.isFinite(v) ? 'transparent' : v >= 0 ? `rgba(0,255,0,${(0.06 + 0.5 * Math.min(1, v)).toFixed(3)})` : `rgba(255,51,51,${(0.06 + 0.5 * Math.min(1, -v)).toFixed(3)})`);

/** Load something async with loading / error state; reloads when deps change. */
export function useAsync(fn, deps) {
  const [st, setSt] = useState({ loading: true, data: null, err: null });
  useEffect(() => {
    let on = true;
    setSt((s) => ({ ...s, loading: true, err: null }));
    Promise.resolve().then(fn).then((data) => on && setSt({ loading: false, data, err: null })).catch((e) => on && setSt({ loading: false, data: null, err: e.message || String(e) }));
    return () => { on = false; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return st;
}

/** Keeps a failure in one view from taking down the whole terminal. */
export class ViewBoundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { console.error(err); }
  render() {
    if (this.state.err) return <div className="empty"><span className="neg">This view hit an error: {String(this.state.err.message || this.state.err)}</span><br />Try another function or REFRESH. The rest of the terminal still works.</div>;
    return this.props.children;
  }
}
