// Canvas renderers. Each takes (ctx, W, H, hover, data) and draws one frame.
import { fx, fbig, fpct, MON } from './format.js';

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export const C = {
  amber: '#FB8B1E', white: '#FFFFFF', gray: '#666666', up: '#31D86A', dn: '#FF433D', grid: '#161616', axis: '#333333',
  s50: '#33CCFF', s200: '#CC66FF', bb: '#8A8A8A', series: ['#FB8B1E', '#FFFFFF', '#33CCFF', '#CC66FF', '#FFD34D', '#66E0A3'],
};

export function niceTicks(lo, hi, n) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / Math.max(1, n), mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
  const st = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag, out = [];
  for (let v = Math.ceil(lo / st) * st; v <= hi + st * 1e-9; v += st) out.push(+v.toFixed(10));
  return out;
}

/** Hover readout box. lines: [[text, color], ...] */
export function drawBox(ctx, lines, x, y, alignRight) {
  ctx.textAlign = 'left';
  let w = 0;
  for (const [t] of lines) w = Math.max(w, ctx.measureText(t).width);
  w += 14;
  const h = lines.length * 14 + 8, bx = alignRight ? x - w : x;
  ctx.fillStyle = 'rgba(0,0,0,.92)'; ctx.fillRect(bx, y, w, h);
  ctx.strokeStyle = C.amber; ctx.strokeRect(bx + 0.5, y + 0.5, w - 1, h - 1);
  lines.forEach(([t, c], k) => { ctx.fillStyle = c; ctx.fillText(t, bx + 7, y + 11 + k * 14); });
}

function priceTag(ctx, x, y, w, text, bg, fg) {
  ctx.fillStyle = bg; ctx.fillRect(x, y - 8, w, 16);
  ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.fillText(text, x + 5, y);
}

function hline(ctx, x0, x1, y, color, dash) {
  ctx.strokeStyle = color; ctx.setLineDash(dash || []); ctx.beginPath();
  ctx.moveTo(x0, Math.round(y) + 0.5); ctx.lineTo(x1, Math.round(y) + 0.5); ctx.stroke(); ctx.setLineDash([]);
}

function polyline(ctx, xs, ys, color, width = 1.2, dash) {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash || []); ctx.beginPath();
  let on = false;
  for (let i = 0; i < xs.length; i++) {
    const y = ys[i];
    if (y == null || !Number.isFinite(y)) { on = false; continue; }
    if (!on) { ctx.moveTo(xs[i], y); on = true; } else ctx.lineTo(xs[i], y);
  }
  ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
}

// ---- click-and-drag measurement: everything outside the range is dimmed, the range edges get
// date pills on the time axis, and a summary label sits in the clearest spot above or below the data.
const fam = (ctx) => ctx.font.replace(/^.*?\d+px\s*/, '');
function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
}
/** Darken the plot outside [a, b] and mark the two edges. */
function dimOutside(ctx, a, b, x, y, w, h) {
  ctx.fillStyle = 'rgba(0,0,0,.6)';
  if (a > x) ctx.fillRect(x, y, a - x, h);
  if (b < x + w) ctx.fillRect(b, y, x + w - b, h);
  ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.beginPath();
  for (const e of [a, b]) { ctx.moveTo(Math.round(e) + 0.5, y); ctx.lineTo(Math.round(e) + 0.5, y + h); }
  ctx.stroke();
}
/** Small filled label on the time axis at x (covers the tick label underneath). */
function axisPill(ctx, x, y, text, lo, hi) {
  const w = ctx.measureText(text).width + 12, bx = clamp(x - w / 2, lo, hi - w);
  ctx.fillStyle = '#000'; ctx.fillRect(bx - 2, y - 9, w + 4, 18);
  ctx.fillStyle = '#2a2a2a'; rrect(ctx, bx, y - 8, w, 16, 3); ctx.fill();
  ctx.fillStyle = '#ddd'; ctx.textAlign = 'center'; ctx.fillText(text, bx + w / 2, y);
}
/** Dot with a black ring, so it reads on top of a line or candle. */
function dot(ctx, x, y, col, r = 3.5) {
  ctx.beginPath(); ctx.arc(x, y, r + 1.5, 0, Math.PI * 2); ctx.fillStyle = '#000'; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
}
/** Dashed level line at the start value across the range, and a solid arrow from that level to the end value. */
function deltaArrow(ctx, xa, xb, ya, yb, col) {
  ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.setLineDash([2, 3]); ctx.beginPath();
  ctx.moveTo(xa, Math.round(ya) + 0.5); ctx.lineTo(xb, Math.round(ya) + 0.5); ctx.stroke(); ctx.setLineDash([]);
  if (Math.abs(yb - ya) < 6) return;
  const dir = yb < ya ? -1 : 1, x = Math.round(xb) + 0.5;
  ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, ya); ctx.lineTo(x, yb - dir * 4); ctx.stroke(); ctx.lineWidth = 1;
  ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x, yb); ctx.lineTo(x - 4, yb - dir * 6); ctx.lineTo(x + 4, yb - dir * 6); ctx.closePath(); ctx.fill();
}
/**
 * Summary label: rows of [text, color, big?]. Centred over the range and placed in whichever band
 * (top or bottom of the plot) the data inside the range leaves free.
 */
