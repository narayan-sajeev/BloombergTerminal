// Command-line grammar. Pure, so it is unit-tested without a browser.
import { ALIAS, TFS } from './universe.js';

/**
 * Five screens, each with tabs. Typing a ticker opens SECURITY; the short codes are optional
 * shortcuts straight to a tab (Bloomberg-style), so nothing has to be memorized.
 */
export const SCREENS = [
  ['SEC', 'SECURITY', 'Type any ticker'], ['COMP', 'COMPARE', 'COMP <T1> <T2> …'], ['MKTS', 'MARKETS', 'MKTS'],
  ['ETF', 'ETFS', 'ETF'], ['PORT', 'PORTFOLIO', 'PORT'],
];
/** [tab, shortcut codes…] */
export const SEC_TABS = [['OVERVIEW', 'DES'], ['CHART', 'GP'], ['FINANCIALS', 'FA'], ['ANALYSTS', 'ANR', 'EE'], ['OWNERSHIP', 'HDS', 'INS'],
  ['DIVIDENDS', 'DVD'], ['FILINGS', 'CF'], ['OPTIONS', 'OMON'], ['BACKTEST', 'BT']];
export const MKT_TABS = [['INDICES', 'WEI'], ['SECTORS', 'SECT'], ['RATES', 'YCRV'], ['CURRENCIES', 'WCRS', 'FX', 'FXC'], ['COMMODITIES', 'CMDTY'],
  ['CRYPTO', 'CRYPTO'], ['ECONOMY', 'ECO'], ['SCREENER', 'EQS']];
export const PORT_TABS = [['HOLDINGS', 'PORT'], ['RISK', 'RISK'], ['EVENTS', 'EVTS']];
const codeMap = (tabs) => Object.fromEntries(tabs.flatMap(([t, ...codes]) => codes.map((c) => [c, t])));
export const SEC_CODE = codeMap(SEC_TABS), MKT_CODE = codeMap(MKT_TABS), PORT_CODE = codeMap(PORT_TABS);

/** Tabs that apply to an instrument type. */
export function secTabsFor(type) {
  if (type === 'EQUITY') return SEC_TABS.map((t) => t[0]);
  if (type === 'ETF') return ['OVERVIEW', 'CHART', 'DIVIDENDS', 'OPTIONS', 'BACKTEST'];
  if (type === 'INDEX') return ['OVERVIEW', 'CHART', 'OPTIONS', 'BACKTEST'];
  return ['OVERVIEW', 'CHART', 'BACKTEST'];
}

