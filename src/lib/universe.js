// The instruments the terminal loads by default, and why.

export const TFS = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '2Y', '5Y', '10Y'];
// Everything here is a deliberate choice; the reasoning is shown in the UI next to each list.

/** Pane 1: one headline benchmark per region, then rates, FX, commodities and crypto. */
export const WATCH = [
  { g: 'US EQUITY', syms: ['^GSPC', '^DJI', '^IXIC', '^RUT', '^VIX'] },
  { g: 'EUROPE', syms: ['^STOXX50E', '^FTSE', '^GDAXI'] },
  { g: 'ASIA-PACIFIC', syms: ['^N225', '^HSI'] },
  { g: 'RATES & FX', syms: ['^TNX', 'DX-Y.NYB', 'EURUSD=X', 'USDJPY=X'] },
  { g: 'COMMODITIES & CRYPTO', syms: ['GC=F', 'CL=F', 'BTC-USD'] },
];
/** How many of the largest ETFs (by assets under management) the watchlist shows. */
export const WATCH_ETFS = 5;
export const WATCH_NOTE =
  'Headline benchmark for each region, the U.S. 10-year yield, the dollar index, the two most traded dollar pairs, gold, WTI crude and bitcoin. ' +
  'Below them: the five largest U.S.-listed ETFs by assets and the ten largest S&P 500 companies by index weight.';

/** Benchmark used for beta, relative returns and the model portfolio comparison. */
export const BENCH = 'SPY';

/** CORR default: one liquid ETF per major asset class. */
export const CROSS_ASSET = [
  ['SPY', 'US large cap'], ['QQQ', 'US growth'], ['IWM', 'US small cap'], ['EFA', 'Intl developed'],
  ['EEM', 'Emerging mkts'], ['TLT', '20Y+ Treasuries'], ['HYG', 'High yield'], ['GLD', 'Gold'],
  ['USO', 'Crude oil'], ['UUP', 'US dollar'],
];

/** SECT: the eleven Select Sector SPDRs, which partition the S&P 500 by GICS sector. */
export const SECTOR_ETFS = [
  ['XLK', 'Information Technology'], ['XLF', 'Financials'], ['XLV', 'Health Care'], ['XLY', 'Consumer Discretionary'],
  ['XLC', 'Communication Services'], ['XLI', 'Industrials'], ['XLP', 'Consumer Staples'], ['XLE', 'Energy'],
  ['XLU', 'Utilities'], ['XLRE', 'Real Estate'], ['XLB', 'Materials'],
];

/** FXC: the G10 currencies with the deepest markets. usd(price) = U.S. dollars per one unit of the currency. */
export const FX_CCYS = [
  { c: 'USD', name: 'US dollar' },
  { c: 'EUR', name: 'Euro', sym: 'EURUSD=X', usd: (p) => p },
  { c: 'JPY', name: 'Japanese yen', sym: 'USDJPY=X', usd: (p) => 1 / p },
  { c: 'GBP', name: 'British pound', sym: 'GBPUSD=X', usd: (p) => p },
  { c: 'CHF', name: 'Swiss franc', sym: 'USDCHF=X', usd: (p) => 1 / p },
  { c: 'CAD', name: 'Canadian dollar', sym: 'USDCAD=X', usd: (p) => 1 / p },
  { c: 'AUD', name: 'Australian dollar', sym: 'AUDUSD=X', usd: (p) => p },
];

