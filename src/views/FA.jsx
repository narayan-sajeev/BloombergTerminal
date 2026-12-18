// FA: financial statements (5 fiscal years + trailing twelve months) and growth rates.
import React, { useState, useCallback } from 'react';
import { getMeta, isLive, S } from '../lib/data.js';
import { cagr } from '../lib/analytics.js';
import { fbig, fpct, fsg, cls, dateLabel } from '../lib/format.js';
import { drawBars, C } from '../lib/charts.js';
import { Canvas, Empty, Loading, Note, Seg, Head } from '../ui.jsx';
import { useFin } from './DES.jsx';
import { EXP } from '../lib/exporter.js';

const TABS = [['INCOME', 'INCOME'], ['BALANCE', 'BALANCE SHEET'], ['CASHFLOW', 'CASH FLOW'], ['GROWTH', 'GROWTH']];
const KEY = { INCOME: 'income', BALANCE: 'balance', CASHFLOW: 'cashflow' };

const fmt = (v, k) => {
  if (v == null || !Number.isFinite(v)) return '—';
  if (k === 'pct') return (v * 100).toFixed(1) + '%';
  if (k === 'eps') return (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2);
  if (k === 'x') return v.toFixed(2) + 'x';
  return fbig(v);
};
function yoy(v, p, k) {
  if (p == null || v == null) return null;
  if (k === 'pct') { const d = (v - p) * 100; return [d, (d > 0 ? '+' : '') + d.toFixed(1) + 'pp']; }
  if (k === 'x') { const d = v - p; return [d, fsg(d, 2)]; }
  if (!p) return null;
  const d = ((v - p) / Math.abs(p)) * 100;
  return [d, fpct(d, 0)];
}
const ttmOf = (f, row) => {
  const k = row[4];
  if (!k || !f.ttm) return null;
  const v = f.ttm[k];
  return v == null ? null : k === 'capex' || k === 'div' || k === 'buy' ? -v : v;
};

export function FAView({ sym }) {
  const [tab, setTab] = useState('INCOME');
  const f = useFin(sym), m = getMeta(sym);
  if (f === undefined) return <Loading what={`${sym} FINANCIAL STATEMENTS FROM SEC EDGAR`} />;
  if (!f) return <Empty msg={m.type === 'EQUITY' ? `No SEC financials for ${sym}: ${S.finErr[sym] || 'not found'}` : `FA covers companies that file with the SEC. ${sym} is ${m.type === 'ETF' || m.type === 'INDEX' ? 'an' : 'a'} ${m.type}.`} />;
  const head = (
    <Head title={sym} right={<Seg opts={TABS} val={tab} set={setTab} />}>
      <span className="dim ell" style={{ maxWidth: 260 }}>{m.name}</span>
      <span className="mut">USD · fiscal years{f.ttm && f.ttm.asOf ? ` · TTM to ${dateLabel(f.ttm.asOf)}` : ''} · {'SEC EDGAR XBRL' + (f.asOf ? `, filed ${f.asOf}` : '')}</span>
    </Head>
  );
  if (tab === 'GROWTH') return <div className="fill">{head}<Growth f={f} sym={sym} /></div>;
  const rows = f[KEY[tab]], showTTM = tab !== 'BALANCE' && f.ttm;
  EXP.view = () => ({ name: `FA_${sym}_${tab}`, header: ['item', ...f.years, ...(showTTM ? ['TTM'] : [])], rows: rows.map((r) => [r[0], ...r[1], ...(showTTM ? [ttmOf(f, r)] : [])]) });
  return (
    <div>
      {head}
      <div className="tsc"><table className="t fa">
        <thead><tr><th className="l">{TABS.find((t) => t[0] === tab)[1]}</th>{f.years.map((y, i) => <th key={y}>{y}<div className="sm mut">{dateLabel(f.ends[i])}</div></th>)}{showTTM && <th className="amb">TTM<div className="sm mut">{dateLabel(f.ttm.asOf)}</div></th>}</tr></thead>
        <tbody>{rows.map((r) => {
          const [lbl, vals, k, key] = r;
          return (
            <tr key={lbl} className={key ? 'key' : ''}>
              <td className="l">{lbl}</td>
              {vals.map((v, i) => { const y = i ? yoy(v, vals[i - 1], k) : null; return <td key={i} className={v < 0 && k === '$' ? 'neg' : ''}>{fmt(v, k)}{y && <span className={'yoy ' + cls(y[0])}>{y[1]}</span>}</td>; })}
              {showTTM && <td className="amb">{k === 'pct' || k === 'x' || k === 'sh' ? '' : fmt(ttmOf(f, r), k)}</td>}
            </tr>
          );
        })}</tbody>
      </table></div>
      <Note>{'As reported in 10-K and 10-Q XBRL data. Small superscripts are year-over-year changes. TTM = last fiscal year + current year-to-date − prior year-to-date. Blank cells: the company does not report that line.' + (f.splits && f.splits.length ? ` EPS and share counts are adjusted to today's share count for the ${f.splits.map((x) => (x.num >= x.den ? `${x.num}-for-${x.den}` : `1-for-${Math.round(x.den / x.num)} reverse`) + ' split on ' + dateLabel(x.t)).join(' and ')}.` : '')}</Note>
    </div>
  );
}

