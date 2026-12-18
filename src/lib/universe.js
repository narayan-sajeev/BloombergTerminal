// The instruments the terminal loads by default, and why.

export const TFS = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '2Y', '5Y', '10Y', 'MAX'];
// Everything here is a deliberate choice; the reasoning is shown in the UI next to each list.

/** Pane 1: one headline benchmark per region, then rates, FX, commodities and crypto. */
/**
 * The watchlist: the U.S. headline indices (and the VIX), then today's biggest S&P 500 movers (added
 * live in the watchlist pane, not listed here), then the main overseas indices. Rates, currencies,
 * commodities and crypto live on the MACRO screen, and funds on ETFS, so they aren't repeated here.
 */
export const WATCH = [
  { g: 'US INDICES', syms: ['^GSPC', '^DJI', '^IXIC', '^RUT', '^VIX'] },
  { g: 'GLOBAL INDICES', syms: ['^STOXX50E', '^FTSE', '^GDAXI', '^N225', '^HSI'], after: true },
];
/** How many S&P 500 gainers and losers the watchlist shows. */
export const WATCH_MOVERS = 4;
export const WATCH_NOTE =
  'U.S. headline indices and the VIX; today\'s biggest S&P 500 gainers and losers (refreshed every 30 seconds; click a heading for the full lists); ' +
  'and the main European and Asian indices. Rates, currencies, commodities and crypto are on MACRO.';

/** Which economic indicators each scheduled release updates (FRED ids from ECO); the dates themselves
 *  come live from the Fed and BLS schedule pages (/api/calendar). */
export const EVENT_SERIES = { FOMC: ['DFF'], CPI: ['CPIAUCSL', 'CPILFESL'], JOBS: ['UNRATE', 'PAYEMS'], PCE: ['PCEPILFE'], GDP: ['A191RL1Q225SBEA'] };

/** Benchmark used for beta, relative returns and comparisons. */
export const BENCH = 'SPY';

/** One liquid ETF per major asset class (CORR compares the first six in Compare). */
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


export const ALIAS = {
  SPX: '^GSPC', INDU: '^DJI', DJIA: '^DJI', CCMP: '^IXIC', NDX: '^NDX', RTY: '^RUT', VIX: '^VIX',
  SX5E: '^STOXX50E', UKX: '^FTSE', DAX: '^GDAXI', NKY: '^N225', HSI: '^HSI', TNX: '^TNX', US10Y: '^TNX',
  DXY: 'DX-Y.NYB', EURUSD: 'EURUSD=X', USDJPY: 'USDJPY=X', GBPUSD: 'GBPUSD=X', XAU: 'GC=F', GOLD: 'GC=F',
  WTI: 'CL=F', CL1: 'CL=F', BRENT: 'BZ=F', CO1: 'BZ=F', XAG: 'SI=F', SILVER: 'SI=F', NATGAS: 'NG=F', COPPER: 'HG=F',
  ETHUSD: 'ETH-USD', OIL: 'CL=F', CRUDE: 'CL=F', BITCOIN: 'BTC-USD', ETHEREUM: 'ETH-USD', USDCAD: 'USDCAD=X', AUDUSD: 'AUDUSD=X', USDCHF: 'USDCHF=X', USDCNY: 'USDCNY=X', BTCUSD: 'BTC-USD', 'BRK.B': 'BRK-B', BRKB: 'BRK-B', FB: 'META',
};

/** Reference data: names, types and descriptions for the default instruments (shown until, and
 *  alongside, the live data; never used as prices or statistics). */