/** ECO: the indicators that move U.S. rates and equities most, grouped as a macro desk would. */
export const ECO = [
  { g: 'POLICY & RATES', id: 'DFF', name: 'Fed funds rate (effective)', tf: 'level', unit: '%' },
  { g: 'POLICY & RATES', id: 'T10Y2Y', name: '10Y – 2Y Treasury spread', tf: 'level', unit: '%' },
  { g: 'POLICY & RATES', id: 'DFII10', name: '10Y real yield (TIPS)', tf: 'level', unit: '%' },
  { g: 'POLICY & RATES', id: 'T10YIE', name: '10Y breakeven inflation', tf: 'level', unit: '%' },
  { g: 'INFLATION', id: 'CPIAUCSL', name: 'CPI, year over year', tf: 'yoy', unit: '%' },
  { g: 'INFLATION', id: 'CPILFESL', name: 'Core CPI, year over year', tf: 'yoy', unit: '%' },
  { g: 'INFLATION', id: 'PCEPILFE', name: 'Core PCE, year over year', tf: 'yoy', unit: '%' },
  { g: 'LABOR', id: 'UNRATE', name: 'Unemployment rate', tf: 'level', unit: '%' },
  { g: 'LABOR', id: 'PAYEMS', name: 'Nonfarm payrolls, monthly change', tf: 'diff', unit: 'K' },
  { g: 'LABOR', id: 'ICSA', name: 'Initial jobless claims', tf: 'level', unit: 'K', scale: 0.001 },
  { g: 'GROWTH', id: 'A191RL1Q225SBEA', name: 'Real GDP, q/q annualized', tf: 'level', unit: '%' },
  { g: 'GROWTH', id: 'INDPRO', name: 'Industrial production, y/y', tf: 'yoy', unit: '%' },
  { g: 'GROWTH', id: 'RSAFS', name: 'Retail sales, y/y', tf: 'yoy', unit: '%' },
  { g: 'GROWTH', id: 'UMCSENT', name: 'Consumer sentiment (UMich)', tf: 'level', unit: '' },
];

/** Model portfolio: $100,000 across the ten largest S&P 500 companies, weighted by index weight. */
export const MODEL = { n: 10, notional: 100000, lookback: 252 };

/** Used only when the IVV holdings file is unavailable and in simulated mode. Approximate, dated. */
export const FALLBACK_TOP = {
  asOf: '2025-11',
  source: 'Built-in snapshot (approximate, Nov 2025)',
  holdings: [
    ['NVDA', 'NVIDIA', 'Information Technology', 8.0], ['AAPL', 'Apple', 'Information Technology', 7.0],
    ['MSFT', 'Microsoft', 'Information Technology', 6.4], ['GOOGL', 'Alphabet', 'Communication Services', 5.5],
    ['AMZN', 'Amazon.com', 'Consumer Discretionary', 3.8], ['AVGO', 'Broadcom', 'Information Technology', 2.8],
    ['META', 'Meta Platforms', 'Communication Services', 2.6], ['TSLA', 'Tesla', 'Consumer Discretionary', 2.1],
    ['BRK-B', 'Berkshire Hathaway', 'Financials', 1.6], ['JPM', 'JPMorgan Chase', 'Financials', 1.5],
  ].map(([sym, name, sector, weight]) => ({ sym, name, sector, weight })),
};

export const ALIAS = {
  SPX: '^GSPC', INDU: '^DJI', DJIA: '^DJI', CCMP: '^IXIC', NDX: '^NDX', RTY: '^RUT', VIX: '^VIX',
  SX5E: '^STOXX50E', UKX: '^FTSE', DAX: '^GDAXI', NKY: '^N225', HSI: '^HSI', TNX: '^TNX', US10Y: '^TNX',
  DXY: 'DX-Y.NYB', EURUSD: 'EURUSD=X', USDJPY: 'USDJPY=X', GBPUSD: 'GBPUSD=X', XAU: 'GC=F', GOLD: 'GC=F',
  WTI: 'CL=F', CL1: 'CL=F', BRENT: 'BZ=F', CO1: 'BZ=F', XAG: 'SI=F', SILVER: 'SI=F', NATGAS: 'NG=F', COPPER: 'HG=F',
  ETHUSD: 'ETH-USD', USDCAD: 'USDCAD=X', AUDUSD: 'AUDUSD=X', USDCHF: 'USDCHF=X', USDCNY: 'USDCNY=X', BTCUSD: 'BTC-USD', 'BRK.B': 'BRK-B', BRKB: 'BRK-B', FB: 'META',
};

