// Shared UI building blocks.
import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { S } from './lib/data.js';
import { ensureMax } from './lib/funds.js';

/**
 * Loads a symbol's full daily history (since inception) when `want` is true, for the MAX range.
 * `ready` once it's loaded; until then views fall back to the regular 10-year series.
 */
export function useFullHistory(sym, want) {
  const [st, setSt] = useState({});
  useEffect(() => {
    if (!want || S.maxBars[sym]) return undefined;
    let on = true;
    setSt({ sym });
    ensureMax(sym).then(() => on && setSt({ sym, ok: true })).catch((e) => on && setSt({ sym, err: e.message }));
    return () => { on = false; };
  }, [sym, want]);
  const ready = !!S.maxBars[sym], err = st.sym === sym ? st.err || null : null;
  return { ready, err, loading: !!want && !ready && !err };
}

/** True on phones and tablets (a finger rather than a mouse), for touch-specific hints. */
export const TOUCH = typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

const MONO = '"SF Mono",Menlo,Consolas,"Liberation Mono","DejaVu Sans Mono",monospace';

/**
 * DPR-aware canvas that redraws on resize and on hover (crosshair).
 * Click and drag: hv.drag = { x0, x1 } while the button is held, so charts can show the change
 * between two points. Horizontal scrolling (trackpad, or Shift + mouse wheel) calls onPan(dx, width).
 * Touch: a tap shows the crosshair, a one-finger drag measures (and stays on screen after lifting),
 * a two-finger sideways drag pans; vertical swipes still scroll the page.
 */
/**
 * "Drag to measure / scroll to pan" hints are for people who haven't tried it yet: the first real
 * drag or pan on any chart hides them for good (remembered in this browser).
 */
const HINT_KEY = 'mt.chartHintSeen';
let hintSeen = (() => { try { return localStorage.getItem(HINT_KEY) === '1'; } catch { return false; } })();
const hintSubs = new Set();
function chartUsed() {
  if (hintSeen) return;
  hintSeen = true;
  try { localStorage.setItem(HINT_KEY, '1'); } catch { /* storage disabled */ }
  hintSubs.forEach((f) => f());
}
/** True once the user has dragged or panned a chart (then the how-to hints stay hidden). */
export function useChartHintSeen() {
  const [seen, setSeen] = useState(hintSeen);
  useEffect(() => { if (hintSeen) { setSeen(true); return undefined; } const f = () => setSeen(true); hintSubs.add(f); return () => hintSubs.delete(f); }, []);
  return seen;
}

export function Canvas({ draw, onClick, minH, onPan }) {
  const wrap = useRef(null), cv = useRef(null), hv = useRef(null), raf = useRef(0), dragged = useRef(false);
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
  const paintRef = useRef(paint); paintRef.current = paint;
  const repaint = () => { cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(() => paintRef.current()); };
  const at = (e) => { const r = cv.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const move = (e) => { const p = at(e), d = hv.current && hv.current.drag; hv.current = d ? { ...p, drag: { ...d, x1: p.x } } : p; repaint(); };
  const leave = () => { if (hv.current && hv.current.drag) return; hv.current = null; repaint(); };
  const down = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const p = at(e); dragged.current = false;
    hv.current = { ...p, drag: { x0: p.x, x1: p.x } };
    const mv = (ev) => {
      const q = at(ev), d = hv.current && hv.current.drag;
      if (!d) return;
      if (Math.abs(q.x - d.x0) > 3) { dragged.current = true; chartUsed(); }
      hv.current = { ...q, drag: { ...d, x1: q.x } }; repaint();
    };
    const up = (ev) => {
      window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up);
      const q = at(ev), r = cv.current && cv.current.getBoundingClientRect();
      const inside = r && q.x >= 0 && q.y >= 0 && q.x <= r.width && q.y <= r.height;
      hv.current = inside ? q : null; repaint();
    };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    repaint();
  };
  // wheel needs a non-passive listener so a horizontal swipe pans the chart instead of
  // triggering the browser's back/forward gesture
  const panRef = useRef(onPan); panRef.current = onPan;
  const wRef = useRef(sz.w); wRef.current = sz.w;
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const wheel = (e) => {
      if (!panRef.current) return;
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? wRef.current : 1;
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
      if (!dx) return;
      e.preventDefault();
      chartUsed();
      panRef.current(dx * k, wRef.current);
    };
    c.addEventListener('wheel', wheel, { passive: false });
    // touch: listeners are added directly so two-finger moves can be claimed (preventDefault)
    let mode = null, lastX = 0;
    const pt = (t) => { const r = c.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top }; };
    const midX = (ts) => (ts[0].clientX + ts[1].clientX) / 2;
    const tStart = (e) => {
      if (e.touches.length === 1) {
        const p = pt(e.touches[0]);
        mode = 'measure'; hv.current = { ...p, drag: { x0: p.x, x1: p.x } };
      } else if (e.touches.length === 2) {
        mode = panRef.current ? 'pan' : null; lastX = midX(e.touches);
        if (hv.current) hv.current = { x: hv.current.x, y: hv.current.y }; // drop a half-made measurement
      }
      repaint();
    };
    const tMove = (e) => {
      if (mode === 'measure' && e.touches.length === 1) {
        const q = pt(e.touches[0]), d = hv.current && hv.current.drag;
        if (d) { if (Math.abs(q.x - d.x0) > 3) chartUsed(); hv.current = { ...q, drag: { ...d, x1: q.x } }; repaint(); }
      } else if (mode === 'pan' && e.touches.length === 2) {
        e.preventDefault();
        chartUsed();
        const x = midX(e.touches);
        // the chart follows the fingers: dragging right moves back in time
        if (panRef.current) panRef.current(lastX - x, wRef.current);
        lastX = x;
      }
    };
    const tEnd = (e) => {
      if (e.touches.length) return;
      const d = hv.current && hv.current.drag;
      // a tap leaves the crosshair where the finger was; a drag leaves its measurement showing
      if (d && Math.abs(d.x1 - d.x0) <= 3) hv.current = { x: hv.current.x, y: hv.current.y };
      mode = null; repaint();
    };
    const tCancel = () => { mode = null; hv.current = null; repaint(); }; // the browser took over to scroll
    c.addEventListener('touchstart', tStart, { passive: true });
    c.addEventListener('touchmove', tMove, { passive: false });
    c.addEventListener('touchend', tEnd);
    c.addEventListener('touchcancel', tCancel);
    return () => {
      c.removeEventListener('wheel', wheel);
      c.removeEventListener('touchstart', tStart); c.removeEventListener('touchmove', tMove);
      c.removeEventListener('touchend', tEnd); c.removeEventListener('touchcancel', tCancel);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="cvhost" style={minH ? { minHeight: minH } : null}>
      <div ref={wrap} className="cvwrap">
        <canvas ref={cv} style={{ width: sz.w + 'px', height: sz.h + 'px', cursor: 'crosshair', touchAction: 'pan-y' }} onMouseMove={move} onMouseLeave={leave} onMouseDown={down}
          onClick={onClick && ((e) => { if (!dragged.current) onClick(e, hv.current); })} />
      </div>
    </div>
  );
}

