// Markets > SCREENER: filter and sort the S&P 500 by valuation, growth, profitability, income and analyst views.
import React, { useState, useEffect, useMemo } from 'react';
import { api, cachedApi, isLive } from '../lib/data.js';
import { fx, fpct, frac, fbig, fmult, cls } from '../lib/format.js';
import { Head, Seg, Note, Empty, Loading } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';
import { RATING_LABEL } from '../lib/funds.js';

const fr = (x) => (x == null ? '—' : fpct(x * 100, 1));

// [key, header, format, default sort direction (-1 = high first), tooltip, colour by sign?]
const COLS = [
  ['mcap', 'MKT CAP', (v) => (v == null ? '—' : '$' + fbig(v, 1)), -1, 'Market capitalization'],
  ['px', 'PRICE', (v) => fx(v, 2), -1],
  ['chg', 'DAY', (v) => fpct(v, 2), -1, 'Change today', true],
  ['y1', '1Y', fr, -1, 'Price change over the last 52 weeks', true],
  ['pe', 'P/E', fmult, 1, 'Price / trailing 12-month earnings (n/m when earnings are negative)'],
  ['fpe', 'FWD P/E', fmult, 1, 'Price / analysts\' expected earnings for the next 12 months'],
  ['revG', 'REV G', fr, -1, 'Revenue growth, latest quarter vs the same quarter a year earlier', true],
  ['epsG', 'EPS G', fr, -1, 'Earnings growth, latest quarter vs the same quarter a year earlier', true],
  ['gm', 'GROSS M', (v) => frac(v), -1, 'Gross margin, trailing 12 months'],
  ['om', 'OP M', (v) => frac(v), -1, 'Operating margin, trailing 12 months'],
  ['roe', 'ROE', (v) => frac(v), -1, 'Return on equity, trailing 12 months'],
  // Yahoo reports debt-to-equity in percent (150 = 1.5x); negative equity makes it not meaningful
  ['de', 'D/E', (v) => (v == null ? '—' : v < 0 ? 'n/m' : (v / 100).toFixed(2) + 'x'), 1, 'Total debt / shareholders\' equity (lower = less leverage; n/m when equity is negative)'],
  ['yld', 'YIELD', (v) => (v ? frac(v, 2) : '—'), -1, 'Dividends paid over the last 12 months / price'],
  ['up', 'UPSIDE', fr, -1, 'Mean analyst price target vs the current price', true],
  ['rating', 'RATING', (v) => (v == null ? '—' : v.toFixed(1)), 1, 'Analyst consensus, 1 = strong buy … 5 = strong sell'],
];
const FUND_KEYS = new Set(['revG', 'epsG', 'gm', 'om', 'roe', 'de', 'up', 'rating']);

// [key, label, kind ('max' or 'min'), unit shown after the box]; % filters are typed in percent
const FILTERS = [
  ['pe', 'P/E ≤', 'max', ''], ['fpe', 'FWD P/E ≤', 'max', ''], ['revG', 'REV G ≥', 'min', '%'], ['epsG', 'EPS G ≥', 'min', '%'],
  ['om', 'OP M ≥', 'min', '%'], ['roe', 'ROE ≥', 'min', '%'], ['de', 'D/E ≤', 'max', 'x'], ['yld', 'YIELD ≥', 'min', '%'], ['up', 'UPSIDE ≥', 'min', '%'],
  ['rating', 'RATING ≤', 'max', ''], ['y1', '1Y ≥', 'min', '%'], ['mcap', 'CAP ≥ $', 'min', 'B'],
];
const PCT = new Set(['revG', 'epsG', 'om', 'roe', 'yld', 'up', 'y1']);
const PRESETS = {
  ALL: {},
  VALUE: { pe: '20', fpe: '15' },
  GROWTH: { revG: '15', epsG: '15' },
  QUALITY: { om: '25', roe: '20', de: '1' },
  INCOME: { yld: '3' },
  'ANALYST PICKS': { up: '15', rating: '2' },
  MOMENTUM: { y1: '30' },
};
/** Each preset sorts by the metric that defines it (best first), and its own columns are highlighted. */
const PRESET_SORT = { ALL: ['mcap', -1], VALUE: ['fpe', 1], GROWTH: ['epsG', -1], QUALITY: ['roe', -1], INCOME: ['yld', -1], 'ANALYST PICKS': ['up', -1], MOMENTUM: ['y1', -1] };
const PRESET_NOTE = 'VALUE: P/E ≤ 20 and forward P/E ≤ 15 · GROWTH: revenue and EPS up ≥ 15% year over year · QUALITY: operating margin ≥ 25%, ROE ≥ 20% and debt/equity ≤ 1.0x · INCOME: yield ≥ 3% · ANALYST PICKS: ≥ 15% upside to the mean target and a rating of 2.0 (buy) or better · MOMENTUM: up ≥ 30% over 52 weeks.';