function summary(ctx, rows, cx, top, bottom, lo, hi, dataTop, dataBot, accent) {
  const f = fam(ctx), big = 'bold 13px ' + f, small = '11px ' + f;
  let w = 0;
  for (const [t, , b] of rows) { ctx.font = b ? big : small; w = Math.max(w, ctx.measureText(t).width); }
  w += 20;
  const h = rows.reduce((a, r) => a + (r[2] ? 19 : 15), 0) + 10;
  const roomTop = dataTop - top, roomBot = bottom - dataBot;
  const y = roomTop >= h + 10 || roomTop >= roomBot ? top + 6 : bottom - h - 6;
  const x = clamp(cx - w / 2, lo + 4, hi - w - 4);
  ctx.fillStyle = 'rgba(8,8,8,.94)'; rrect(ctx, x, y, w, h, 4); ctx.fill();
  ctx.strokeStyle = accent; ctx.globalAlpha = 0.7; rrect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 4); ctx.stroke(); ctx.globalAlpha = 1;
  ctx.fillStyle = accent; ctx.fillRect(x + 1, y + 4, 2, h - 8);
  let yy = y + 5; ctx.textAlign = 'left';
  for (const [t, col, b] of rows) { const lh = b ? 19 : 15; ctx.font = b ? big : small; ctx.fillStyle = col; ctx.fillText(t, x + 11, yy + lh / 2 + 1); yy += lh; }
  ctx.font = small;
}

/** "91 days" / "2.3 years" between two date labels (YYYY-MM-DD…), or '' if they aren't dates. */
function spanText(t0, t1) {
  const a = Date.parse(String(t0).slice(0, 10)), b = Date.parse(String(t1).slice(0, 10));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return '';
  const d = Math.round((b - a) / 864e5);
  return d >= 730 ? `${(d / 365.25).toFixed(1)} years` : `${d} day${d === 1 ? '' : 's'}`;
}
/** Annualized rate for a ratio over a span of days (only for spans of a year or more). */
function annText(ratio, t0, t1) {
  const d = (Date.parse(String(t1).slice(0, 10)) - Date.parse(String(t0).slice(0, 10))) / 864e5;
  return d >= 365 && ratio > 0 ? `  ${fpct((ratio ** (365.25 / d) - 1) * 100)}/yr` : '';
}
/** The drag in progress, as ordered pixel positions, or null when there's no real drag. */
function dragOf(hv) {
  const d = hv && hv.drag;
  return d && Math.abs(d.x1 - d.x0) > 3 ? [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)] : null;
}

/** Date label for an x-axis tick. */
export function xLabel(t, span) {
  if (t.length > 10) return span === '5D' ? `${t.slice(5, 7)}/${t.slice(8, 10)} ${t.slice(11)}` : t.slice(11);
  const y = t.slice(2, 4), mo = MON[+t.slice(5, 7) - 1], d = t.slice(8, 10);
  return span === 'long' ? `${mo} '${y}` : `${mo} ${d}`;
}

/**
 * Price chart: candles or line, optional SMA50/200 and Bollinger bands, log scale, and a lower
 * panel with volume, RSI(14) or MACD(12,26,9).
 */
