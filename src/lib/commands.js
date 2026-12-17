// Command-line grammar. Pure, so it is unit-tested without a browser.
import { ALIAS, TFS } from './universe.js';

/**
 * Five screens, each with tabs. Typing a ticker opens SECURITY; the short codes are optional
 * shortcuts straight to a tab (Bloomberg-style), so nothing has to be memorized.
 */
// Top-level screens, in the order they appear in the top bar: the security you're on, stock markets,
// the macro picture (rates, currencies, commodities, crypto, economy), funds, and side-by-side comparison.
export const SCREENS = [
  ['SEC', 'SECURITY', 'Type any ticker'], ['MKTS', 'MARKETS', 'MKTS'], ['MACRO', 'MACRO', 'MACRO'],
  ['ETF', 'ETFS', 'ETF'], ['COMP', 'COMPARE', 'COMP <T1> <T2> …'],
];
/** [tab, shortcut codes…] */
// Security tabs: dividends are a section of OVERVIEW (thin for most stocks), and SEC ownership data and
// filings share one tab since both come from regulatory filings.
export const SEC_TABS = [['OVERVIEW', 'DES', 'DVD'], ['CHART', 'GP'], ['FINANCIALS', 'FA'], ['ANALYSTS', 'ANR', 'EE'],
  ['OWNERSHIP & FILINGS', 'HDS', 'INS', 'CF'], ['OPTIONS', 'OMON']];
// MARKETS is the stock market (what's moving, who reports, finding stocks); MACRO is everything else.
export const MKT_TABS = [['INDICES', 'WEI'], ['SECTORS', 'SECT'], ['MOVERS', 'MOST', 'MOVERS'], ['EARNINGS', 'ERN', 'EARNINGS'], ['SCREENER', 'EQS']];
export const MACRO_TABS = [['OVERVIEW', 'BTMM'], ['RATES', 'YCRV'], ['CURRENCIES', 'WCRS', 'FX', 'FXC'], ['COMMODITIES', 'CMDTY'], ['CRYPTO', 'CRYPTO'], ['ECONOMY', 'ECO']];
const codeMap = (tabs) => Object.fromEntries(tabs.flatMap(([t, ...codes]) => codes.map((c) => [c, t])));
export const SEC_CODE = codeMap(SEC_TABS), MKT_CODE = codeMap(MKT_TABS), MACRO_CODE = codeMap(MACRO_TABS);

/** Tabs that apply to an instrument type. */
export function secTabsFor(type) {
  if (type === 'EQUITY') return SEC_TABS.map((t) => t[0]);
  if (type === 'ETF' || type === 'INDEX') return ['OVERVIEW', 'CHART', 'OPTIONS'];
  return ['OVERVIEW', 'CHART'];
}

/** [command, syntax, description, example, group]: the help screen and command-line hints. */
export const FUNCS = [
  ['TICKER', '<TICKER>', 'Open a stock, ETF, index, currency, commodity or crypto. Tabs: overview (with dividends), chart, financials, analysts, ownership & filings, options', 'NVDA', 'SCREENS'],
  ['COMP', 'COMP <T1> <T2> … (up to 6)  ·  RV <T>  ·  CORR', 'Compare funds or stocks: returns, risk and correlation, growth of $10K, calendar years, rolling returns, drawdowns, holdings overlap, valuation. RV <T> opens the valuation tab against its sector peers; CORR compares the major asset classes (stocks, bonds, credit, gold, the dollar)', 'COMP VOO QQQ SCHD', 'SCREENS'],
  ['MKTS', 'MKTS', 'Stock markets: world indices, sectors, S&P 500 movers, earnings calendar, screener', 'MKTS', 'SCREENS'],
  ['MACRO', 'MACRO', 'Macro: Treasury curve, currencies, commodities, crypto, economic data', 'MACRO', 'SCREENS'],
  ['ETF', 'ETF [BONDS|SECTORS|INTL|…]', 'ETF screen: the largest funds by category with fees, assets, returns and risk; risk/return chart; year-by-year ranking', 'ETF', 'SCREENS'],
  ['DES', 'DES · GP · FA · ANR · DVD · HDS · CF · OMON <T>', 'Open a security straight on its overview, chart, financials, analysts, dividends, ownership, filings or options tab', 'ANR AAPL', 'SHORTCUTS'],
  ['WEI', 'WEI · SECT · MOST · ERN · EQS  ·  YCRV · WCRS · CMDTY · CRYPTO · ECO', 'Open MARKETS or MACRO on that tab', 'YCRV', 'SHORTCUTS'],
  ['WATCH', 'WATCH ADD|DEL <T> …  ·  WATCH CLEAR', 'Your own list at the top of the watchlist, saved in this browser (or + WATCH on a security)', 'WATCH ADD PLTR', 'TOOLS'],
  ['NEWS', 'NEWS <T>', 'Headlines for a ticker', 'NEWS AAPL', 'TOOLS'],
  ['EXPORT', 'EXPORT', 'Download the current table as CSV', 'EXPORT', 'TOOLS'],
  ['REFRESH', 'REFRESH  ·  LIVE [ON|OFF]', 'Refresh quotes now, or pause and resume updates', 'REFRESH', 'TOOLS'],
  ['HELP', 'HELP', 'This list', 'HELP', 'TOOLS'],
];

const ALL_CODES = ['COMP', 'MKTS', 'MACRO', 'ETF', 'RV', 'NEWS', 'EXPORT', 'REFRESH', 'LIVE', 'HELP', 'CORR', 'WATCH',
  ...Object.keys(SEC_CODE), ...Object.keys(MKT_CODE), ...Object.keys(MACRO_CODE)];
export const FN = new Set(ALL_CODES);