/**
 * Reference data: names, types and descriptions for the default instruments. The px/vol/beta
 * values only drive the simulated engine (used when the data server isn't running).
 */
export const REF = {
  '^GSPC': ['S&P 500', 'INDEX', 6800, 0.17, 1, 'Capitalization-weighted index of 500 leading U.S. companies; the standard benchmark for U.S. large-cap equities.'],
  '^DJI': ['Dow Jones Industrial Average', 'INDEX', 47000, 0.16, 0.92, 'Price-weighted index of 30 large U.S. blue-chip companies.'],
  '^IXIC': ['Nasdaq Composite', 'INDEX', 23000, 0.22, 1.15, 'Capitalization-weighted index of all common stocks listed on the Nasdaq exchange; technology-heavy.'],
  '^NDX': ['Nasdaq-100', 'INDEX', 25000, 0.23, 1.18, 'The 100 largest non-financial companies listed on Nasdaq.'],
  '^RUT': ['Russell 2000', 'INDEX', 2450, 0.23, 1.15, 'Index of roughly 2,000 small-capitalization U.S. companies.'],
  '^VIX': ['Cboe Volatility Index', 'INDEX', 16, 0.9, -3.5, 'Market expectation of 30-day S&P 500 volatility, derived from index option prices.'],
  '^STOXX50E': ['EURO STOXX 50', 'INDEX', 5700, 0.17, 0.72, 'Blue-chip index of 50 large companies from eurozone countries.'],
  '^FTSE': ['FTSE 100', 'INDEX', 9700, 0.14, 0.55, 'Capitalization-weighted index of the 100 largest companies listed on the London Stock Exchange.'],
  '^GDAXI': ['DAX', 'INDEX', 24000, 0.18, 0.8, 'Total-return index of 40 major German companies listed in Frankfurt.'],
  '^N225': ['Nikkei 225', 'INDEX', 50000, 0.21, 0.62, 'Price-weighted index of 225 large companies on the Tokyo Stock Exchange Prime Market.'],
  '^HSI': ['Hang Seng Index', 'INDEX', 26000, 0.24, 0.6, 'Free-float capitalization-weighted index of the largest companies listed in Hong Kong.'],
  '^TNX': ['U.S. 10-Year Treasury Yield', 'RATE', 4.15, 0.22, 0.25, 'Yield on the benchmark 10-year U.S. Treasury note, in percent.'],
  'DX-Y.NYB': ['U.S. Dollar Index', 'INDEX', 99, 0.07, -0.1, 'Value of the U.S. dollar against a basket of six major currencies, led by the euro.'],
  'EURUSD=X': ['Euro / U.S. Dollar', 'FX', 1.16, 0.075, 0.08, 'Spot exchange rate: U.S. dollars per euro.'],
  'USDJPY=X': ['U.S. Dollar / Japanese Yen', 'FX', 155, 0.09, 0.15, 'Spot exchange rate: Japanese yen per U.S. dollar.'],
  'GBPUSD=X': ['British Pound / U.S. Dollar', 'FX', 1.33, 0.08, 0.1, 'Spot exchange rate: U.S. dollars per pound.'],
  'USDCHF=X': ['U.S. Dollar / Swiss Franc', 'FX', 0.8, 0.08, 0.05, 'Spot exchange rate: Swiss francs per U.S. dollar.'],
  'USDCAD=X': ['U.S. Dollar / Canadian Dollar', 'FX', 1.38, 0.06, -0.1, 'Spot exchange rate: Canadian dollars per U.S. dollar.'],
  'AUDUSD=X': ['Australian Dollar / U.S. Dollar', 'FX', 0.66, 0.1, 0.3, 'Spot exchange rate: U.S. dollars per Australian dollar.'],
  'GC=F': ['Gold futures', 'FUT', 4200, 0.16, 0.1, 'COMEX gold futures, front contract, in dollars per troy ounce.'],
  'CL=F': ['WTI crude oil futures', 'FUT', 60, 0.35, 0.4, 'NYMEX West Texas Intermediate crude futures, front contract, dollars per barrel.'],
  'BTC-USD': ['Bitcoin / U.S. Dollar', 'CRYPTO', 90000, 0.5, 1.3, 'Bitcoin spot price in U.S. dollars.'],
  SPY: ['SPDR S&P 500 ETF Trust', 'ETF', 680, 0.17, 1, 'Tracks the S&P 500 index.'],
  QQQ: ['Invesco QQQ Trust', 'ETF', 610, 0.22, 1.15, 'Tracks the Nasdaq-100 index.'],
  IWM: ['iShares Russell 2000 ETF', 'ETF', 245, 0.23, 1.15, 'Tracks the Russell 2000 small-cap index.'],
  EFA: ['iShares MSCI EAFE ETF', 'ETF', 95, 0.15, 0.75, 'Large and mid-cap stocks in developed markets outside the U.S. and Canada.'],
  EEM: ['iShares MSCI Emerging Markets ETF', 'ETF', 55, 0.18, 0.7, 'Large and mid-cap emerging-market stocks.'],
  TLT: ['iShares 20+ Year Treasury Bond ETF', 'ETF', 89, 0.15, -0.1, 'U.S. Treasury bonds with more than 20 years to maturity.'],
  HYG: ['iShares iBoxx $ High Yield Corporate Bond ETF', 'ETF', 80, 0.07, 0.35, 'U.S. dollar high-yield corporate bonds.'],
  GLD: ['SPDR Gold Shares', 'ETF', 390, 0.16, 0.1, 'Backed by physical gold bullion.'],
  USO: ['United States Oil Fund', 'ETF', 72, 0.35, 0.4, 'Tracks front-month WTI crude oil futures.'],
  UUP: ['Invesco DB US Dollar Index Bullish Fund', 'ETF', 27, 0.07, -0.1, 'Long U.S. dollar futures against a basket of major currencies.'],
  XLK: ['Technology Select Sector SPDR', 'ETF', 290, 0.24, 1.2, 'S&P 500 information technology sector.'],
  XLF: ['Financial Select Sector SPDR', 'ETF', 53, 0.18, 1.05, 'S&P 500 financials sector.'],
  XLV: ['Health Care Select Sector SPDR', 'ETF', 150, 0.15, 0.7, 'S&P 500 health care sector.'],
  XLY: ['Consumer Discretionary Select Sector SPDR', 'ETF', 235, 0.22, 1.15, 'S&P 500 consumer discretionary sector.'],
  XLC: ['Communication Services Select Sector SPDR', 'ETF', 115, 0.2, 1.05, 'S&P 500 communication services sector.'],
  XLI: ['Industrial Select Sector SPDR', 'ETF', 155, 0.17, 1, 'S&P 500 industrials sector.'],
  XLP: ['Consumer Staples Select Sector SPDR', 'ETF', 78, 0.13, 0.55, 'S&P 500 consumer staples sector.'],
  XLE: ['Energy Select Sector SPDR', 'ETF', 90, 0.27, 0.8, 'S&P 500 energy sector.'],
  XLU: ['Utilities Select Sector SPDR', 'ETF', 85, 0.16, 0.5, 'S&P 500 utilities sector.'],
  XLRE: ['Real Estate Select Sector SPDR', 'ETF', 41, 0.19, 0.85, 'S&P 500 real estate sector.'],
  XLB: ['Materials Select Sector SPDR', 'ETF', 90, 0.18, 0.95, 'S&P 500 materials sector.'],
  NVDA: ['NVIDIA Corporation', 'EQUITY', 180, 0.5, 1.7, 'Designs GPUs, data-center accelerators, networking and software platforms used for AI training and inference, gaming, visualization and automotive.'],
  AAPL: ['Apple Inc.', 'EQUITY', 260, 0.26, 1.1, 'Designs and sells smartphones, personal computers, tablets, wearables and accessories, alongside a services business spanning app distribution, cloud storage, payments and subscriptions.'],
  MSFT: ['Microsoft Corporation', 'EQUITY', 480, 0.25, 0.95, 'Develops operating systems, productivity software and cloud computing services across productivity and business processes, intelligent cloud and personal computing.'],
  GOOGL: ['Alphabet Inc.', 'EQUITY', 300, 0.3, 1.05, 'Parent of Google search and advertising, YouTube, Android, Google Cloud and longer-dated ventures.'],
  AMZN: ['Amazon.com, Inc.', 'EQUITY', 230, 0.32, 1.2, 'Runs online retail marketplaces, subscriptions and advertising, and provides cloud infrastructure through Amazon Web Services.'],
  AVGO: ['Broadcom Inc.', 'EQUITY', 350, 0.42, 1.4, 'Designs semiconductors for networking, data centers, broadband and wireless, and sells infrastructure software.'],
  META: ['Meta Platforms, Inc.', 'EQUITY', 650, 0.38, 1.25, 'Operates Facebook, Instagram, WhatsApp and Messenger, funded mainly by advertising, and invests in AI and mixed-reality hardware.'],
  TSLA: ['Tesla, Inc.', 'EQUITY', 420, 0.6, 2, 'Designs and manufactures electric vehicles and battery energy-storage systems, and develops driver-assistance software.'],
  'BRK-B': ['Berkshire Hathaway Inc.', 'EQUITY', 500, 0.17, 0.85, 'Holding company with insurance, railroad, utility and manufacturing subsidiaries and a large equity portfolio.'],
  JPM: ['JPMorgan Chase & Co.', 'EQUITY', 300, 0.22, 1.05, 'Diversified bank offering consumer and community banking, corporate and investment banking, commercial banking and asset and wealth management.'],
};