export function drawPrice(ctx, W, H, hv, D, o) {
  const { bars, ind, dp } = D, n = bars.length;
  if (n < 2) { ctx.fillStyle = C.gray; ctx.fillText('INSUFFICIENT DATA', 12, 16); return; }
  const padL = 4, padR = 74, padT = 6, axB = 18, tot = H - padT - axB;
  const lower = o.lower !== 'NONE' && (o.lower !== 'VOL' || bars.some((b) => b.v > 0)) ? o.lower : 'NONE';
  const pH = lower === 'NONE' ? tot : Math.floor(tot * 0.76), lT = padT + pH + 4, lH = tot - pH - 4;
  const over = [];
  if (o.sma && ind.s50) over.push([ind.s50, C.s50, 'SMA50'], [ind.s200, C.s200, 'SMA200']);
  if (o.bb && ind.bb) over.push([ind.bb.up, C.bb, 'BB UP', [3, 3]], [ind.bb.mid, C.bb, 'BB MID', [1, 3]], [ind.bb.lo, C.bb, 'BB LO', [3, 3]]);
  let lo = Infinity, hi = -Infinity;
  for (const b of bars) { lo = Math.min(lo, b.l); hi = Math.max(hi, b.h); }
  for (const [s] of over) for (const v of s) if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const log = o.log && lo > 0;
  const tf = (v) => (log ? Math.log(v) : v);
  let tl = tf(lo), th = tf(hi);
  const pd = (th - tl) * 0.06 || Math.abs(th) * 0.01 || 1;
  tl -= pd; th += pd;
  // event markers (earnings, dividends, splits) get their own strip at the bottom of the price panel
  const marks = o.ev && D.marks && D.marks.length ? D.marks : null, markH = marks ? 20 : 0, prH = pH - markH;
  const pw = W - padL - padR, step = pw / n, X = (i) => padL + step * (i + 0.5), Y = (v) => padT + ((th - tf(v)) / (th - tl)) * prH;
  const vLo = log ? Math.exp(tl) : tl, vHi = log ? Math.exp(th) : th;
  ctx.lineWidth = 1; ctx.textAlign = 'left';
  for (const v of niceTicks(vLo, vHi, Math.max(3, Math.floor(pH / 42)))) {
    if (v <= 0 && log) continue;
    const y = Math.round(Y(v)) + 0.5;
    if (y < padT || y > padT + prH) continue;
    hline(ctx, padL, W - padR, y, C.grid); ctx.fillStyle = C.gray; ctx.fillText(fx(v, dp), W - padR + 6, y);
  }
  const span = D.intra ? D.tf : n > 300 ? 'long' : 'short';
  ctx.textAlign = 'center';
  const ev = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / (D.tf === '5D' ? 120 : 90)))));
  for (let i = 0; i < n; i += ev) {
    const x = Math.round(X(i)) + 0.5;
    ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + tot); ctx.stroke();
    const lb = xLabel(bars[i].t, span), hw = ctx.measureText(lb).width / 2 + 2;
    ctx.fillStyle = C.gray; ctx.fillText(lb, clamp(x, padL + hw, W - padR - hw), H - axB / 2);
  }
  ctx.strokeStyle = C.axis; ctx.strokeRect(padL + 0.5, padT + 0.5, pw, tot);
  if (lower !== 'NONE') hline(ctx, padL, W - padR, lT - 2, C.axis);

  // price
  ctx.save(); ctx.beginPath(); ctx.rect(padL, padT, pw, pH); ctx.clip();
  const style = o.style === 'AUTO' ? (step >= 4 ? 'CANDLE' : 'LINE') : o.style;
  if (style === 'CANDLE') {
    const bw = Math.max(1, Math.min(step * 0.66, 16));
    for (let i = 0; i < n; i++) {
      const b = bars[i], up = b.c >= b.o, col = up ? C.up : C.dn, x = Math.round(X(i)) + 0.5;
      ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(x, Y(b.h)); ctx.lineTo(x, Y(b.l)); ctx.stroke();
      const y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c)), bx = Math.round(x - bw / 2), bh = Math.max(1, y2 - y1);
      if (up && bw >= 3) { ctx.fillStyle = '#000'; ctx.fillRect(bx, y1, Math.round(bw), bh); ctx.strokeRect(bx + 0.5, Math.round(y1) + 0.5, Math.round(bw) - 1, Math.max(0, Math.round(bh) - 1)); }
      else { ctx.fillStyle = col; ctx.fillRect(bx, y1, Math.max(1, Math.round(bw)), bh); }
    }
  } else {
    ctx.beginPath();
    for (let i = 0; i < n; i++) { const y = Y(bars[i].c); i ? ctx.lineTo(X(i), y) : ctx.moveTo(X(i), y); }
    ctx.strokeStyle = C.amber; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.lineTo(X(n - 1), padT + prH); ctx.lineTo(X(0), padT + prH); ctx.closePath();
    const g = ctx.createLinearGradient(0, padT, 0, padT + prH);
    g.addColorStop(0, 'rgba(251,139,30,.22)'); g.addColorStop(1, 'rgba(251,139,30,0)');
    ctx.fillStyle = g; ctx.fill(); ctx.lineWidth = 1;
  }
  const xs = bars.map((_, i) => X(i));
  for (const [s, col, , dash] of over) polyline(ctx, xs, s.map((v) => (v == null ? null : Y(v))), col, 1.1, dash);
  ctx.restore();

  // lower panel
  if (lower === 'VOL') {
    let mv = 0; for (const b of bars) mv = Math.max(mv, b.v);
    const bw = Math.max(1, step * 0.7);
    for (let i = 0; i < n; i++) {
      const b = bars[i], h = mv ? (b.v / mv) * (lH - 3) : 0;
      ctx.fillStyle = b.c >= b.o ? 'rgba(49,216,106,.32)' : 'rgba(255,67,61,.32)'; ctx.fillRect(X(i) - bw / 2, lT + lH - h, bw, h);
    }
    ctx.fillStyle = C.gray; ctx.textAlign = 'left'; ctx.fillText('VOL ' + fbig(mv), W - padR + 6, lT + 8);
  } else if (lower === 'RSI') {
    const Yr = (v) => lT + ((100 - v) / 100) * lH;
    for (const lvl of [30, 70]) hline(ctx, padL, W - padR, Yr(lvl), '#3a3a3a', [2, 3]);
    polyline(ctx, xs, ind.rsi.map((v) => (v == null ? null : Yr(v))), C.amber, 1.1);
    ctx.fillStyle = C.gray; ctx.textAlign = 'left'; ctx.fillText('RSI 14', W - padR + 6, lT + 8);
    ctx.fillText('70', W - padR + 6, Yr(70)); ctx.fillText('30', W - padR + 6, Yr(30));
  } else if (lower === 'MACD') {
    const m = ind.macd;
    let a = 0; for (let i = 0; i < n; i++) a = Math.max(a, Math.abs(m.line[i]), Math.abs(m.signal[i]), Math.abs(m.hist[i]));
    a = a || 1;
    const Ym = (v) => lT + lH / 2 - (v / a) * (lH / 2 - 2), bw = Math.max(1, step * 0.7);
    hline(ctx, padL, W - padR, Ym(0), '#3a3a3a');
    for (let i = 0; i < n; i++) { const v = m.hist[i]; ctx.fillStyle = v >= 0 ? 'rgba(49,216,106,.4)' : 'rgba(255,67,61,.4)'; ctx.fillRect(X(i) - bw / 2, Math.min(Ym(0), Ym(v)), bw, Math.abs(Ym(v) - Ym(0))); }
    polyline(ctx, xs, m.line.map(Ym), C.amber, 1.1); polyline(ctx, xs, m.signal.map(Ym), C.white, 1);
    ctx.fillStyle = C.gray; ctx.textAlign = 'left'; ctx.fillText('MACD 12/26/9', W - padR + 6, lT + 8);
  }

  // last price tag
  const last = bars[n - 1].c, prevC = D.prevClose ?? bars[0].o, ly = Y(last);
  hline(ctx, padL, W - padR, ly, 'rgba(251,139,30,.5)', [3, 3]);
  priceTag(ctx, W - padR + 1, ly, padR - 2, fx(last, dp), last >= prevC ? C.up : C.dn, '#000');

  // event markers; hovering one shows its details instead of the crosshair
  let hovMark = null;
  if (marks) {
    const my = padT + pH - markH / 2, dCount = marks.filter((m) => m.k === 'D').length, showD = !dCount || pw / dCount >= 9;
    hline(ctx, padL, W - padR, padT + prH + 0.5, '#1c1c1c');
    // markers on (nearly) the same day sit side by side instead of on top of each other
    const vis = marks.filter((m) => m.k !== 'D' || showD).map((m) => ({ m, x: X(m.i) }))
      .sort((a, b) => a.x - b.x || (a.m.k === 'E') - (b.m.k === 'E'));
    for (let k = 1; k < vis.length; k++) if (vis[k].x - vis[k - 1].x < 13) vis[k].x = vis[k - 1].x + 13;
    for (const { m, x } of vis) {
      const r = m.k === 'E' ? 6.5 : 5.5;
      const fill = m.k === 'E' ? (m.eps != null && m.est != null ? (m.eps >= m.est ? C.up : C.dn) : '#8a8a8a') : '#000';
      const edge = m.k === 'E' ? '#000' : m.k === 'D' ? C.amber : C.s200;
      ctx.beginPath(); ctx.arc(x, my, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = edge; ctx.lineWidth = 1.2; ctx.stroke(); ctx.lineWidth = 1;
      ctx.fillStyle = m.k === 'E' ? '#000' : edge; ctx.textAlign = 'center';
      const f0 = ctx.font; ctx.font = 'bold 9px ' + fam(ctx); ctx.fillText(m.k, x, my + 0.5); ctx.font = f0;
      if (hv && !hv.drag && Math.abs(hv.x - x) <= r + 2 && Math.abs(hv.y - my) <= r + 3) hovMark = { m, x };
    }
  }
  if (hovMark) {
    const { m, x } = hovMark, b = bars[m.i];
    ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, padT); ctx.lineTo(Math.round(x) + 0.5, padT + pH - markH); ctx.stroke(); ctx.setLineDash([]);
    const L = [];
    if (m.k === 'E') {
      const when = { AMC: 'after the close', BMO: 'before the open', DMH: 'during market hours' }[m.time] || '';
      L.push([`EARNINGS · ${m.d}${when ? ' · ' + when : ''}`, C.amber]);
      if (m.eps != null) {
        L.push([`EPS ${fx(m.eps, 2)}${m.est != null ? '  vs estimate ' + fx(m.est, 2) : ''}`, '#fff']);
        if (m.est != null) { const beat = m.eps >= m.est; L.push([`${beat ? 'BEAT' : 'MISSED'}${m.surprise != null ? ' by ' + fpct(Math.abs(m.surprise) * 100, 1) : ''}`, beat ? C.up : C.dn]); }
      } else L.push(['EPS not available for this quarter', '#777']);
      if (m.move != null) L.push([`Stock ${m.sameDay ? 'that day' : 'next day'} (${m.moveDay}): ${fpct(m.move * 100, 2)}`, m.move >= 0 ? C.up : C.dn]);
      if (m.quarter) L.push([`Fiscal quarter ended ${m.quarter}`, '#777']);
    } else if (m.k === 'D') {
      L.push([`DIVIDEND · ex-date ${m.d}`, C.amber], [`$${fx(m.amt, m.amt < 0.1 ? 4 : 3)} per share`, '#fff']);
      if (m.prev != null && Math.abs(m.amt - m.prev) > 1e-6) L.push([`${m.amt > m.prev ? 'Raised' : 'Cut'} from $${fx(m.prev, 3)} (${fpct((m.amt / m.prev - 1) * 100, 1)})`, m.amt > m.prev ? C.up : C.dn]);
      if (m.yld != null) L.push([`Yield at the time ${fx(m.yld * 100, 2)}% (${m.per} payment${m.per === 1 ? '' : 's'} a year)`, '#aaa']);
    } else {
      L.push([`STOCK SPLIT · ${m.d}`, C.amber], [`${m.num}-for-${m.den}`, '#fff'], ['Earlier prices are adjusted for it', '#777']);
    }
    L.push([`Close ${fx(b.c, dp)}`, '#777']);
    const right = x > padL + pw / 2;
    drawBox(ctx, L, right ? x - 10 : x + 10, padT + pH - markH - L.length * 14 - 14, right);
    return;
  }

  // click and drag: change between two bars
  const dr = dragOf(hv);
  if (dr) {
    const ix = (x) => clamp(Math.floor((x - padL) / step), 0, n - 1), i0 = ix(dr[0]), i1 = ix(dr[1]);
    const b0 = bars[i0], b1 = bars[i1], ch = b1.c - b0.c, pct = (b1.c / b0.c - 1) * 100, up = ch >= 0, col = up ? C.up : C.dn;
    const xa = X(i0), xb = X(i1), ya = Y(b0.c), yb = Y(b1.c);
    let hi = -Infinity, lo = Infinity;
    for (let k = i0; k <= i1; k++) { hi = Math.max(hi, bars[k].h); lo = Math.min(lo, bars[k].l); }
    dimOutside(ctx, xa, xb, padL + 1, padT + 1, pw - 1, tot - 1);
    ctx.save(); ctx.beginPath(); ctx.rect(padL, padT, pw, pH); ctx.clip();
    if (style !== 'CANDLE') polyline(ctx, xs.slice(i0, i1 + 1), bars.slice(i0, i1 + 1).map((b) => Y(b.c)), col, 2);
    deltaArrow(ctx, xa, xb, ya, yb, col);
    dot(ctx, xa, ya, '#fff'); dot(ctx, xb, yb, col);
    ctx.restore();
    priceTag(ctx, W - padR + 1, ya, padR - 2, fx(b0.c, dp), '#2a2a2a', '#ddd');
    priceTag(ctx, W - padR + 1, yb, padR - 2, fx(b1.c, dp), col, '#000');
    const lab = (t) => (D.intra ? (D.tf === '1D' ? t.slice(11) : `${t.slice(5, 10)} ${t.slice(11)}`) : t);
    axisPill(ctx, xa, H - axB / 2, lab(b0.t), padL, W - padR); axisPill(ctx, xb, H - axB / 2, lab(b1.t), padL, W - padR);
    const mins = (t) => +t.slice(11, 13) * 60 + +t.slice(14, 16), same = b0.t.slice(0, 10) === b1.t.slice(0, 10);
    const dm = D.intra && same ? mins(b1.t) - mins(b0.t) : 0;
    const span = D.intra ? (same ? `${dm >= 60 ? Math.floor(dm / 60) + 'h ' : ''}${dm % 60 ? (dm % 60) + 'm' : ''}`.trim() || '0m' : `${i1 - i0} bars`) : `${spanText(b0.t, b1.t)} · ${i1 - i0} trading days`;
    summary(ctx, [
      [`${up ? '+' : ''}${fx(ch, dp)}   ${fpct(pct)}`, col, true],
      [span + annText(b1.c / b0.c, b0.t, b1.t).replace('  ', ' · '), '#bbb'],
      [`High ${fx(hi, dp)} · Low ${fx(lo, dp)}`, '#777'],
    ], (xa + xb) / 2, padT, padT + prH, padL, W - padR, Y(hi), Y(lo), col);
    return;
  }

  // crosshair
  if (hv && hv.x >= padL && hv.x <= W - padR && hv.y >= padT && hv.y <= padT + tot) {
    const i = clamp(Math.floor((hv.x - padL) / step), 0, n - 1), b = bars[i], x = Math.round(X(i)) + 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.setLineDash([2, 3]); ctx.beginPath();
    ctx.moveTo(x, padT); ctx.lineTo(x, padT + tot); ctx.moveTo(padL, Math.round(hv.y) + 0.5); ctx.lineTo(W - padR, Math.round(hv.y) + 0.5); ctx.stroke(); ctx.setLineDash([]);
    if (hv.y <= padT + prH) {
      const tv = th - ((hv.y - padT) / prH) * (th - tl);
      priceTag(ctx, W - padR + 1, hv.y, padR - 2, fx(log ? Math.exp(tv) : tv, dp), '#444', '#fff');
    }
    const pc = i > 0 ? bars[i - 1].c : b.o, ch = (b.c / pc - 1) * 100;
    const L = [[b.t, C.amber], [`O ${fx(b.o, dp)}  H ${fx(b.h, dp)}`, '#fff'], [`L ${fx(b.l, dp)}  C ${fx(b.c, dp)}`, '#fff'], [`CHG ${fpct(ch)}`, ch >= 0 ? C.up : C.dn]];
    if (b.v) L.push([`VOL ${fbig(b.v)}`, '#aaa']);
    for (const [s, col, lb] of over) if (s[i] != null && !lb.startsWith('BB M')) L.push([`${lb} ${fx(s[i], dp)}`, col]);
    if (lower === 'RSI' && ind.rsi[i] != null) L.push([`RSI ${ind.rsi[i].toFixed(1)}`, C.amber]);
    if (lower === 'MACD') L.push([`MACD ${ind.macd.line[i].toFixed(3)} / ${ind.macd.signal[i].toFixed(3)}`, C.amber]);
    const right = hv.x < padL + 250;
    drawBox(ctx, L, right ? W - padR - 8 : padL + 8, padT + 8, right);
  }
}