function passes(r, f) {
  for (const [k, , kind] of FILTERS) {
    const raw = f[k];
    if (raw == null || raw === '' || !Number.isFinite(+raw)) continue;
    const lim = PCT.has(k) ? +raw / 100 : k === 'mcap' ? +raw * 1e9 : k === 'de' ? +raw * 100 : +raw; // D/E typed as a ratio (1 = 1.0x)
    const v = r[k];
    if (v == null || !Number.isFinite(v)) return false;
    if ((k === 'pe' || k === 'fpe' || k === 'de') && v < 0) return false; // negative earnings or equity never pass a ceiling
    if ((k === 'pe' || k === 'fpe') && v === 0) return false;
    if (kind === 'max' ? v > lim : v < lim) return false;
  }
  return true;
}

export function SCRView({ onPick }) {
  const live = isLive();
  const [data, setData] = useState(null), [err, setErr] = useState(null);
  const [preset, setPreset] = useState('ALL'), [f, setF] = useState({}), [sector, setSector] = useState('ALL');
  const [sort, setSort] = useState(['mcap', -1]), [showF, setShowF] = useState(false);

  // poll every few seconds while fundamentals are still downloading, then once a minute for prices
  const running = !!(data && data.running);
  useEffect(() => {
    if (!live) return undefined;
    let on = true;
    // first load can use what the background prefetch already fetched; later refreshes go to the server
    let first = true;
    const load = () => (first ? cachedApi('/api/screen', 60e3, 120000) : api('/api/screen', 120000)).then((j) => { if (on) { setData(j); setErr(null); } }).catch((e) => on && setErr(e.message));
    load(); first = false;
    const id = setInterval(load, running ? 4000 : 60000);
    return () => { on = false; clearInterval(id); };
  }, [live, running]);

  const rows = useMemo(() => (data ? data.rows.map((r) => ({ ...r, up: r.tgt && r.px ? r.tgt / r.px - 1 : null, loaded: 'tgt' in r })) : []), [data]);
  const sectors = useMemo(() => ['ALL', ...[...new Set(rows.map((r) => r.sector).filter(Boolean))].sort()], [rows]);
  const shown = useMemo(() => {
    const out = rows.filter((r) => (sector === 'ALL' || r.sector === sector) && passes(r, f));
    const [k, d] = sort;
    return out.sort((a, b) => {
      // missing values (and a not-meaningful negative D/E) go last either way
      const bad = (v) => v == null || !Number.isFinite(v) || (k === 'de' && v < 0);
      const x = a[k], y = b[k], nx = bad(x), ny = bad(y);
      if (nx || ny) return nx - ny;
      return (x - y) * d;
    });
  }, [rows, f, sector, sort]);

  EXP.view = data && (() => ({ name: 'SCREENER_SP500', header: ['symbol', 'name', 'sector', ...COLS.map((c) => c[1])],
    rows: shown.map((r) => [r.sym, r.name, r.sector, ...COLS.map(([k]) => r[k])]) }));

  if (!live) return <Empty msg="The screener needs the local data server. Run python3 terminal_server.py and open http://127.0.0.1:8765." />;
  if (!data) return err ? <Empty msg={'Screener unavailable: ' + err} /> : <Loading what="S&P 500 SCREENER" />;

  const pick = (p) => { setPreset(p); setF(PRESETS[p]); setSort(PRESET_SORT[p] || ['mcap', -1]); };
  // a preset's defining columns (its filters, plus what it sorts by) get highlighted headers
  const hot = new Set(preset && preset !== 'ALL' ? [...Object.keys(PRESETS[preset]), PRESET_SORT[preset][0]] : []);
  const nCustom = FILTERS.filter(([k]) => f[k] !== '' && f[k] != null).length;
  const setOne = (k, v) => { setPreset(null); setF((o) => ({ ...o, [k]: v })); };
  const fundFilter = FILTERS.some(([k]) => FUND_KEYS.has(k) && f[k] !== '' && f[k] != null) || ['revG', 'epsG'].includes(sort[0]);
  const loading = data.done < data.total;

  return (
    <div className="fill">
      <Head title="S&P 500 SCREENER" right={<Seg opts={Object.keys(PRESETS)} val={preset} set={pick} title="Ready-made filters" />}>
        <span className="amb">{shown.length}</span><span className="mut">of {rows.length} companies</span>
        {loading && <span className="mut scr-prog" title="Growth, margins and analyst data load in the background, a few companies at a time, and are kept for a day">
          FUNDAMENTALS <i><b style={{ width: `${(100 * data.done) / Math.max(1, data.total)}%` }} /></i> {data.done}/{data.total}</span>}
        {data.note && <span className="neg">{data.note}</span>}
      </Head>
      <div className="sub scr-f">
        <select className="inp" value={sector} onChange={(e) => setSector(e.target.value)} title="Sector">
          {sectors.map((s) => <option key={s} value={s}>{s === 'ALL' ? 'ALL SECTORS' : s}</option>)}
        </select>
        <button className={'btn' + (showF ? ' on' : '')} onClick={() => setShowF((v) => !v)} title="Set your own limits on any column">
          FILTERS{nCustom ? ` · ${nCustom}` : ''} {showF ? '▾' : '▸'}
        </button>
        {(nCustom > 0 || sector !== 'ALL') && <button className="btn" onClick={() => { pick('ALL'); setSector('ALL'); }}>CLEAR</button>}
      </div>
      {showF && (
        <div className="sub scr-f">
          {FILTERS.map(([k, l, , u]) => (
            <label key={k} className="flt"><span>{l}</span>
              <input className="inp" value={f[k] ?? ''} onChange={(e) => setOne(k, e.target.value.replace(/[^0-9.\-]/g, ''))} inputMode="decimal" />{u && <span className="mut">{u}</span>}
            </label>
          ))}
        </div>
      )}
      <div className="scroll" style={{ flex: '1 1 auto' }}>
        <div className="tsc"><table className="t">
          <thead><tr>
            <th className="l">#</th><th className="l">TICKER</th><th className="l">NAME</th><th className="l">SECTOR</th>
            {COLS.map(([k, l, , d, tip]) => <th key={k} className={'click' + (hot.has(k) ? ' scr-hot' : '')} title={(tip ? tip + ' · ' : '') + 'click to sort'} onClick={() => setSort((x) => (x[0] === k ? [k, -x[1]] : [k, d]))}>{l}{sort[0] === k ? (sort[1] > 0 ? ' ▲' : ' ▼') : ''}</th>)}
          </tr></thead>
          <tbody>{shown.map((r, i) => (
            <tr key={r.sym} className="click" onClick={() => onPick(r.sym)}>
              <td className="l mut">{i + 1}</td><td className="l amb">{r.sym}</td>
              <td className="l ell" style={{ maxWidth: 170 }} title={r.name}>{r.name}</td>
              <td className="l ell mut" style={{ maxWidth: 140 }} title={r.sector}>{r.sector}</td>
              {COLS.map(([k, , fmt, , , sg]) => {
                const v = r[k], wait = FUND_KEYS.has(k) && !r.loaded;
                const c = k === 'rating' && v != null ? (v <= 2 ? 'pos' : v > 3 ? 'neg' : '') : sg ? cls(v) : '';
                return <td key={k} className={c} title={k === 'rating' && v != null ? `${RATING_LABEL(v)} · ${r.nAn ?? '?'} analysts` : undefined}>{wait ? <span className="mut">…</span> : fmt(v)}</td>;
              })}
            </tr>
          ))}</tbody>
        </table></div>
        {!shown.length && <Empty msg="No company passes every filter." />}
      </div>
      <Note>
        Each preset sorts by the metric that defines it, and its columns are highlighted; click any column to re-sort and a row to open the company. FILTERS sets your own limits. {PRESET_NOTE}{' '}
        {fundFilter && loading ? 'Fundamentals are still loading, so filters on growth, margins, ROE and analyst data only see the companies loaded so far. ' : ''}
        A company with no value for a filtered field is left out. Source: {data.source}{data.asOf ? ` (members as of ${data.asOf})` : ''}.
      </Note>
    </div>
  );
}