export const REF = {
  '^GSPC': ['S&P 500', 'INDEX', 'Capitalization-weighted index of 500 leading U.S. companies; the standard benchmark for U.S. large-cap equities.'],
  '^DJI': ['Dow Jones Industrial Average', 'INDEX', 'Price-weighted index of 30 large U.S. blue-chip companies.'],
  '^IXIC': ['Nasdaq Composite', 'INDEX', 'Capitalization-weighted index of all common stocks listed on the Nasdaq exchange; technology-heavy.'],
  '^NDX': ['Nasdaq-100', 'INDEX', 'The 100 largest non-financial companies listed on Nasdaq.'],
  '^RUT': ['Russell 2000', 'INDEX', 'Index of roughly 2,000 small-capitalization U.S. companies.'],
  '^VIX': ['Cboe Volatility Index', 'INDEX', 'Market expectation of 30-day S&P 500 volatility, derived from index option prices.'],
  '^STOXX50E': ['EURO STOXX 50', 'INDEX', 'Blue-chip index of 50 large companies from eurozone countries.'],
  '^FTSE': ['FTSE 100', 'INDEX', 'Capitalization-weighted index of the 100 largest companies listed on the London Stock Exchange.'],
  '^GDAXI': ['DAX', 'INDEX', 'Total-return index of 40 major German companies listed in Frankfurt.'],
  '^N225': ['Nikkei 225', 'INDEX', 'Price-weighted index of 225 large companies on the Tokyo Stock Exchange Prime Market.'],
  '^HSI': ['Hang Seng Index', 'INDEX', 'Free-float capitalization-weighted index of the largest companies listed in Hong Kong.'],
  '^TNX': ['U.S. 10-Year Treasury Yield', 'RATE', 'Yield on the benchmark 10-year U.S. Treasury note, in percent.'],
  'DX-Y.NYB': ['U.S. Dollar Index', 'INDEX', 'Value of the U.S. dollar against a basket of six major currencies, led by the euro.'],
  'EURUSD=X': ['Euro / U.S. Dollar', 'FX', 'Spot exchange rate: U.S. dollars per euro.'],
  'USDJPY=X': ['U.S. Dollar / Japanese Yen', 'FX', 'Spot exchange rate: Japanese yen per U.S. dollar.'],
  'GBPUSD=X': ['British Pound / U.S. Dollar', 'FX', 'Spot exchange rate: U.S. dollars per pound.'],
  'USDCHF=X': ['U.S. Dollar / Swiss Franc', 'FX', 'Spot exchange rate: Swiss francs per U.S. dollar.'],
  'USDCAD=X': ['U.S. Dollar / Canadian Dollar', 'FX', 'Spot exchange rate: Canadian dollars per U.S. dollar.'],
  'AUDUSD=X': ['Australian Dollar / U.S. Dollar', 'FX', 'Spot exchange rate: U.S. dollars per Australian dollar.'],
  'GC=F': ['Gold futures', 'FUT', 'COMEX gold futures, front contract, in dollars per troy ounce.'],
  'CL=F': ['WTI crude oil futures', 'FUT', 'NYMEX West Texas Intermediate crude futures, front contract, dollars per barrel.'],
  'BTC-USD': ['Bitcoin / U.S. Dollar', 'CRYPTO', 'Bitcoin spot price in U.S. dollars.'],
  SPY: ['SPDR S&P 500 ETF Trust', 'ETF', 'Tracks the S&P 500 index.'],
  QQQ: ['Invesco QQQ Trust', 'ETF', 'Tracks the Nasdaq-100 index.'],
  IWM: ['iShares Russell 2000 ETF', 'ETF', 'Tracks the Russell 2000 small-cap index.'],
  EFA: ['iShares MSCI EAFE ETF', 'ETF', 'Large and mid-cap stocks in developed markets outside the U.S. and Canada.'],
  EEM: ['iShares MSCI Emerging Markets ETF', 'ETF', 'Large and mid-cap emerging-market stocks.'],
  TLT: ['iShares 20+ Year Treasury Bond ETF', 'ETF', 'U.S. Treasury bonds with more than 20 years to maturity.'],
  HYG: ['iShares iBoxx $ High Yield Corporate Bond ETF', 'ETF', 'U.S. dollar high-yield corporate bonds.'],
  GLD: ['SPDR Gold Shares', 'ETF', 'Backed by physical gold bullion.'],
  USO: ['United States Oil Fund', 'ETF', 'Tracks front-month WTI crude oil futures.'],
  UUP: ['Invesco DB US Dollar Index Bullish Fund', 'ETF', 'Long U.S. dollar futures against a basket of major currencies.'],
  XLK: ['Technology Select Sector SPDR', 'ETF', 'S&P 500 information technology sector.'],
  XLF: ['Financial Select Sector SPDR', 'ETF', 'S&P 500 financials sector.'],
  XLV: ['Health Care Select Sector SPDR', 'ETF', 'S&P 500 health care sector.'],
  XLY: ['Consumer Discretionary Select Sector SPDR', 'ETF', 'S&P 500 consumer discretionary sector.'],
  XLC: ['Communication Services Select Sector SPDR', 'ETF', 'S&P 500 communication services sector.'],
  XLI: ['Industrial Select Sector SPDR', 'ETF', 'S&P 500 industrials sector.'],
  XLP: ['Consumer Staples Select Sector SPDR', 'ETF', 'S&P 500 consumer staples sector.'],
  XLE: ['Energy Select Sector SPDR', 'ETF', 'S&P 500 energy sector.'],
  XLU: ['Utilities Select Sector SPDR', 'ETF', 'S&P 500 utilities sector.'],
  XLRE: ['Real Estate Select Sector SPDR', 'ETF', 'S&P 500 real estate sector.'],
  XLB: ['Materials Select Sector SPDR', 'ETF', 'S&P 500 materials sector.'],
  NVDA: ['NVIDIA Corporation', 'EQUITY', 'Designs GPUs, data-center accelerators, networking and software platforms used for AI training and inference, gaming, visualization and automotive.'],
  AAPL: ['Apple Inc.', 'EQUITY', 'Designs and sells smartphones, personal computers, tablets, wearables and accessories, alongside a services business spanning app distribution, cloud storage, payments and subscriptions.'],
  MSFT: ['Microsoft Corporation', 'EQUITY', 'Develops operating systems, productivity software and cloud computing services across productivity and business processes, intelligent cloud and personal computing.'],
  GOOGL: ['Alphabet Inc.', 'EQUITY', 'Parent of Google search and advertising, YouTube, Android, Google Cloud and longer-dated ventures.'],
  AMZN: ['Amazon.com, Inc.', 'EQUITY', 'Runs online retail marketplaces, subscriptions and advertising, and provides cloud infrastructure through Amazon Web Services.'],
  AVGO: ['Broadcom Inc.', 'EQUITY', 'Designs semiconductors for networking, data centers, broadband and wireless, and sells infrastructure software.'],
  META: ['Meta Platforms, Inc.', 'EQUITY', 'Operates Facebook, Instagram, WhatsApp and Messenger, funded mainly by advertising, and invests in AI and mixed-reality hardware.'],
  TSLA: ['Tesla, Inc.', 'EQUITY', 'Designs and manufactures electric vehicles and battery energy-storage systems, and develops driver-assistance software.'],
  'BRK-B': ['Berkshire Hathaway Inc.', 'EQUITY', 'Holding company with insurance, railroad, utility and manufacturing subsidiaries and a large equity portfolio.'],
  JPM: ['JPMorgan Chase & Co.', 'EQUITY', 'Diversified bank offering consumer and community banking, corporate and investment banking, commercial banking and asset and wealth management.'],
};