/**
 * Plain words for the screens and tabs, so nobody has to learn the codes: "movers", "yield curve",
 * "aapl chart" and "compare voo qqq" all work. Whole phrases are matched first, then single words.
 */
const NAV_PHRASES = {
  'TOP GAINERS': 'MOST', 'TOP LOSERS': 'MOST', 'MOST ACTIVE': 'MOST', 'UNUSUAL VOLUME': 'MOST', 'MARKET MOVERS': 'MOST',
  'EARNINGS CALENDAR': 'ERN', 'STOCK SCREENER': 'EQS', 'WORLD INDICES': 'WEI', 'YIELD CURVE': 'YCRV', 'TREASURY CURVE': 'YCRV',
  'INTEREST RATES': 'YCRV', 'ECONOMIC DATA': 'ECO', 'MACRO OVERVIEW': 'BTMM', 'CRUDE OIL': 'CL=F', 'NATURAL GAS': 'NG=F',
  'OPTION CHAIN': 'OMON', 'PRICE TARGETS': 'ANR', 'SEC FILINGS': 'CF', 'FINANCIAL STATEMENTS': 'FA',
};
export const NAV_WORDS = {
  GAINERS: 'MOST', LOSERS: 'MOST', SCREENER: 'EQS', INDICES: 'WEI', INDEXES: 'WEI', SECTORS: 'SECT',
  RATES: 'YCRV', YIELDS: 'YCRV', TREASURIES: 'YCRV', CURVE: 'YCRV', CURRENCIES: 'WCRS', FOREX: 'WCRS', COMMODITIES: 'CMDTY',
  ECONOMY: 'ECO', INFLATION: 'ECO', GDP: 'ECO', UNEMPLOYMENT: 'ECO', ETFS: 'ETF', FUNDS: 'ETF', WATCHLIST: 'WATCH',
  OVERVIEW: 'DES', CHART: 'GP', FINANCIALS: 'FA', ANALYSTS: 'ANR', OWNERSHIP: 'HDS', INSIDERS: 'INS', FILINGS: 'CF',
  DIVIDENDS: 'DVD', OPTIONS: 'OMON', COMPARE: 'COMP', CORRELATION: 'CORR', VALUATION: 'RV',
};
/** Suggestions shown while typing a plain word: [word, what it opens]. */
export const NAV_HINTS = [
  ['MOVERS', 'Markets › Movers: biggest gainers, losers, most active'], ['EARNINGS', 'Markets › Earnings calendar'],
  ['SCREENER', 'Markets › Screener: filter the S&P 500'], ['INDICES', 'Markets › World indices'], ['SECTORS', 'Markets › Sectors'],
  ['MACRO', 'Macro › Overview: yields, dollar, oil, gold, bitcoin'], ['YIELD CURVE', 'Macro › Rates: Treasury curve'],
  ['CURRENCIES', 'Macro › Currencies'], ['COMMODITIES', 'Macro › Commodities'], ['CRYPTO', 'Macro › Crypto'], ['ECONOMY', 'Macro › Economy'],
  ['ETFS', 'ETF themes'], ['OIL', 'WTI crude oil futures'], ['GOLD', 'Gold futures'], ['BITCOIN', 'Bitcoin'],
  ['CHART', 'Chart of the current security'], ['FINANCIALS', 'Financial statements'], ['ANALYSTS', 'Ratings, targets, estimates'],
  ['OWNERSHIP', 'Holders, insiders and SEC filings'], ['OPTIONS', 'Option chain'], ['COMPARE', 'Compare with peers or the S&P 500'],
];
const NOISE = new Set(['<GO>', 'GO', 'US', 'EQUITY', 'INDEX', 'CURNCY', 'COMDTY']);

export const isSym = (x) =>
  /^\^?[A-Z0-9][A-Z0-9.\-]{0,11}(=X|=F)?$/.test(x) && /[A-Z]/.test(x) && !FN.has(x) && !TFS.includes(x);

/** Parse a command line. Function-last order (AAPL DES) and Bloomberg-style suffixes (AAPL US EQUITY) work. */
export function parse(raw) {
  let s = (raw || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!s) return null;
  if (NAV_PHRASES[s]) s = NAV_PHRASES[s];
  else for (const [ph, code] of Object.entries(NAV_PHRASES)) if (s.startsWith(ph + ' ') || s.endsWith(' ' + ph)) { s = s.replace(ph, code); break; }
  let t = s.split(' ');
  // "EE US" / "COMP US EQUITY": a market suffix marks the first word as a ticker even if it's also a function name
  if (t.length > 1 && t.slice(1).every((x) => NOISE.has(x) && x !== 'GO' && x !== '<GO>') && /^[A-Z][A-Z0-9.\-]*$/.test(t[0]))
    return { raw: s, fn: 'TICKER', args: [ALIAS[t[0]] || t[0]], syms: [ALIAS[t[0]] || t[0]], tf: null, nums: [] };
  if (t.length > 1) t = t.filter((x) => !NOISE.has(x));
  t = t.map((x) => ALIAS[x] || NAV_WORDS[x] || x);
  if (t.length >= 2 && !FN.has(t[0]) && FN.has(t[t.length - 1])) t = [t[t.length - 1], ...t.slice(0, -1)];
  const isFn = FN.has(t[0]);
  const fn = isFn ? t[0] : t.length === 1 && isSym(t[0]) ? 'TICKER' : null;
  const args = isFn ? t.slice(1) : t;
  return {
    raw: s, fn, args, syms: args.filter(isSym),
    tf: args.find((a) => TFS.includes(a)) || null,
    nums: args.filter((a) => /^-?\d+(\.\d+)?$/.test(a)).map(Number),
  };
}
