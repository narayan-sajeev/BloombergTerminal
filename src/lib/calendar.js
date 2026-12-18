// Upcoming scheduled macro releases: Fed rate decisions, CPI, the jobs report, PCE inflation and GDP.
// The dates are read live from the Federal Reserve, BLS and BEA schedule pages by the server (/api/calendar), so they never
// need updating by hand; without them (simulated mode, or the pages can't be read) the calendar
// simply doesn't appear.
import { S, isLive, cachedApi } from './data.js';
import { EVENT_SERIES } from './universe.js';
import { nyParts, nyDate } from './format.js';

/** Fetch the schedule (kept 6 hours in the browser, 12 on the server). */
export async function loadCalendar() {
  if (!isLive()) return;
  try { S.calendar = (await cachedApi('/api/calendar', 6 * 3600e3, 60000)).events || []; } catch { S.calendar = S.calendar || []; }
}
const events = () => S.calendar || [];
/** True once there's at least one future release to show. */
export const hasCalendar = () => upcoming(1, 3650).length > 0;

const nowKey = () => { const p = nyParts(); return `${nyDate()} ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`; };
const daysUntil = (iso) => Math.round((Date.parse(iso + 'T12:00:00Z') - Date.parse(nyDate() + 'T12:00:00Z')) / 864e5);

/** Releases still to come (later today counts), soonest first, each with `days` until it. */
export function upcoming(n = 6, withinDays = 60, list = events()) {
  const k = nowKey();
  return list.filter((e) => `${e.date} ${e.time}` > k).map((e) => ({ ...e, days: daysUntil(e.date) }))
    .filter((e) => e.days <= withinDays).slice(0, n);
}
/** The next scheduled release that updates a FRED series, or null. */
export function nextFor(seriesId, list = events()) {
  const kinds = Object.keys(EVENT_SERIES).filter((k) => EVENT_SERIES[k].includes(seriesId));
  if (!kinds.length) return null;
  const k = nowKey(), e = list.find((x) => kinds.includes(x.kind) && `${x.date} ${x.time}` > k);
  return e ? { ...e, days: daysUntil(e.date) } : null;
}
/** "TODAY" / "TOMORROW" / "IN 12 DAYS". */
export const whenLabel = (days) => (days <= 0 ? 'TODAY' : days === 1 ? 'TOMORROW' : `IN ${days} DAYS`);
/** 14:00 -> 2:00 PM. */
export const time12 = (t) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

/** A request from elsewhere (an event on Macro › Overview) to open one indicator's full-size chart on
 *  ECONOMY; the economy view takes it once when it opens. */
let focus = null;
export const focusIndicator = (kind) => { focus = (EVENT_SERIES[kind] || [])[0] || null; };
export const takeFocus = () => { const f = focus; focus = null; return f; };