/** [command, syntax, description, example, group]: the help screen and command-line hints. */
export const FUNCS = [
  ['TICKER', '<TICKER>', 'Open a stock, ETF, index, currency, commodity or crypto. Tabs: overview, chart, financials, analysts, ownership, dividends, filings, options, backtest', 'NVDA', 'SCREENS'],
  ['COMP', 'COMP <T1> <T2> … (up to 6)', 'Compare funds or stocks: returns to inception, risk, growth of $10K, calendar years, rolling returns, drawdowns, holdings overlap, valuation', 'COMP VOO QQQ SCHD', 'SCREENS'],
  ['MKTS', 'MKTS', 'Markets: world indices, sectors, rates, currencies, commodities, crypto, economy, S&P 500 screener', 'MKTS', 'SCREENS'],
  ['ETF', 'ETF [BONDS|SECTORS|INTL|…]', 'ETF screen: the largest funds by category with fees, assets, returns and risk; risk/return chart; year-by-year ranking', 'ETF', 'SCREENS'],
  ['PORT', 'PORT  ·  PORT BUY|SELL <T> <SH> [PX]  ·  PORT DEL <T>  ·  PORT RESET  ·  PORT CLEAR', 'Portfolio: holdings and P&L, risk, upcoming earnings and dividends', 'PORT', 'SCREENS'],
  ['DES', 'DES · GP · FA · ANR · DVD · HDS · CF · OMON <T>', 'Open a security straight on its overview, chart, financials, analysts, dividends, ownership, filings or options tab', 'ANR AAPL', 'SHORTCUTS'],
  ['BT', 'BT <T> [SMA|RSI|MACD] [params] [MAX]', 'Backtest tab with a strategy and parameters, e.g. BT SPY SMA 20 100; add MAX to test over the full history', 'BT SPY SMA', 'SHORTCUTS'],
  ['WEI', 'WEI · SECT · YCRV · WCRS · CMDTY · CRYPTO · ECO · EQS', 'Open MARKETS on that tab', 'YCRV', 'SHORTCUTS'],
  ['RISK', 'RISK [BENCH] · EVTS', 'Open PORTFOLIO on the risk or events tab', 'RISK', 'SHORTCUTS'],
  ['RV', 'RV [T1 T2 …]', 'Compare valuation; with one ticker, uses its largest same-sector peers', 'RV MSFT', 'SHORTCUTS'],
  ['NEWS', 'NEWS <T>', 'Headlines for a ticker', 'NEWS AAPL', 'TOOLS'],
  ['EXPORT', 'EXPORT', 'Download the current table as CSV', 'EXPORT', 'TOOLS'],
  ['REFRESH', 'REFRESH  ·  LIVE [ON|OFF]', 'Refresh quotes now, or pause and resume updates', 'REFRESH', 'TOOLS'],
  ['HELP', 'HELP', 'This list', 'HELP', 'TOOLS'],
];

const ALL_CODES = ['COMP', 'MKTS', 'ETF', 'PORT', 'RV', 'NEWS', 'EXPORT', 'REFRESH', 'LIVE', 'HELP', 'CORR',
  ...Object.keys(SEC_CODE), ...Object.keys(MKT_CODE), ...Object.keys(PORT_CODE)];
export const FN = new Set(ALL_CODES);
export const STRAT_NAMES = ['SMA', 'RSI', 'MACD'];
const NOISE = new Set(['<GO>', 'GO', 'US', 'EQUITY', 'INDEX', 'CURNCY', 'COMDTY']);

export const isSym = (x) =>
  /^\^?[A-Z0-9][A-Z0-9.\-]{0,11}(=X|=F)?$/.test(x) && /[A-Z]/.test(x) && !FN.has(x) && !TFS.includes(x) && !STRAT_NAMES.includes(x);

/** Parse a command line. Function-last order (AAPL DES) and Bloomberg-style suffixes (AAPL US EQUITY) work. */
export function parse(raw) {
  const s = (raw || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!s) return null;
  let t = s.split(' ');
  // "EE US" / "COMP US EQUITY": a market suffix marks the first word as a ticker even if it's also a function name
  if (t.length > 1 && t.slice(1).every((x) => NOISE.has(x) && x !== 'GO' && x !== '<GO>') && /^[A-Z][A-Z0-9.\-]*$/.test(t[0]))
    return { raw: s, fn: 'TICKER', args: [ALIAS[t[0]] || t[0]], syms: [ALIAS[t[0]] || t[0]], tf: null, strat: null, nums: [] };
  if (t.length > 1) t = t.filter((x) => !NOISE.has(x));
  t = t.map((x) => ALIAS[x] || x);
  if (t.length >= 2 && !FN.has(t[0]) && FN.has(t[t.length - 1])) t = [t[t.length - 1], ...t.slice(0, -1)];
  const isFn = FN.has(t[0]);
  const fn = isFn ? t[0] : t.length === 1 && isSym(t[0]) ? 'TICKER' : null;
  const args = isFn ? t.slice(1) : t;
  return {
    raw: s, fn, args, syms: args.filter(isSym),
    tf: args.find((a) => TFS.includes(a)) || null, strat: args.find((a) => STRAT_NAMES.includes(a)) || null,
    nums: args.filter((a) => /^-?\d+(\.\d+)?$/.test(a)).map(Number),
  };
}
