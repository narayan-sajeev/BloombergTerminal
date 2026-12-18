// Pane 1 (world markets), pane 3 (news) and the news pop-up.
import React, { useMemo, useState, useEffect } from 'react';
import { WATCH, WATCH_NOTE, WATCH_MOVERS } from '../lib/universe.js';
import { S, quote, dps, getMeta, isSimSym, isLive, api, topHoldings, getBars } from '../lib/data.js';
import { fx, fsg, fpct, cls, fbp, timeLabel } from '../lib/format.js';
import { simNews } from '../lib/sim.js';
import { Empty, Loading } from '../ui.jsx';
import { prefetchArticles } from '../lib/prefetch.js';

/** Symbols the watchlist loads price history for: your own list (if any) and the index groups. */
export function watchGroups(mine = []) {
  return [...(mine.length ? [{ g: 'MY LIST', syms: mine.filter((s) => S.bars[s]) }] : []), ...WATCH];
}

/**
 * Today's biggest S&P 500 gainers and losers for the watchlist: from the server's live S&P 500 quotes
 * (`rows`, see Markets > MOVERS), or, without the server, from the simulated top holdings.
 */
function moverLists(rows) {
  let list = rows;
  if (!list) list = isLive() ? null : topHoldings().map((h) => { const q = quote(h.sym); return { sym: h.sym, name: getMeta(h.sym).name, px: q.last, chg: q.pct }; });
  if (!list) return null;
  const ok = list.filter((r) => r.px > 0 && Number.isFinite(r.chg));
  return {
    up: [...ok].sort((a, b) => b.chg - a.chg).filter((r) => r.chg > 0).slice(0, WATCH_MOVERS),
    dn: [...ok].sort((a, b) => a.chg - b.chg).filter((r) => r.chg < 0).slice(0, WATCH_MOVERS),
  };
}

function QuoteRow({ s, active, onPick, tick }) {
  // history not loaded yet: show the startup quote (price and change vs the previous close), or … until it arrives
  if (isLive() && !S.bars[s]) {
    const w = S.wq[s], m0 = getMeta(s), rate0 = m0.type === 'RATE', ch = w && w.prev ? w.price - w.prev : null;
    return (
      <tr className={'click' + (s === active ? ' sel' : '')} onClick={() => onPick(s)} title={m0.name}>
        <td className="l"><span className={s === active ? 'amb b' : 'w'}>{s}</span> <span className="nm">{String(m0.name || '').slice(0, 14)}</span></td>
        <td className={w ? 'w' : 'mut'}>{w ? fx(w.price, dps(s)) : '…'}</td>
        <td className={cls(ch)}>{ch == null ? '' : rate0 ? fbp(ch, 1) + 'bp' : fsg(ch, dps(s))}</td>
        <td className={cls(ch)}>{ch == null || rate0 ? '' : fpct((w.price / w.prev - 1) * 100)}</td>
      </tr>
    );
  }
  const q = quote(s), dp = dps(s), m = getMeta(s), d = S.dir[s], rate = m.type === 'RATE';
  return (
    <tr className={'click' + (s === active ? ' sel' : '')} onClick={() => onPick(s)} title={m.name}>
      <td className="l"><span className={s === active ? 'amb b' : 'w'}>{s}</span> <span className="nm">{String(m.name || '').slice(0, 14)}</span>{isSimSym(s) && <span className="neg nm"> SIM</span>}</td>
      <td><span key={tick} className={'w ' + (d > 0 ? 'flu' : d < 0 ? 'fld' : '')}>{fx(q.last, dp)}</span></td>
      <td className={cls(q.chg)}>{rate ? fbp(q.chg, 1) + 'bp' : fsg(q.chg, dp)}</td>
      <td className={cls(q.chg)}>{rate ? '' : fpct(q.pct)}</td>
    </tr>
  );
}

/** A mover from the live S&P 500 quote: price and % change come with it, so no history is needed until it's clicked. */
function MoverRow({ r, active, onPick }) {
  const chg = r.px - r.px / (1 + r.chg / 100);
  return (
    <tr className={'click' + (r.sym === active ? ' sel' : '')} onClick={() => onPick(r.sym)} title={r.name}>
      <td className="l"><span className={r.sym === active ? 'amb b' : 'w'}>{r.sym}</span> <span className="nm">{String(r.name || '').slice(0, 14)}</span></td>
      <td className="w">{fx(r.px, 2)}</td>
      <td className={cls(chg)}>{fsg(chg, 2)}</td>
      <td className={cls(r.chg)}>{fpct(r.chg)}</td>
    </tr>
  );
}