// ---------------------------------------------------------------- funds
/**
 * ETF themes. A theme is one investment exposure ("S&P 500", "emerging markets"); its candidates
 * are the major U.S.-listed ETFs that provide it. Themes are a human definition (like the
 * benchmark list); which fund represents a theme, and how big each theme is, come from live data:
 * the representative is the candidate with the most assets, and a theme's size is the total
 * assets of its candidates. Candidates are listed roughly largest first, so a sensible fund
 * represents each theme even before the asset data arrives.
 */
export const THEME_GROUPS = [
  { k: 'U.S. STOCKS', asset: 'U.S. equity', themes: [
    ['S&P 500', ['VOO', 'IVV', 'SPY', 'SPYM']],
    ['Total U.S. market', ['VTI', 'ITOT', 'SCHB']],
    ['Nasdaq-100', ['QQQ', 'QQQM']],
    ['Large-cap growth', ['VUG', 'IWF', 'SCHG', 'SPYG']],
    ['Large-cap value', ['VTV', 'IWD', 'SPYV']],
    ['Mid cap', ['IJH', 'VO', 'IWR']],
    ['Small cap', ['IJR', 'VB', 'IWM']],
    ['S&P 500 equal weight', ['RSP']],
    ['Dividend', ['SCHD', 'VYM', 'VIG', 'DGRO']],
  ] },
  { k: 'SECTORS', asset: 'U.S. equity', themes: [
    ['Technology', ['VGT', 'XLK']], ['Semiconductors', ['SMH', 'SOXX']], ['Financials', ['XLF', 'VFH']],
    ['Health care', ['XLV', 'VHT']], ['Energy', ['XLE', 'VDE']], ['Real estate', ['VNQ', 'XLRE']],
  ] },
  { k: 'INTERNATIONAL', asset: 'International equity', themes: [
    ['Developed markets', ['VEA', 'IEFA', 'EFA', 'SCHF']], ['Emerging markets', ['IEMG', 'VWO', 'EEM']],
    ['Total international', ['VXUS', 'IXUS', 'VEU']], ['Total world', ['VT', 'ACWI']],
  ] },
  { k: 'BONDS', asset: 'Fixed income', themes: [
    ['U.S. aggregate bonds', ['BND', 'AGG']], ['T-bills', ['SGOV', 'BIL']], ['Long Treasuries', ['TLT', 'VGLT']],
    ['Corporate bonds', ['VCIT', 'LQD']], ['International bonds', ['BNDX']], ['Municipal bonds', ['VTEB', 'MUB']], ['TIPS', ['TIP', 'SCHP']],
  ] },
  { k: 'COMMODITIES', asset: 'Commodities', themes: [['Gold', ['GLD', 'IAU', 'GLDM']]] },
  { k: 'CRYPTO', asset: 'Crypto', themes: [['Bitcoin', ['IBIT', 'FBTC']]] },
];
export const THEMES = THEME_GROUPS.flatMap((g) => g.themes.map(([name, etfs]) => ({ name, group: g.k, asset: g.asset, etfs })));
/** sym -> { theme, group, asset } */
export const ETF_INFO = Object.fromEntries(THEMES.flatMap((t) => t.etfs.map((s) => [s, { theme: t.name, what: t.name, group: t.group, asset: t.asset }])));
export const ETF_ALL = Object.keys(ETF_INFO);