const GROWTH_ROWS = [['Revenue', 'income', 'rev'], ['Gross Profit', 'income', 'gp'], ['Operating Income', 'income', 'opi'], ['Net Income', 'income', 'ni'],
  ['Diluted EPS', 'income', 'eps'], ['Cash from Operations', 'cashflow', 'cfo'], ['Free Cash Flow', 'cashflow', 'fcf']];

function Growth({ f, sym }) {
  const row = (sec, k) => (f[sec].find((r) => r[4] === k) || [null, []])[1];
  const n = f.years.length, yrs = (a, b) => (new Date(f.ends[b]) - new Date(f.ends[a])) / (365.25 * 864e5);
  const data = GROWTH_ROWS.map(([lbl, sec, k]) => {
    const v = row(sec, k);
    const g = (back) => (n > back && v[n - 1 - back] != null && v[n - 1] != null ? cagr(v[n - 1 - back], v[n - 1], yrs(n - 1 - back, n - 1)) : null);
    return { lbl, v, y1: n > 1 && v[n - 2] ? (v[n - 1] - v[n - 2]) / Math.abs(v[n - 2]) : null, y3: g(3), all: g(n - 1) };
  });
  const margins = [['Gross margin', 'gp'], ['Operating margin', 'opi'], ['Net margin', 'ni'], ['FCF margin', 'fcf']].map(([l, k]) => {
    const rev = row('income', 'rev'), v = row(k === 'fcf' ? 'cashflow' : 'income', k);
    return [l, rev.map((r, i) => (r && v[i] != null ? v[i] / r : null))];
  });
  const rev = row('income', 'rev'), ni = row('income', 'ni'), fcf = row('cashflow', 'fcf');
  const draw = useCallback((ctx, W, H, hv) => drawBars(ctx, W, H, hv, {
    labels: f.years, yFmt: (v) => fbig(v, 0),
    series: [{ name: 'Revenue', color: C.amber, v: rev }, { name: 'Net income', color: C.white, v: ni }, { name: 'Free cash flow', color: C.s50, v: fcf }],
    hoverExtra: (g) => (g ? [[`Revenue YoY ${fpct(((rev[g] - rev[g - 1]) / Math.abs(rev[g - 1])) * 100, 1)}`, '#aaa']] : []),
  }), [f]); // eslint-disable-line react-hooks/exhaustive-deps
  const pc = (x) => (x == null || !Number.isFinite(x) ? '—' : fpct(x * 100, 1));
  EXP.view = () => ({ name: `FA_${sym}_GROWTH`, header: ['metric', 'yoy', 'cagr_3y', `cagr_${n - 1}y`], rows: data.map((d) => [d.lbl, d.y1, d.y3, d.all]) });
  return (
    <>
      <Canvas draw={draw} minH={180} />
      <div className="split2">
        <div className="tsc"><table className="t">
          <thead><tr><th className="l">COMPOUND GROWTH</th><th>LAST YEAR</th><th>3-YEAR CAGR</th><th>{n - 1}-YEAR CAGR</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.lbl}><td className="l">{d.lbl}</td><td className={cls(d.y1)}>{pc(d.y1)}</td><td className={cls(d.y3)}>{pc(d.y3)}</td><td className={cls(d.all)}>{pc(d.all)}</td></tr>)}</tbody>
        </table></div>
        <div className="tsc"><table className="t">
          <thead><tr><th className="l">MARGINS</th>{f.years.map((y) => <th key={y}>{y}</th>)}</tr></thead>
          <tbody>{margins.map(([l, v]) => <tr key={l}><td className="l">{l}</td>{v.map((x, i) => <td key={i}>{x == null ? '—' : (x * 100).toFixed(1) + '%'}</td>)}</tr>)}</tbody>
        </table></div>
      </div>
      <Note>CAGR is not meaningful when the start or end value is negative (shown as —).</Note>
    </>
  );
}
