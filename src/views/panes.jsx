// Pane 1 (world markets), pane 3 (news) and the news pop-up.
import React, { useMemo, useState, useEffect } from 'react';
import { WATCH, WATCH_NOTE, WATCH_ETFS } from '../lib/universe.js';
import { largestETFs } from '../lib/funds.js';
import { S, quote, dps, getMeta, isSimSym, isLive, api, topHoldings, getBars } from '../lib/data.js';
import { fx, fsg, fpct, cls, fbp, timeLabel } from '../lib/format.js';
import { simNews } from '../lib/sim.js';
import { Empty, Loading } from '../ui.jsx';

export function watchGroups() {
  const top = topHoldings();
  const etf = largestETFs(WATCH_ETFS);
  return [...WATCH, { g: `ETFS · LARGEST THEMES${etf.live ? '' : ' (approx.)'}`, syms: etf.syms.filter((s) => S.bars[s]) }, { g: 'S&P 500 · TOP 10 BY INDEX WEIGHT', syms: top.map((h) => h.sym) }];
}

export function Watchlist({ active, onPick, tick }) {
  const groups = watchGroups();
  return (
    <div className="tsc"><table className="t">
      <thead><tr><th className="l" title={WATCH_NOTE}>SYMBOL ⓘ</th><th>LAST</th><th>CHG</th><th>%CHG</th></tr></thead>
      <tbody>
        {groups.map(({ g, syms }) => (
          <React.Fragment key={g}>
            <tr className="grp"><td colSpan={4}><span>{g}</span></td></tr>
            {syms.map((s) => {
              const q = quote(s), dp = dps(s), m = getMeta(s), d = S.dir[s], rate = m.type === 'RATE';
              return (
                <tr key={s} className={'click' + (s === active ? ' sel' : '')} onClick={() => onPick(s)} title={m.name}>
                  <td className="l"><span className={s === active ? 'amb b' : 'w'}>{s}</span> <span className="nm">{String(m.name || '').slice(0, 14)}</span>{isSimSym(s) && <span className="neg nm"> SIM</span>}</td>
                  <td><span key={tick} className={'w ' + (d > 0 ? 'flu' : d < 0 ? 'fld' : '')}>{fx(q.last, dp)}</span></td>
                  <td className={cls(q.chg)}>{rate ? fbp(q.chg, 1) + 'bp' : fsg(q.chg, dp)}</td>
                  <td className={cls(q.chg)}>{rate ? '' : fpct(q.pct)}</td>
                </tr>
              );
            })}
          </React.Fragment>
        ))}
      </tbody>
    </table></div>
  );
}

const MACRO_KEY = '^GSPC,^DJI,^IXIC,^TNX';

export function NewsPane({ sym, mode, tick, onOpen }) {
  const live = isLive(), key = mode === 'MACRO' ? MACRO_KEY : sym, bucket = Math.floor(tick / 15);
  const [rn, setRn] = useState(null);
  useEffect(() => {
    if (!live) return;
    let on = true;
    api('/api/news?s=' + encodeURIComponent(key))
      .then((j) => on && setRn({ key, items: (j.items || []).map((x) => ({ ...x, sym: mode === 'MACRO' ? 'MACRO' : sym })) }))
      .catch((e) => on && setRn({ key, items: [], err: e.message }));
    return () => { on = false; };
  }, [key, bucket, live]); // eslint-disable-line react-hooks/exhaustive-deps
  const sim = useMemo(() => {
    if (live) return null;
    const s = mode === 'MACRO' ? '^GSPC' : sym;
    return simNews(s, getMeta(s).name, getBars(s), getBars('SPY'));
  }, [sym, mode, live, Math.floor(tick / 40)]); // eslint-disable-line react-hooks/exhaustive-deps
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
