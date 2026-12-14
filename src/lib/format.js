// Number, date and time formatting shared by every view.

const ok = (v) => v != null && Number.isFinite(+v);

/** Fixed decimals with thousands separators. */
export const fx = (v, d = 2) =>
  ok(v) ? (+v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
/** Signed fixed decimals. */
export const fsg = (v, d = 2) => (ok(v) ? (v > 0 ? '+' : '') + fx(v, d) : '—');
/** A value already in percent units (12.3 -> "+12.30%"). */
export const fpct = (v, d = 2) => (ok(v) ? (v > 0 ? '+' : '') + (+v).toFixed(d) + '%' : '—');
/** A fraction shown as a percent (0.123 -> "12.3%"). */
export const frac = (x, d = 1) => (ok(x) ? (x * 100).toFixed(d) + '%' : '—');
/** A fraction shown as a signed percent. */
export const fracSg = (x, d = 1) => (ok(x) ? (x > 0 ? '+' : '') + (x * 100).toFixed(d) + '%' : '—');
/** Valuation multiple; negative or missing earnings show "n/m" (not meaningful). */
export const fmult = (v) => (ok(v) && v > 0 ? v.toFixed(1) + 'x' : 'n/m');
/** Basis points from a difference in percent units. */
export const fbp = (v, d = 0) => (ok(v) ? (v > 0 ? '+' : '') + (v * 100).toFixed(d) : '—');

export function fbig(v, d = 2) {
  if (!ok(v)) return '—';
  const a = Math.abs(v), s = v < 0 ? '-' : '';
  if (a >= 1e12) return s + (a / 1e12).toFixed(d) + 'T';
  if (a >= 1e9) return s + (a / 1e9).toFixed(d) + 'B';
  if (a >= 1e6) return s + (a / 1e6).toFixed(d) + 'M';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'K';
  return s + a.toFixed(0);
}

export const cls = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');

export const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "2026-12-14" -> "14 DEC 26" */
export const dateLabel = (iso) => (iso ? `${iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]} ${iso.slice(2, 4)}` : '—');

const NYFMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
});

export function nyParts(d = new Date()) {
  const p = {};
  NYFMT.formatToParts(d).forEach((x) => (p[x.type] = x.value));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd: p.weekday };
}

export const nyDate = (d = new Date()) => {
  const p = nyParts(d);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
};

/** Regular NYSE session state (holidays are not modelled). */
export function sessionInfo(d = new Date()) {
  const p = nyParts(d);
  const weekday = p.wd !== 'Sat' && p.wd !== 'Sun';
  const t = p.h * 60 + p.mi;
  if (!weekday || t < 570) return { open: false, todayBar: false, elapsed: 390 };
  if (t >= 960) return { open: false, todayBar: true, elapsed: 390 };
  return { open: true, todayBar: true, elapsed: t - 570 };
}

/** NY clock time for a timestamp; adds the date when it isn't today. */
export function timeLabel(ts) {
  const p = nyParts(new Date(ts)), n = nyParts();
  const hm = String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0');
  return p.d === n.d && p.m === n.m && p.y === n.y ? hm : `${String(p.m).padStart(2, '0')}/${String(p.d).padStart(2, '0')} ${hm}`;
}

export function downloadCSV(name, header, rows) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const text = [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name.replace(/[^A-Za-z0-9._-]+/g, '_') + '.csv';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
