// DES: security description, valuation, trading statistics and calendar-year returns.
import React, { useEffect, useState } from 'react';
import { getMeta, getBars, quote, priceStats, dps, getFin, ensureFin, valuation, betaVs, dividendTTM, uniEntry, isLive, isSimSym, S } from '../lib/data.js';
import { calendarReturns } from '../lib/analytics.js';
import { fx, fsg, fpct, frac, fbig, fmult, cls, dateLabel } from '../lib/format.js';
import { BENCH } from '../lib/universe.js';
import { KV, Spark, Note, Bar } from '../ui.jsx';
import { EXP } from '../lib/exporter.js';
import { ensureProfile, getProfile, RATING_LABEL } from '../lib/funds.js';

/** Statements for a ticker: undefined while loading. */
export function useFin(sym) {
  const [, force] = useState(0);
  useEffect(() => { let on = true; ensureFin(sym).then(() => on && force((x) => x + 1)); return () => { on = false; }; }, [sym]);
  return getFin(sym);
}

export function DESView({ sym, tick, onCmd }) {
  const [, force] = useState(0);
  useEffect(() => { let on = true; if (getMeta(sym).type === 'EQUITY') ensureProfile(sym).then(() => on && force((x) => x + 1)); return () => { on = false; }; }, [sym]);
  const pr = getProfile(sym), an = pr && pr.analyst, ps = (pr && pr.stats) || {}, nx = pr && pr.estimates && pr.estimates.next;
  const f = useFin(sym), live = isLive(), m = getMeta(sym), b = getBars(sym), q = quote(sym), st = priceStats(b), dp = dps(sym);
  const v = m.type === 'EQUITY' && f ? valuation(sym, q.last) : null, u = uniEntry(sym), P = f && f.profile, div = dividendTTM(sym);
  const beta = betaVs(sym), cal = calendarReturns(b, 'ac').slice(-8), bench = calendarReturns(getBars(BENCH), 'ac');
  const benchBy = Object.fromEntries(bench.map((x) => [x.year, x.ret]));
  const calMax = Math.max(...cal.map((x) => Math.abs(x.ret)), 1);

  const price = [
    ['LAST', fx(q.last, dp)], ['CHANGE', `${fsg(q.chg, dp)} (${fpct(q.pct)})`, cls(q.chg)], ['52W HIGH', fx(st.hi, dp)], ['52W LOW', fx(st.lo, dp)],
    ['1 MONTH', fpct(st.r1m), cls(st.r1m)], ['3 MONTHS', fpct(st.r3m), cls(st.r3m)], ['YEAR TO DATE', fpct(st.ytd), cls(st.ytd)],
    ['1 YEAR', fpct(st.r1y), cls(st.r1y)], ['3 YEARS', fpct(st.r3y), cls(st.r3y)],
  ];
  let mid;
  if (m.type === 'EQUITY') {
    if (f === undefined) mid = <KV title="VALUATION" rows={[['LOADING SEC EDGAR…', '']]} />;
    else if (!v) mid = <KV title="VALUATION" rows={[['FINANCIALS', (S.finErr[sym] || 'not available').slice(0, 60)]]} />;
    else mid = <KV title={`VALUATION · TTM TO ${dateLabel(v.ttmAsOf)}`} rows={[
      ['MARKET CAP', fbig(v.mcap)], ['ENTERPRISE VALUE', fbig(v.ev)], ['P/E', fmult(v.pe), '', 'Price / trailing-12-month diluted EPS'],
      ['EV / EBITDA', fmult(v.evE)], ['EV / SALES', fmult(v.evS)], ['P/B', fmult(v.pb)], ['FCF YIELD', frac(v.fcfy, 2)],
      ['DIVIDEND YIELD', div ? frac(div.yld, 2) : '—', '', 'Trailing 12 months of dividends / price'],
      ['EPS (TTM)', v.eps == null ? '—' : '$' + v.eps.toFixed(2)], ['GROSS MARGIN', frac(v.gm)], ['OPERATING MARGIN', frac(v.om)],
      ['NET MARGIN', frac(v.nm)], ['ROE', frac(v.roe)], ['DEBT / EQUITY', v.de == null ? '—' : v.de.toFixed(2) + 'x'],
      ['REVENUE GROWTH (FY)', v.g == null ? '—' : fpct(v.g * 100, 1), cls(v.g)],
    ]} />;
  } else {
    mid = <KV title="INSTRUMENT" rows={[['TYPE', m.type], ['EXCHANGE', m.exch || '—'], ['CURRENCY', m.ccy || '—'],
      div && div.amt ? ['DISTRIBUTION YIELD', frac(div.yld, 2), '', 'Trailing 12 months'] : null]} />;
  }
  const prof = m.type === 'EQUITY' ? [
    ['GICS SECTOR', u ? u.sector : '—', '', 'From the S&P 500 constituent list'],
    u ? ['S&P 500 WEIGHT', `${u.weight.toFixed(2)}% (#${u.rank})`] : ['S&P 500', 'not a member'],
    ['INDUSTRY (SEC SIC)', P && P.sic ? P.sic : '—'], ['HEADQUARTERS', P && P.city ? `${P.city}, ${P.state || ''}` : '—'],
    ['FISCAL YEAR END', P && P.fye ? `${P.fye.slice(0, 2)}/${P.fye.slice(2)}` : '—'], ['SHARES OUT', f && f.sharesOut ? fbig(f.sharesOut) : '—'],
    ['EXCHANGE', m.exch || '—'],
  ] : [['NAME', m.name], ['TYPE', m.type]];
  const trading = [
    ['AVG VOLUME (30D)', st.avgV ? fbig(st.avgV) : 'n/a'], ['REALIZED VOL (20D)', st.rv.toFixed(1) + '%'],
    [`BETA vs ${BENCH} (2Y)`, beta == null ? '—' : beta.toFixed(2), '', 'Daily returns over the last two years'], ['HISTORY', `${b[0].t} → ${b[b.length - 1].t}`],
  ];
  const ab = pr && pr.about, longDesc = ab && ab.summary ? ab.summary.split('. ').slice(0, 3).join('. ').replace(/\.?$/, '.') : null;
  const desc = longDesc || (m.known ? m.desc : P ? `${P.name}. SEC industry classification: ${P.sic || 'n/a'}.` : m.name);
  const pos = st.hi > st.lo ? Math.min(1, Math.max(0, (q.last - st.lo) / (st.hi - st.lo))) : 0.5;
  EXP.view = () => ({ name: `DES_${sym}`, header: ['field', 'value'], rows: [...price, ...trading].map((r) => [r[0], r[1]]) });

  return (
    <div>
      {(isSimSym(sym) || (pr && pr.about && pr.about.industry)) && <div className="sub">{pr && pr.about && pr.about.industry && <span className="dim">{pr.about.sector} · {pr.about.industry}</span>}{isSimSym(sym) && <span className="neg">NO LIVE DATA · SIMULATED</span>}</div>}
      <div className="desg">
        <KV title="PRICE & RETURNS" rows={price} />
        {mid}
        <div><KV title="PROFILE" rows={prof} /><KV title="TRADING" rows={trading} />
          {m.type === 'EQUITY' && <KV title="STREET" rows={pr === undefined ? [['LOADING…', '']] : pr === null ? [['NEEDS THE DATA SERVER', '']] : [
            ['CONSENSUS', an ? `${RATING_LABEL(an.mean)} (${an.mean ? an.mean.toFixed(2) : '—'}, ${an.n || '?'} analysts)` : '—', an && an.mean <= 2.5 ? 'pos' : an && an.mean > 3.5 ? 'neg' : 'amb', 'ANR for the detail'],
            ['MEAN TARGET', an && an.tgtMean ? `${fx(an.tgtMean, dp)} (${fpct((an.tgtMean / q.last - 1) * 100, 1)})` : '—', an && an.tgtMean ? cls(an.tgtMean - q.last) : ''],
            ['FORWARD P/E', ps.forwardPE ? ps.forwardPE.toFixed(1) + 'x' : '—', '', 'Price / next fiscal year consensus EPS'],
            ['NEXT EARNINGS', nx && nx.earnings && nx.earnings[0] ? dateLabel(nx.earnings[0]) : '—', '', 'EE for estimates'],
            ['SHORT % OF FLOAT', frac(ps.shortFloat, 2), ps.shortFloat > 0.1 ? 'neg' : ''],
          ]} />}
        </div>
        <div>
          <div className="kvh">DESCRIPTION</div><div className="descr">{desc}</div>
          <div className="kvh">1-YEAR PRICE</div><Spark vals={b.slice(-252).map((x) => x.c)} />
          <div className="kvh">52-WEEK RANGE</div>
          <div className="rng"><i style={{ left: `calc(${(pos * 100).toFixed(1)}% - 1px)` }} /></div>
          <div className="kvr"><span>{fx(st.lo, dp)}</span><span className="dim">{(pos * 100).toFixed(0)}% of range</span><span>{fx(st.hi, dp)}</span></div>
        </div>
      </div>
      <div className="kvh" style={{ margin: '4px 6px' }}>CALENDAR-YEAR TOTAL RETURNS vs {BENCH}</div>
      <div className="tsc"><table className="t" style={{ maxWidth: 640 }}>
        <thead><tr><th className="l">YEAR</th><th>{sym}</th><th className="l" /><th>{BENCH}</th><th>DIFFERENCE</th></tr></thead>
        <tbody>{cal.slice().reverse().map((c) => {
          const bm = benchBy[c.year], dd = bm == null ? null : c.ret - bm;
          return <tr key={c.year}><td className="l">{c.year}{c.ytd ? ' YTD' : c.partial ? ' (part)' : ''}</td><td className={cls(c.ret)}>{fpct(c.ret, 1)}</td><td className="l"><Bar v={c.ret} max={calMax} w={120} /></td><td className={cls(bm)}>{fpct(bm, 1)}</td><td className={cls(dd)}>{dd == null ? '—' : fsg(dd, 1) + 'pp'}</td></tr>;
        })}</tbody>
      </table></div>
      <Note>{live
        ? `Prices: Yahoo Finance (may be delayed). Returns use dividend-adjusted closes where available. Fundamentals: SEC EDGAR 10-K/10-Q XBRL${f && f.asOf ? `, latest filing ${f.asOf}` : ''}. Sector and index weight: ${S.universe.source}${S.universe.asOf ? ` as of ${S.universe.asOf}` : ''}.`
        : 'Simulated prices and fundamentals. Descriptions are reference text.'}</Note>
    </div>
  );
}