/**
 * Generic line chart. cfg: { x: [labels], series: [{name, color, v, width, dash, fill}], yFmt, zero,
 * numeric: {vals, fmt} (numeric x positions instead of evenly spaced), title, vline }
 */
/** Tick values for a log10-scaled axis (lo/hi are log10 values): 1-2-5 steps, denser if the range is narrow. */
function logTicks(lo, hi) {
  const out = [];
  for (const steps of [[1, 2, 5], [1, 1.5, 2, 3, 5, 7], [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9]]) {
    out.length = 0;
    for (let k = Math.floor(lo) - 1; k <= Math.ceil(hi); k++) for (const m of steps) { const v = Math.log10(m) + k; if (v >= lo && v <= hi) out.push(v); }
    if (out.length >= 3) break;
  }
  return out.length >= 2 ? out : niceTicks(lo, hi, 4);
}

export function drawLines(ctx, W, H, hv, cfg0) {
  const cfg = cfg0.log ? { ...cfg0, series: cfg0.series.map((s) => ({ ...s, v: s.v.map((v) => (v > 0 ? Math.log10(v) : null)) })), yFmt: (v) => (cfg0.yFmt || ((x) => fx(x, 2)))(10 ** v) } : cfg0;
  const n = cfg.x.length, padL = 6, padR = cfg.padR || 62, padT = cfg.legend === false ? 8 : 22, axB = 18;
  const pw = W - padL - padR, ph = H - padT - axB;
  if (pw < 40 || ph < 30 || n < 2) { ctx.fillStyle = C.gray; ctx.fillText(n < 2 ? 'NOT ENOUGH DATA' : '', 12, 16); return; }
  let lo = Infinity, hi = -Infinity;
  for (const s of cfg.series) for (const v of s.v) if (v != null && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (cfg.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (!Number.isFinite(lo)) return;
  const pd = (hi - lo) * 0.07 || Math.abs(hi) * 0.05 || 1;
  lo -= pd; hi += pd;
  const nx = cfg.numeric, x0 = nx ? Math.min(...nx.vals) : 0, x1 = nx ? Math.max(...nx.vals) : n - 1;
  const X = (i) => padL + ((nx ? nx.vals[i] - x0 : i) / ((x1 - x0) || 1)) * pw, Y = (v) => padT + ((hi - v) / (hi - lo)) * ph;
  const yFmt = cfg.yFmt || ((v) => fx(v, 2));
  ctx.textAlign = 'left';
  for (const v of cfg0.log ? logTicks(lo, hi) : niceTicks(lo, hi, Math.max(3, Math.floor(ph / 36)))) {
    const y = Math.round(Y(v)) + 0.5;
    hline(ctx, padL, W - padR, y, C.grid); ctx.fillStyle = C.gray; ctx.fillText(yFmt(v), W - padR + 5, y);
  }
  ctx.textAlign = 'center';
  if (nx) {
    for (const v of niceTicks(x0, x1, Math.max(3, Math.floor(pw / 90)))) {
      const x = padL + ((v - x0) / ((x1 - x0) || 1)) * pw;
      ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, padT); ctx.lineTo(Math.round(x) + 0.5, padT + ph); ctx.stroke();
      ctx.fillStyle = C.gray; ctx.fillText(nx.fmt ? nx.fmt(v) : String(v), x, H - axB / 2);
    }
  } else {
    const span = n > 300 ? 'long' : 'short', ev = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 90))));
    for (let i = 0; i < n; i += ev) {
      const x = Math.round(X(i)) + 0.5;
      ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
      const lb = cfg.xFmt ? cfg.xFmt(cfg.x[i]) : xLabel(String(cfg.x[i]), span), hw = ctx.measureText(lb).width / 2 + 2;
      ctx.fillStyle = C.gray; ctx.fillText(lb, clamp(x, padL + hw, W - padR - hw), H - axB / 2);
    }
  }
  ctx.strokeStyle = C.axis; ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);
  if (cfg.zero && lo < 0 && hi > 0) hline(ctx, padL, W - padR, Y(0), '#555');
  if (cfg.vline != null) { const vx = padL + ((cfg.vline - x0) / ((x1 - x0) || 1)) * pw; ctx.strokeStyle = 'rgba(251,139,30,.6)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(vx, padT); ctx.lineTo(vx, padT + ph); ctx.stroke(); ctx.setLineDash([]); }
  const xs = cfg.x.map((_, i) => X(i));
  for (const s of cfg.series) {
    if (s.fill) {
      ctx.beginPath(); let started = false;
      for (let i = 0; i < n; i++) { const v = s.v[i]; if (v == null) continue; started ? ctx.lineTo(xs[i], Y(v)) : (ctx.moveTo(xs[i], Y(0)), ctx.lineTo(xs[i], Y(v)), (started = true)); }
      ctx.lineTo(xs[n - 1], Y(0)); ctx.closePath(); ctx.fillStyle = s.fill; ctx.fill();
    }
    polyline(ctx, xs, s.v.map((v) => (v == null ? null : Y(v))), s.color, s.width || 1.3, s.dash);
    if (s.dots) for (let i = 0; i < n; i++) if (s.v[i] != null) { ctx.fillStyle = s.color; ctx.fillRect(xs[i] - 2, Y(s.v[i]) - 2, 4, 4); }
  }
  if (cfg.legend !== false) {
    let lx = padL + 6; ctx.textAlign = 'left';
    for (const s of cfg.series) { ctx.fillStyle = s.color; ctx.fillRect(lx, 7, 8, 8); ctx.fillText(s.name, lx + 12, 11); lx += ctx.measureText(s.name).width + 26; }
    if (cfg.title) { ctx.fillStyle = C.gray; ctx.fillText(cfg.title, lx + 4, 11); }
  }
  const near = (px) => { let i = 0, bd = Infinity; for (let k = 0; k < n; k++) { const d = Math.abs(xs[k] - px); if (d < bd) { bd = d; i = k; } } return i; };
  const dr = dragOf(hv);
  if (dr) {
    // click and drag: change in every series between two points (percent for levels, difference for
    // series drawn around zero such as returns or spreads)
    const i0 = near(dr[0]), i1 = near(dr[1]), yF0 = cfg0.yFmt || ((v) => fx(v, 2));
    const mode = cfg0.measure || (cfg0.zero ? 'diff' : 'pct'), lab = (i) => (cfg.hoverX ? cfg.hoverX(i) : nx ? String(cfg.x[i]) : String(cfg.x[i]).slice(0, 10));
    const rows = cfg0.series.map((s, k) => {
      const a = s.v[i0], b = s.v[i1];
      if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
      const r = mode === 'pct' && a > 0 ? b / a : null, up = b >= a;
      const chg = r != null ? fpct((r - 1) * 100) : (up ? '+' : '') + (cfg0.diffFmt || yF0)(b - a);
      const ann = r != null && !nx ? annText(r, cfg.x[i0], cfg.x[i1]).trim() : '';
      return { k, up, name: s.name, col: s.color, a, b, chg, ann };
    }).filter(Boolean);
    const one = rows.length === 1 ? rows[0] : null, acc = one ? (one.up ? C.up : C.dn) : C.amber;
    const xa = xs[i0], xb = xs[i1];
    dimOutside(ctx, xa, xb, padL + 1, padT + 1, pw - 1, ph - 1);
    let dTop = Infinity, dBot = -Infinity;
    ctx.save(); ctx.beginPath(); ctx.rect(padL, padT, pw, ph); ctx.clip();
    for (const r of rows) {
      const sv = cfg.series[r.k].v, ys = sv.slice(i0, i1 + 1).map((v) => (v == null ? null : Y(v)));
      for (const y of ys) if (y != null) { dTop = Math.min(dTop, y); dBot = Math.max(dBot, y); }
      polyline(ctx, xs.slice(i0, i1 + 1), ys, r.col, (cfg.series[r.k].width || 1.3) + 0.9);
      if (one) deltaArrow(ctx, xa, xb, Y(sv[i0]), Y(sv[i1]), acc);
      dot(ctx, xa, Y(sv[i0]), one ? '#fff' : r.col, 3); dot(ctx, xb, Y(sv[i1]), one ? acc : r.col, 3);
    }
    ctx.restore();
    axisPill(ctx, xa, H - axB / 2, lab(i0), padL, W - padR); axisPill(ctx, xb, H - axB / 2, lab(i1), padL, W - padR);
    const sp = nx ? '' : spanText(cfg.x[i0], cfg.x[i1]);
    const out = one
      ? [[`${one.chg}`, acc, true], [`${yF0(one.a)} → ${yF0(one.b)}`, '#bbb'], [[sp, one.ann].filter(Boolean).join(' · '), '#777']]
      : [...(sp ? [[sp, '#777']] : []), ...rows.map((r) => {
        const w = Math.max(...rows.map((q) => q.name.length));
        return [`${r.name.padEnd(w)}  ${r.chg.padStart(9)}${r.ann ? '  ' + r.ann : ''}`, r.col];
      })];
    summary(ctx, out.filter((r) => r[0]), (xa + xb) / 2, padT, padT + ph, padL, W - padR, dTop, dBot, acc);
    return;
  }
  if (hv && hv.x >= padL && hv.x <= W - padR && hv.y >= padT && hv.y <= padT + ph) {
    let i = 0, bd = Infinity;
    for (let k = 0; k < n; k++) { const d = Math.abs(xs[k] - hv.x); if (d < bd) { bd = d; i = k; } }
    const x = Math.round(xs[i]) + 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke(); ctx.setLineDash([]);
    const lines = [[cfg.hoverX ? cfg.hoverX(i) : String(cfg.x[i]), C.amber]];
    for (const s of cfg.series) if (s.v[i] != null) { ctx.fillStyle = s.color; ctx.fillRect(xs[i] - 2.5, Y(s.v[i]) - 2.5, 5, 5); lines.push([`${s.name.padEnd(8)} ${yFmt(s.v[i])}`, s.color]); }
    if (cfg.hoverExtra) lines.push(...cfg.hoverExtra(i));
    const right = hv.x < padL + 200;
    drawBox(ctx, lines, right ? W - padR - 8 : padL + 8, padT + 6, right);
  }
}