// ---------------------------------------------------------------- cross-asset monitors
/** inv: the Yahoo quote is units of the currency per U.S. dollar, so the currency's return is the inverse. */
export const MONITORS = {
  // MACRO > OVERVIEW: one row for each thing a macro check-in looks at. Rows marked 'rate' are yields,
  // so their changes are shown in basis points rather than percent.
  MOVW: { title: 'MACRO OVERVIEW', note: 'Treasury yields (changes in basis points), the dollar and major currencies vs USD, the main commodities, the largest crypto assets and equity volatility. Each tab has the full detail.', groups: [
    ['TREASURY YIELDS', [['^IRX', '3-month T-bill', '%', false, 'rate'], ['^FVX', '5-year Treasury', '%', false, 'rate'], ['^TNX', '10-year Treasury', '%', false, 'rate'], ['^TYX', '30-year Treasury', '%', false, 'rate']]],
    ['DOLLAR & FX', [['DX-Y.NYB', 'U.S. Dollar Index (DXY)', 'USD'], ['EURUSD=X', 'Euro', 'EUR/USD'], ['USDJPY=X', 'Japanese yen', 'USD/JPY', true], ['GBPUSD=X', 'British pound', 'GBP/USD']]],
    ['COMMODITIES', [['CL=F', 'WTI crude oil', '$/bbl'], ['BZ=F', 'Brent crude oil', '$/bbl'], ['NG=F', 'Natural gas', '$/MMBtu'], ['GC=F', 'Gold', '$/oz'], ['HG=F', 'Copper', '$/lb']]],
    ['CRYPTO', [['BTC-USD', 'Bitcoin', 'BTC'], ['ETH-USD', 'Ether', 'ETH']]],
    ['VOLATILITY', [['^VIX', 'Cboe Volatility Index (VIX)', 'S&P 500']]],
  ] },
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