/**
 * Horizontal panning for a chart that shows `len` of `total` points ending at the latest one.
 * Returns pan (points back from the latest), onPan for <Canvas>, and reset. A new resetKey
 * (another security or period) jumps back to the latest data. perWidth: how many points one
 * chart-width of scrolling moves (defaults to the window length).
 */
export function usePan(len, total, resetKey, perWidth = len, onEdge = null) {
  const [st, setSt] = useState({ key: resetKey, pan: 0 });
  const f = useRef(0);
  const max = Math.max(0, total - len);
  const pan = st.key === resetKey ? Math.min(st.pan, max) : 0;
  if (st.key !== resetKey) f.current = 0;
  const lim = useRef({}); lim.current = { len: perWidth, max, key: resetKey, onEdge };
  const onPan = useCallback((dx, w) => {
    const { len: L, max: M, key, onEdge: edge } = lim.current;
    if (w <= 0) return;
    // scrolling right moves forward in time (toward the latest data)
    const want = f.current - (dx * L) / w;
    if (want > M && edge) edge(); // trying to go further back than the data loaded: ask for more
    if (M <= 0) return;
    f.current = Math.max(0, Math.min(M, want));
    const p = Math.round(f.current);
    setSt((s) => (s.key === key && s.pan === p ? s : { key, pan: p }));
  }, []);
  const reset = useCallback(() => { f.current = 0; setSt({ key: lim.current.key, pan: 0 }); }, []);
  return { pan, onPan: max > 0 || onEdge ? onPan : undefined, reset };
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
  // the controls sit in .subr, which is layout-neutral on wide screens and one sideways-scrolling row on phones
  return <div className="sub"><span className="amb b">{title}</span>{children}<span className="sp" />{right && <span className="subr">{right}</span>}</div>;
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
  return <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" style={{ width: '100%', height: h, display: 'block' }}><polyline points={pts} fill="none" stroke={color || (up ? '#00E64D' : '#FF2B2B')} strokeWidth="1.2" vectorEffect="non-scaling-stroke" /></svg>;
}

/** Inline horizontal bar for tables; v in [-max, max]. */
export function Bar({ v, max, w = 80, one }) {
  if (v == null || !Number.isFinite(v) || !max) return <span className="hbar" style={{ width: w }} />;
  if (one) return <span className="hbar" style={{ width: w }}><i style={{ left: 0, width: Math.min(1, Math.max(0, v) / max) * w, background: 'var(--am)' }} /></span>;
  const f = Math.min(1, Math.abs(v) / max) * (w / 2);
  return (
    <span className="hbar" style={{ width: w }}>
      <i style={{ left: v >= 0 ? w / 2 : w / 2 - f, width: f, background: v >= 0 ? '#00E64D' : '#FF2B2B' }} />
      <b style={{ left: w / 2 }} />
    </span>
  );
}

/** Background color for a heatmap cell; v in [-1, 1]. */
export const heat = (v) => (!Number.isFinite(v) ? 'transparent' : v >= 0 ? `rgba(0,230,77,${(0.06 + 0.5 * Math.min(1, v)).toFixed(3)})` : `rgba(255,43,43,${(0.06 + 0.5 * Math.min(1, -v)).toFixed(3)})`);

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
    if (this.state.err) return <div className="empty"><span className="neg">This view hit an error: {String(this.state.err.message || this.state.err)}</span><br />Try another screen or reload the page. The rest of the terminal still works.</div>;
    return this.props.children;
  }
}