/** Grouped vertical bars. cfg: { labels, series: [{name, color, v}], yFmt } */
export function drawBars(ctx, W, H, hv, cfg) {
  const padL = 6, padR = 64, padT = 22, axB = 18, pw = W - padL - padR, ph = H - padT - axB, n = cfg.labels.length, k = cfg.series.length;
  if (pw < 40 || ph < 30 || !n) return;
  let lo = 0, hi = 0;
  for (const s of cfg.series) for (const v of s.v) if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const pd = (hi - lo) * 0.1 || 1; hi += pd; if (lo < 0) lo -= pd;
  const Y = (v) => padT + ((hi - v) / (hi - lo)) * ph, gw = pw / n, bw = Math.max(2, (gw * 0.75) / k);
  ctx.textAlign = 'left';
  for (const v of niceTicks(lo, hi, 4)) { hline(ctx, padL, W - padR, Y(v), C.grid); ctx.fillStyle = C.gray; ctx.fillText(cfg.yFmt(v), W - padR + 5, Y(v)); }
  hline(ctx, padL, W - padR, Y(0), '#555');
  ctx.strokeStyle = C.axis; ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);
  let hit = null;
  for (let g = 0; g < n; g++) {
    const gx = padL + g * gw + gw * 0.125;
    cfg.series.forEach((s, j) => {
      const v = s.v[g]; if (v == null) return;
      const x = gx + j * bw, y = Math.min(Y(0), Y(v)), h = Math.abs(Y(v) - Y(0));
      ctx.fillStyle = s.color; ctx.fillRect(x, y, bw - 1, Math.max(1, h));
      if (hv && hv.x >= x && hv.x <= x + bw) hit = [g, j];
    });
    ctx.fillStyle = C.gray; ctx.textAlign = 'center'; ctx.fillText(cfg.labels[g], padL + g * gw + gw / 2, H - axB / 2);
  }
  let lx = padL + 6; ctx.textAlign = 'left';
  for (const s of cfg.series) { ctx.fillStyle = s.color; ctx.fillRect(lx, 7, 8, 8); ctx.fillText(s.name, lx + 12, 11); lx += ctx.measureText(s.name).width + 26; }
  if (hit) {
    const [g] = hit, lines = [[cfg.labels[g], C.amber], ...cfg.series.map((s) => [`${s.name}: ${cfg.yFmt(s.v[g])}`, s.color])];
    if (cfg.hoverExtra) lines.push(...cfg.hoverExtra(g));
    drawBox(ctx, lines, hv.x < W / 2 ? hv.x + 12 : hv.x - 12, padT + 6, hv.x >= W / 2);
  }
}