/** Sector defaults that shape simulated fundamentals (price/sales, gross margin, operating margin, growth, dividend yield). */
export const SECTOR_PROFILE = {
  'Information Technology': [12, 0.65, 0.35, 0.15, 0.006],
  'Communication Services': [7, 0.6, 0.3, 0.12, 0.005],
  'Consumer Discretionary': [3, 0.4, 0.1, 0.08, 0.004],
  Financials: [3.5, 0.6, 0.35, 0.06, 0.02],
  'Health Care': [4, 0.6, 0.2, 0.06, 0.015],
  Industrials: [2.5, 0.32, 0.14, 0.05, 0.015],
  'Consumer Staples': [2, 0.38, 0.15, 0.04, 0.025],
  Energy: [1.4, 0.3, 0.14, 0.02, 0.035],
  Utilities: [2.5, 0.4, 0.22, 0.04, 0.03],
  'Real Estate': [8, 0.6, 0.3, 0.04, 0.035],
  Materials: [2, 0.3, 0.14, 0.03, 0.02],
};

// ---------------------------------------------------------------- funds
/**
 * ETF universe for the ETF screener and comparisons. Each category holds the largest, most
 * liquid U.S.-listed funds for that exposure, so the screen covers what investors actually use
 * rather than an arbitrary pick. The LARGEST tab is ranked live by assets under management.
 * `er` is a built-in expense ratio used only when Yahoo doesn't return one (approximate).
 */