const Group = ({ title, tip, onClick }) => (
  <tr className={'grp' + (onClick ? ' click' : '')} onClick={onClick} title={tip}><td colSpan={4}><span>{title}{onClick && <span className="nm" style={{ fontWeight: 400 }}> ▸</span>}</span></td></tr>
);

export function Watchlist({ active, onPick, onCmd, tick, mine = [], movers, moversErr }) {
  const groups = watchGroups(mine), mv = moverLists(movers);
  const moverGroup = (title, rows) => (
    <React.Fragment key={title}>
      <Group title={title} tip="All of today's S&P 500 movers: Markets > MOVERS" onClick={() => onCmd('MOST')} />
      {!mv ? <tr><td className="l mut" colSpan={4} title={moversErr || undefined}>{moversErr ? 'unavailable right now' : 'loading…'}</td></tr>
        : rows.length ? rows.map((r) => <MoverRow key={r.sym} r={r} active={active} onPick={onPick} />)
          : <tr><td className="l mut" colSpan={4}>none today</td></tr>}
    </React.Fragment>
  );
  return (
    <div className="tsc"><table className="t">
      <thead><tr><th className="l" title={WATCH_NOTE}>SYMBOL ⓘ</th><th>LAST</th><th>CHG</th><th>%CHG</th></tr></thead>
      <tbody>
        {groups.map(({ g, syms, after }) => (
          <React.Fragment key={g}>
            {after && moverGroup('S&P 500 · TOP GAINERS', mv ? mv.up : [])}
            {after && moverGroup('S&P 500 · TOP LOSERS', mv ? mv.dn : [])}
            <Group title={g} />
            {syms.map((s) => <QuoteRow key={s} s={s} active={active} onPick={onPick} tick={tick} />)}
          </React.Fragment>
        ))}
      </tbody>
    </table></div>
  );
}

const MACRO_KEY = '^GSPC,^DJI,^IXIC,^TNX';

export function NewsPane({ sym, mode, tick, onOpen }) {
  const live = isLive(), key = mode === 'MACRO' ? MACRO_KEY : sym, bucket = Math.floor(Date.now() / 300e3); // headlines every 5 minutes
  const [rn, setRn] = useState(null);
  useEffect(() => {
    if (!live) return;
    let on = true;
    api('/api/news?s=' + encodeURIComponent(key))
      .then((j) => { if (!on) return; setRn({ key, items: (j.items || []).map((x) => ({ ...x, sym: mode === 'MACRO' ? 'MACRO' : sym })) }); prefetchArticles((j.items || []).map((x) => x.link)); })
      .catch((e) => on && setRn({ key, items: [], err: e.message }));
    return () => { on = false; };
  }, [key, bucket, live]); // eslint-disable-line react-hooks/exhaustive-deps
  const sim = useMemo(() => {
    if (live) return null;
    const s = mode === 'MACRO' ? '^GSPC' : sym;
    return simNews(s, getMeta(s).name, getBars(s), getBars('SPY'));
  }, [sym, mode, live, Math.floor(Date.now() / 600e3)]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = live ? (rn && rn.key === key ? rn.items : null) : sim;
  if (!items) return <Loading what="HEADLINES FROM YAHOO FINANCE RSS" />;
  if (!items.length) return <Empty msg={rn && rn.err ? `Headlines unavailable: ${rn.err}` : `No recent headlines for ${key}.`} />;
  return (
    <div className="tsc"><table className="t nw">
      <thead><tr><th className="l" style={{ width: 'calc(11ch + 14px)' }}>TIME (NY)</th><th className="l" style={{ width: 'calc(10ch + 14px)' }}>SOURCE</th><th className="l">HEADLINE <span className="mut">· {live ? 'Yahoo Finance RSS' : 'simulated from simulated prices'}</span></th></tr></thead>
      <tbody>{items.map((it) => <tr key={it.id} className="click" onClick={() => onOpen(it)}><td className="l dimc">{timeLabel(it.ts)}</td><td className="l src">{it.src}</td><td className="h">{it.head}</td></tr>)}</tbody>
    </table></div>
  );
}