/** Yield curve on a square-root maturity axis. series: [{v:[6], c, lbl, dash, w, dots}] */
export function drawCurve(ctx, W, H, hv, tenors, series) {
  const padL = 48, padR = 16, padT = 22, padB = 24, pw = W - padL - padR, ph = H - padT - padB;
  if (pw < 40 || ph < 40) return;
  const xs = tenors.map((t) => Math.sqrt(t[1])), x0 = xs[0], x1 = xs[xs.length - 1], X = (k) => padL + ((xs[k] - x0) / (x1 - x0)) * pw;
  let lo = Infinity, hi = -Infinity;
  for (const s of series) for (const v of s.v) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const pd = (hi - lo) * 0.15 || 0.1; lo -= pd; hi += pd;
  const Y = (v) => padT + ((hi - v) / (hi - lo)) * ph;
  ctx.textAlign = 'right';
  for (const v of niceTicks(lo, hi, Math.max(3, Math.floor(ph / 34)))) { hline(ctx, padL, W - padR, Y(v), C.grid); ctx.fillStyle = C.gray; ctx.fillText(v.toFixed(2) + '%', padL - 6, Y(v)); }
  ctx.textAlign = 'center';
  tenors.forEach((t, k) => { const x = Math.round(X(k)) + 0.5; ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke(); ctx.fillStyle = C.gray; ctx.fillText(t[0], x, H - padB / 2); });
  ctx.strokeStyle = C.axis; ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);
  const px = tenors.map((_, k) => X(k));
  for (const s of series) {
    polyline(ctx, px, s.v.map(Y), s.c, s.w || 1, s.dash);
    if (s.dots) s.v.forEach((v, k) => { ctx.fillStyle = s.c; ctx.beginPath(); ctx.arc(X(k), Y(v), 3.5, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(v.toFixed(2), clamp(X(k), padL + 18, W - padR - 18), Y(v) - 11); });
  }
  let lx = padL + 6; ctx.textAlign = 'left';
  for (const s of series) { ctx.fillStyle = s.c; ctx.fillRect(lx, 7, 8, 8); ctx.fillText(s.lbl, lx + 12, 11); lx += ctx.measureText(s.lbl).width + 26; }
  if (hv && hv.x >= padL - 10 && hv.x <= W - padR + 10) {
    let k = 0, bd = Infinity;
    tenors.forEach((_, j) => { const d = Math.abs(X(j) - hv.x); if (d < bd) { bd = d; k = j; } });
    const x = Math.round(X(k)) + 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke(); ctx.setLineDash([]);
    const right = X(k) > W / 2;
    drawBox(ctx, [[tenors[k][0] + ' TENOR', C.amber], ...series.map((s) => [`${s.lbl.padEnd(8)} ${s.v[k].toFixed(3)}%`, s.c === C.gray ? '#aaa' : s.c])], right ? x - 10 : x + 10, padT + 24, right);
  }
}