export const ETF_CATS = [
  { k: 'US EQUITY', why: 'Broad U.S. market, size and style funds', etfs: [
    ['SPY', 'S&P 500', 0.000945], ['IVV', 'S&P 500', 0.0003], ['VOO', 'S&P 500', 0.0003], ['VTI', 'Total U.S. market', 0.0003],
    ['QQQ', 'Nasdaq-100', 0.002], ['DIA', 'Dow Jones 30', 0.0016], ['RSP', 'S&P 500 equal weight', 0.002],
    ['IJH', 'S&P 400 mid cap', 0.0005], ['IWM', 'Russell 2000 small cap', 0.0019], ['IJR', 'S&P 600 small cap', 0.0006],
    ['VUG', 'U.S. large growth', 0.0004], ['VTV', 'U.S. large value', 0.0004], ['SCHD', 'U.S. dividend', 0.0006], ['VIG', 'Dividend growth', 0.0005],
  ] },
  { k: 'SECTORS', why: 'The eleven S&P 500 GICS sectors plus REITs and semiconductors', etfs: [
    ['XLK', 'Technology', 0.0008], ['XLF', 'Financials', 0.0008], ['XLV', 'Health care', 0.0008], ['XLY', 'Consumer discretionary', 0.0008],
    ['XLC', 'Communication services', 0.0008], ['XLI', 'Industrials', 0.0008], ['XLP', 'Consumer staples', 0.0008], ['XLE', 'Energy', 0.0008],
    ['XLU', 'Utilities', 0.0008], ['XLRE', 'Real estate', 0.0008], ['XLB', 'Materials', 0.0008], ['VNQ', 'U.S. REITs', 0.0013], ['SMH', 'Semiconductors', 0.0035],
  ] },
  { k: 'FACTOR & THEME', why: 'Factor tilts (momentum, quality, low volatility, value) and widely held themes', etfs: [
    ['MTUM', 'Momentum', 0.0015], ['QUAL', 'Quality', 0.0015], ['USMV', 'Minimum volatility', 0.0015], ['VLUE', 'Value', 0.0015],
    ['IGV', 'Software', 0.0039], ['XBI', 'Biotech (equal weight)', 0.0035], ['ITA', 'Aerospace & defense', 0.0039],
    ['ICLN', 'Clean energy', 0.0039], ['ARKK', 'Disruptive innovation (active)', 0.0075],
  ] },
  { k: 'INTERNATIONAL', why: 'Developed, emerging and the largest single-country markets', etfs: [
    ['VXUS', 'Total international', 0.0005], ['VEA', 'Developed ex-U.S.', 0.0003], ['IEFA', 'Developed ex-U.S. (core)', 0.0007],
    ['EFA', 'MSCI EAFE', 0.0032], ['VWO', 'Emerging markets', 0.0007], ['IEMG', 'Emerging markets (core)', 0.0009], ['EEM', 'MSCI emerging', 0.007],
    ['EWJ', 'Japan', 0.005], ['MCHI', 'China', 0.0059], ['INDA', 'India', 0.0061], ['EWU', 'United Kingdom', 0.005], ['EWG', 'Germany', 0.005], ['EWZ', 'Brazil', 0.0059],
  ] },
  { k: 'FIXED INCOME', why: 'Along the Treasury curve, then credit, inflation-linked, municipal and international bonds', etfs: [
    ['BND', 'U.S. aggregate bonds', 0.0003], ['AGG', 'U.S. aggregate bonds', 0.0003], ['SGOV', '0–3 month T-bills', 0.0009], ['BIL', '1–3 month T-bills', 0.00135],
    ['SHY', '1–3Y Treasuries', 0.0015], ['IEF', '7–10Y Treasuries', 0.0015], ['TLT', '20Y+ Treasuries', 0.0015], ['TIP', 'TIPS', 0.0018],
    ['LQD', 'Investment-grade corporates', 0.0014], ['HYG', 'High-yield corporates', 0.0049], ['MUB', 'Municipal bonds', 0.0005],
    ['EMB', 'Emerging-market USD bonds', 0.0039], ['BNDX', 'International bonds (hedged)', 0.0007],
  ] },
  { k: 'COMMODITIES', why: 'Precious metals, energy, broad baskets and agriculture', etfs: [
    ['GLD', 'Gold', 0.004], ['IAU', 'Gold', 0.0025], ['SLV', 'Silver', 0.005], ['CPER', 'Copper', 0.0097], ['USO', 'WTI crude oil', 0.006],
    ['UNG', 'Natural gas', 0.0106], ['DBC', 'Broad commodities', 0.0085], ['PDBC', 'Broad commodities (no K-1)', 0.0059], ['DBA', 'Agriculture', 0.0085],
  ] },
  { k: 'CURRENCIES', why: 'Dollar index long and short, and single-currency trusts', etfs: [
    ['UUP', 'U.S. dollar bullish', 0.0077], ['UDN', 'U.S. dollar bearish', 0.0077], ['FXE', 'Euro', 0.004], ['FXY', 'Japanese yen', 0.004],
    ['FXB', 'British pound', 0.004], ['FXF', 'Swiss franc', 0.004], ['FXA', 'Australian dollar', 0.004],
  ] },
  { k: 'CRYPTO', why: 'Spot bitcoin and ether funds, and bitcoin futures', etfs: [
    ['IBIT', 'Spot bitcoin', 0.0025], ['FBTC', 'Spot bitcoin', 0.0025], ['GBTC', 'Spot bitcoin', 0.015], ['ETHA', 'Spot ether', 0.0025], ['BITO', 'Bitcoin futures', 0.0095],
  ] },
];
export const ETF_INFO = Object.fromEntries(ETF_CATS.flatMap((c) => c.etfs.map(([s, what, er]) => [s, { cat: c.k, what, er }])));
export const ETF_ALL = Object.keys(ETF_INFO);
/** Used for the LARGEST tab and the watchlist when live AUM is unavailable (approximate ranking, late 2025). */
export const LARGEST_FALLBACK = ['VOO', 'IVV', 'SPY', 'VTI', 'QQQ', 'VUG', 'VEA', 'IEFA', 'BND', 'VTV', 'GLD', 'AGG', 'IWM', 'IEMG', 'VXUS'];
/** Asset class of an ETF category, for portfolio exposure. */
export const CAT_ASSET = { 'US EQUITY': 'U.S. equity', SECTORS: 'U.S. equity', 'FACTOR & THEME': 'U.S. equity', INTERNATIONAL: 'International equity',
  'FIXED INCOME': 'Fixed income', COMMODITIES: 'Commodities', CURRENCIES: 'Currencies', CRYPTO: 'Crypto' };

// ---------------------------------------------------------------- cross-asset monitors
/** inv: the Yahoo quote is units of the currency per U.S. dollar, so the currency's return is the inverse. */
export const MONITORS = {
  WEI: { title: 'WORLD EQUITY INDICES', note: 'The headline benchmark of each major market, in local currency (price return).', groups: [
    ['AMERICAS', [['^GSPC', 'S&P 500', 'US'], ['^DJI', 'Dow Jones', 'US'], ['^IXIC', 'Nasdaq Composite', 'US'], ['^RUT', 'Russell 2000', 'US'],
      ['^GSPTSE', 'S&P/TSX Composite', 'CA'], ['^MXX', 'S&P/BMV IPC', 'MX'], ['^BVSP', 'Ibovespa', 'BR']]],
    ['EUROPE', [['^STOXX50E', 'EURO STOXX 50', 'EZ'], ['^FTSE', 'FTSE 100', 'UK'], ['^GDAXI', 'DAX', 'DE'], ['^FCHI', 'CAC 40', 'FR'],
      ['FTSEMIB.MI', 'FTSE MIB', 'IT'], ['^IBEX', 'IBEX 35', 'ES'], ['^AEX', 'AEX', 'NL'], ['^SSMI', 'SMI', 'CH']]],
    ['ASIA-PACIFIC', [['^N225', 'Nikkei 225', 'JP'], ['^HSI', 'Hang Seng', 'HK'], ['000001.SS', 'Shanghai Composite', 'CN'], ['^KS11', 'KOSPI', 'KR'],
      ['^TWII', 'TAIEX', 'TW'], ['^BSESN', 'BSE Sensex', 'IN'], ['^AXJO', 'S&P/ASX 200', 'AU'], ['^STI', 'Straits Times', 'SG']]],
  ] },
  WCRS: { title: 'WORLD CURRENCIES vs USD', note: 'Each currency\'s return against the U.S. dollar (positive = the currency strengthened), so pairs quoted as USD/XXX are inverted.', groups: [
    ['DOLLAR', [['DX-Y.NYB', 'U.S. Dollar Index (DXY)', 'USD']]],
    ['G10', [['EURUSD=X', 'Euro', 'EUR'], ['USDJPY=X', 'Japanese yen', 'JPY', true], ['GBPUSD=X', 'British pound', 'GBP'], ['USDCHF=X', 'Swiss franc', 'CHF', true],
      ['USDCAD=X', 'Canadian dollar', 'CAD', true], ['AUDUSD=X', 'Australian dollar', 'AUD'], ['NZDUSD=X', 'New Zealand dollar', 'NZD'],
      ['USDSEK=X', 'Swedish krona', 'SEK', true], ['USDNOK=X', 'Norwegian krone', 'NOK', true]]],
    ['EMERGING', [['USDCNY=X', 'Chinese yuan', 'CNY', true], ['USDINR=X', 'Indian rupee', 'INR', true], ['USDMXN=X', 'Mexican peso', 'MXN', true],
      ['USDBRL=X', 'Brazilian real', 'BRL', true], ['USDKRW=X', 'Korean won', 'KRW', true], ['USDZAR=X', 'South African rand', 'ZAR', true],
      ['USDTRY=X', 'Turkish lira', 'TRY', true], ['USDSGD=X', 'Singapore dollar', 'SGD', true]]],
  ] },
  CMDTY: { title: 'COMMODITIES', note: 'Front-month futures (Yahoo continuous contracts). Returns over long periods include jumps when the contract rolls; the ETF screen shows investable commodity funds.', groups: [
    ['ENERGY', [['CL=F', 'WTI crude oil', '$/bbl'], ['BZ=F', 'Brent crude oil', '$/bbl'], ['NG=F', 'Natural gas', '$/MMBtu'], ['RB=F', 'RBOB gasoline', '$/gal'], ['HO=F', 'Heating oil', '$/gal']]],
    ['METALS', [['GC=F', 'Gold', '$/oz'], ['SI=F', 'Silver', '$/oz'], ['PL=F', 'Platinum', '$/oz'], ['PA=F', 'Palladium', '$/oz'], ['HG=F', 'Copper', '$/lb']]],
    ['AGRICULTURE', [['ZC=F', 'Corn', '¢/bu'], ['ZW=F', 'Wheat', '¢/bu'], ['ZS=F', 'Soybeans', '¢/bu'], ['KC=F', 'Coffee', '¢/lb'], ['SB=F', 'Sugar', '¢/lb'], ['CC=F', 'Cocoa', '$/t'], ['CT=F', 'Cotton', '¢/lb']]],
    ['LIVESTOCK', [['LE=F', 'Live cattle', '¢/lb'], ['HE=F', 'Lean hogs', '¢/lb']]],
  ] },
  CRYPTO: { title: 'CRYPTO', note: 'The largest crypto assets, ranked by live market cap when available. Trades 24/7, so 1D is the change since 00:00 UTC.', groups: [
    ['LARGEST', [['BTC-USD', 'Bitcoin', 'BTC'], ['ETH-USD', 'Ether', 'ETH'], ['XRP-USD', 'XRP', 'XRP'], ['BNB-USD', 'BNB', 'BNB'], ['SOL-USD', 'Solana', 'SOL'],
      ['DOGE-USD', 'Dogecoin', 'DOGE'], ['ADA-USD', 'Cardano', 'ADA'], ['TRX-USD', 'TRON', 'TRX'], ['LINK-USD', 'Chainlink', 'LINK'], ['AVAX-USD', 'Avalanche', 'AVAX']]],
  ] },
};