/**
 * Scatter plot. cfg: { pts: [{x, y, label, color}], xFmt, yFmt, xTitle, yTitle, hover(i) -> [[text, color]] }.
 * Labels are drawn next to each point; the hovered point gets a tooltip.
 */
export function drawScatter(ctx, W, H, hv, cfg) {
  const padL = 8, padR = 62, padT = 22, axB = 30, pw = W - padL - padR, ph = H - padT - axB, P = cfg.pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pw < 60 || ph < 40) return;
  if (!P.length) { ctx.fillStyle = C.gray; ctx.fillText('NOT ENOUGH DATA', 12, 16); return; }
  let x0 = Math.min(...P.map((p) => p.x)), x1 = Math.max(...P.map((p) => p.x)), y0 = Math.min(...P.map((p) => p.y), 0), y1 = Math.max(...P.map((p) => p.y), 0);
  x0 = Math.min(x0, 0);
  const px = (x1 - x0) * 0.08 || 1, py = (y1 - y0) * 0.1 || 1;
  x1 += px; y0 -= py; y1 += py;
  const X = (v) => padL + ((v - x0) / (x1 - x0)) * pw, Y = (v) => padT + ((y1 - v) / (y1 - y0)) * ph;
  ctx.textAlign = 'left';
  for (const v of niceTicks(y0, y1, Math.max(3, Math.floor(ph / 40)))) { hline(ctx, padL, W - padR, Y(v), C.grid); ctx.fillStyle = C.gray; ctx.fillText(cfg.yFmt(v), W - padR + 5, Y(v)); }
  ctx.textAlign = 'center';
  for (const v of niceTicks(x0, x1, Math.max(3, Math.floor(pw / 80)))) {
    const x = Math.round(X(v)) + 0.5;
    ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
    ctx.fillStyle = C.gray; ctx.fillText(cfg.xFmt(v), x, padT + ph + 9);
  }
  ctx.strokeStyle = C.axis; ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);
  if (y0 < 0 && y1 > 0) hline(ctx, padL, W - padR, Y(0), '#555');
  ctx.fillStyle = C.gray; ctx.fillText(cfg.xTitle || '', padL + pw / 2, H - 7);
  ctx.textAlign = 'left'; ctx.fillText(cfg.yTitle || '', padL + 4, 11);
  let hit = -1, bd = 144;
  P.forEach((p, i) => { if (hv) { const d = (X(p.x) - hv.x) ** 2 + (Y(p.y) - hv.y) ** 2; if (d < bd) { bd = d; hit = i; } } });
  P.forEach((p, i) => {
    const x = X(p.x), y = Y(p.y);
    ctx.fillStyle = p.color || C.amber; ctx.beginPath(); ctx.arc(x, y, i === hit ? 5 : 3.5, 0, 2 * Math.PI); ctx.fill();
    if (p.label) { ctx.fillStyle = i === hit ? C.white : p.labelColor || '#bbb'; ctx.fillText(p.label, x + 6, y - 6); }
  });
  if (hit >= 0 && cfg.hover) { const x = X(P[hit].x); drawBox(ctx, cfg.hover(P[hit]), x < W / 2 ? x + 12 : x - 12, Math.max(padT + 4, Y(P[hit].y) - 20), x >= W / 2); }
}
