# BloombergTerminal

A keyboard-first, Bloomberg-style market workstation that runs in your browser. It covers stocks,
ETFs, indices, currencies, commodities, crypto, rates and the economy with real data, with no API
keys and no accounts.

**Live version:** [bloombergterminal.onrender.com](https://bloombergterminal.onrender.com), nothing to
install. You can also run it on your own computer with Python 3 (see [Quick start](#quick-start)).

- `market-terminal.html`: the whole UI in one self-contained file (React and charts bundled in, no CDN)
- `terminal_server.py`: a small helper, Python standard library only (plus the `curl` that ships with macOS, Windows 10+ and Linux, used for FRED), that fetches and caches the data

## Quick start

```bash
python3 terminal_server.py            # Windows: py terminal_server.py
```

Keep both files in the same folder. The script starts a server on `http://127.0.0.1:8765` and
opens it in your browser. The first load takes a few seconds while the watchlist, the S&P 500 top 10
and the model portfolio download. Press `Ctrl+C` to stop.

Optional settings:

```bash
export SEC_USER_AGENT="Your Name you@email.com"   # the SEC asks automated clients to identify themselves
export TERMINAL_PORT=8765                         # if busy, the script tries the next 9 ports
export MT_HOME=~/.market-terminal                 # where the disk cache lives
python3 terminal_server.py --no-browser           # don't open a browser tab
python3 terminal_server.py --no-clear             # keep the terminal's earlier output
```

SEC EDGAR (used by `FA`, `CF`, `INS` and the valuation in `DES`/`RV`) requires a name and email
in each request. The server sets this up automatically: it uses `SEC_USER_AGENT` if set, otherwise a
saved setting, otherwise your git `user.name` and `user.email`, and if none exist it asks once in the
terminal and saves the answer to `~/.market-terminal/config.json`. It's only sent to sec.gov.

If you open `market-terminal.html` directly, without the server, it runs in **simulated mode**:
prices come from a seeded local engine so charts, comparisons and the ETF screen still work offline,
and the tabs that need real data say so.

## Live version vs running it locally

The [live version](https://bloombergterminal.onrender.com) runs the same code on Render's free plan,
with a few differences:

- **The first visit can take about a minute.** The server sleeps after 15 minutes without visitors and
  wakes on the next visit.
- **The first load after waking is slower.** The cache resets whenever the server sleeps or restarts,
  so it downloads everything again.
- **Screener fundamentals are refreshed daily.** Growth, margins, ROE and analyst data come from a
  snapshot that a GitHub Actions job takes every weekday after the U.S. close (see
  [Daily screener snapshot](#daily-screener-snapshot)), so they can be up to a day old. Prices, P/E
  and yield are live, as locally.
- **ETF fund sizes come from Yahoo.** ETF Database refuses cloud servers, so Yahoo's figures are used.
  For Vanguard ETFs these cover the whole fund including its mutual-fund share classes, which can lift
  Vanguard funds higher in the ETF themes ranking (and the watchlist's ETF row) than they'd be locally.

Your portfolio and settings are saved in your own browser, so other visitors never see them.

## Data sources

| Data | Source | Notes |
|---|---|---|
| Prices, 10-year daily history (full history on demand for MAX), dividends, splits, 1D/5D intraday | Yahoo Finance chart endpoint | Unofficial and may be delayed. Quotes refresh every 20 s. Intraday keeps about 60 sessions (5-minute bars for 1D, 30-minute for 5D) |
| Ticker search | Yahoo Finance search | Powers the command-line suggestions |
| Headlines | Yahoo Finance per-symbol RSS | |
| ETF profiles and holdings, analyst ratings and price targets, estimates, ownership | Yahoo Finance quoteSummary | Needs an anonymous session cookie and "crumb" token, which the server gets the same way a browser does (from Yahoo's token endpoint, or a quote page if that's refused) |
| ETF assets, expense ratios, yields; crypto market caps; screener prices and multiples | Yahoo Finance batch quote | |
| Screener growth, margins, ROE, analyst targets and ratings | Yahoo Finance quoteSummary (financialData), one company at a time | Loaded in the background three at a time the first time you open the screener (a few minutes for all 500), then kept on disk for a day. The live version reads a daily snapshot instead (see below) |
| Each ETF's own assets | ETF Database (VettaFi) largest-ETFs table, once a day | Corrects Yahoo, whose figure for Vanguard ETFs covers the whole fund including its mutual-fund share classes; Yahoo is used if the page can't be fetched (always the case on the live version) |
| S&P 500 constituents, weights, sectors | State Street SPY holdings file; falls back to iShares IVV, then to the Wikipedia member list weighted by Yahoo market caps | Share classes such as GOOGL/GOOG are merged. Missing sectors are filled in from iShares or Wikipedia |
| Treasury curve | U.S. Treasury daily par yield curve | End of day, 1M to 30Y |
| Economic indicators | FRED (St. Louis Fed) public CSV | No key needed. Fetched with your system `curl`, because FRED refuses Python's HTTP client; series are grouped by frequency so FRED doesn't convert them |
| Financial statements, filings, insider trades | SEC EDGAR (XBRL company facts, submissions, Form 4) | U.S. filers only |
| Earnings release dates (chart markers) | SEC EDGAR 8-K filings reporting Item 2.02 (Results of Operations), with Yahoo's EPS actual vs estimate for the last four quarters | Before the open / after the close comes from the filing's acceptance time |
| Option chains | Cboe delayed quotes | Bid, ask, IV, volume, open interest, Greeks |

The browser can't call these sites directly because they don't send CORS headers, so the server
fetches them. Results are cached in memory and on disk. If a source is down, the last good copy is
served and marked stale.

## How it works

Type any ticker and press Enter: a stock, ETF, index, currency (`EURUSD`), commodity (`GOLD`, `WTI`)
or crypto (`BTC-USD`). Everything else is five buttons at the top right, each a screen with tabs:

| Screen | Open with | Tabs |
|---|---|---|
| **Security** (the current ticker) | Type a ticker, or click any row anywhere | Overview · Chart · Financials · Analysts · Ownership · Dividends · Filings · Options · Backtest (stocks; ETFs and others show the tabs that apply) |
| **Compare** | `COMP VOO QQQ SCHD`, or COMPARE ▸ on a security | Summary · Growth · Annual · Rolling · Drawdown · Holdings · Valuation |
| **Markets** | `MKTS` or F2 | Indices · Sectors · Rates · Currencies · Commodities · Crypto · Economy · Screener (filter and sort the S&P 500) |
| **ETFs** | `ETF` or F3 | All · U.S. stocks · Sectors · International · Bonds · Commodities · Crypto: one row per investment theme (S&P 500, total market, emerging markets…), as a table, risk/return chart, year-by-year ranking or growth chart |
| **Portfolio** | `PORT` or F4 | Holdings · Risk · Events |

The watchlist sits top left, news bottom left, and the workspace takes the rest of the screen.
Click any row in any table to open that security.

On a phone (screens up to 700px wide) the terminal shows one pane at a time: a bar at the bottom switches
between the watchlist, the current security, Markets, ETFs, Portfolio and news, and tapping a row opens
that security. The command line stays at the top for typing tickers; wide tables scroll sideways.

### What each tab shows

- **Overview:** stocks get price and returns, TTM valuation, profile, analyst consensus and target,
  forward P/E, next earnings, short interest and calendar-year returns vs the S&P 500. ETFs get fees and
  yearly cost per $10K, AUM, yield, NAV premium/discount, returns vs category and S&P 500 out to since
  inception, risk vs category, allocation, sectors, bond duration and credit, top holdings.
- **Chart:** candles or line, 1 day to 10 years or MAX (since the first trading day), moving averages, Bollinger bands, log scale, volume /
  RSI / MACD panel, and earnings, dividend and split markers.
- **Financials:** income statement, balance sheet and cash flow for 5 fiscal years plus TTM, with
  growth rates and margins.
- **Analysts:** consensus rating and how it changed, price targets on a chart, every rating change,
  EPS and revenue estimates, revisions and earnings surprises.
- **Ownership:** institutional and fund holders, insider ownership, short interest, insider trades.
- **Dividends**, **Filings** (SEC, with links), **Options** (chain with Greeks), **Backtest**
  (moving-average, RSI or MACD rule vs buy-and-hold, over the last 10 years or MAX).
- **Compare:** trailing and since-inception returns, 20 risk measures over the common history or 1–20
  years, growth of $10K, calendar years, rolling returns, drawdowns and recovery times, holdings
  overlap and sector mix for funds, and a valuation table for stocks.

### Optional shortcuts

Bloomberg-style codes jump straight to a tab, but nothing requires them:

| Code | Opens |
|---|---|
| `DES` `GP` `FA` `ANR` `EE` `HDS` `INS` `DVD` `CF` `OMON` `BT` + ticker | Security on that tab (`GP AAPL MSFT` opens Compare) |
| `WEI` `SECT` `YCRV` `WCRS` `CMDTY` `CRYPTO` `ECO` `EQS` | Markets on that tab |
| `RV [T…]` | Compare's valuation tab; with one stock, its largest same-sector peers |
| `RISK [BENCH]`, `EVTS` | Portfolio's risk or events tab |
| `PORT BUY\|SELL <T> <SH> [PX]`, `PORT DEL <T>`, `PORT RESET`, `PORT CLEAR` | Record trades (realized P&L at average cost) |
| `BT <T> SMA 20 100`, `BT <T> RSI 14 30 70`, `BT <T> SMA MAX` | Backtest with parameters; add `MAX` to test over the full history |
| `EXPORT`, `REFRESH`, `LIVE OFF`, `HELP` | Download the current table, refresh, pause, help |

A ticker that shares a name with a code (`EE`, `COMP`) opens with a market suffix: `EE US`.

## Defaults, and why

| Default | Rule |
|---|---|
| Watchlist | Each region's headline index, the 10-year Treasury yield, the dollar index, EUR/USD, USD/JPY, gold, WTI crude and bitcoin (fixed: these are the benchmarks by definition); one fund for each of the five largest ETF themes; the S&P 500 top 10 by index weight |
| ETF themes | About 30 investment exposures (S&P 500, total U.S. market, Nasdaq-100, large growth, developed markets, emerging markets, U.S. aggregate bonds, gold…), each with the major ETFs that track it. The themes are the one deliberate choice; everything else is live data: the theme's largest fund represents it, and themes are ranked by the total assets of their funds. So the screen never lists VOO, IVV and SPY as if they were different investments, and ▸ on any theme shows its alternatives for comparing fees |
| Watchlist ETFs | The representative fund of the five largest themes |
| Compare from an ETF | The fund vs the representatives of the two largest other themes in its group (or vs its own theme's largest fund, if it isn't that) |
| Compare from a stock | The stock vs the S&P 500 (`SPY`) |
| Markets | Each market's headline benchmark; G10 and major emerging currencies; the main energy, metal, grain, soft and livestock futures; the ten largest crypto assets; the 11 sector SPDRs; 14 FRED economic series |
| Default portfolio | $100,000 in the S&P 500 top 10 in proportion to index weight, bought 252 trading days ago. It isn't stored: every visit rebuilds it from the current top 10, until you change it with `PORT BUY/SELL/DEL/CLEAR`; then your version is saved in the browser. `PORT RESET` returns to the default |
| Benchmark | `SPY` (S&P 500) for beta, relative returns and portfolio comparison |

## Keyboard

| Key | Action |
|---|---|
| `ESC` or `/` | Focus the command line (`ESC` also closes pop-ups) |
| `↑` / `↓` | Command history (or move through the watchlist when it's focused) |
| `TAB` | Complete the first suggestion |
| A tab's number, then `Enter` | Open that tab of the current screen (tabs are numbered `1) OVERVIEW  2) CHART …`) |
| `F1`–`F5` | Help · Markets · ETFs · Portfolio · Refresh |
| `◀` `▶`, `Alt+←` `Alt+→`, browser buttons or trackpad swipe | Back / forward through screens, securities and tabs |
| Click and drag on a chart | Measure the change between two points: the range is highlighted and a label shows the change, % change (annualized over a year or more), and high/low on price charts |
| Scroll sideways on a chart (trackpad, or Shift + wheel) | Move the price chart or an Economy chart back and forward in time (1D/5D: by session, about 60 sessions back); `LATEST ▶▶` jumps back |

## Methodology

- **Prices:** charts use split-adjusted closes. Returns, comparisons, risk and backtests use
  dividend-adjusted closes (total return) where Yahoo provides them.
- **Valuation:** TTM = last fiscal year + current year-to-date − prior year-to-date, from 10-K and
  10-Q XBRL data. Restated figures use the latest filing. Share count sums all share classes.
- **Backtest:** long or flat. The signal is set at the close and the position is held from the next
  bar, so there's no look-ahead. Each position change costs 5 bp. Metrics: total return, CAGR,
  volatility, Sharpe and Sortino, max drawdown, Calmar, 1-day VaR and CVaR 95%, win rate, trades,
  time in market. 10Y uses the history loaded at startup; MAX fetches the full daily history since
  the first trading day the first time it's picked for a symbol (dividend-adjusted where Yahoo has it).
- **Options:** exchange Greeks are used when Cboe provides them, otherwise Black-Scholes-Merton with
  the Treasury rate and the stock's dividend yield. If no chain exists, the Options tab shows a
  modeled chain clearly marked **MODELED**.
- **Fund comparisons:** risk statistics use month-end total returns, the convention fund-rating
  services use. Sharpe and Sortino subtract the current 3-month T-bill yield. Alpha is Jensen's alpha
  against SPY. Capture ratios compare geometric average returns in up and down months for SPY.
  Since-inception figures start at the first price Yahoo has, which for most ETFs is the launch date.
- **Holdings overlap:** Yahoo publishes each fund's top holdings (usually ten), so overlap is measured
  on those and is a lower bound.
- **Chart events:** E = earnings release (green beat, red miss, grey when Yahoo has no EPS for that
  quarter), D = ex-dividend date, S = split. The earnings reaction is the next session's close vs the
  prior close for releases after the close, otherwise that day's. Dividend yield at the time = that
  payment × payments in the previous year / the prior close.
- **Screener:** P/E is trailing 12 months; forward P/E uses analysts' next-12-month EPS; revenue and
  EPS growth compare the latest quarter with the same quarter a year earlier; margins and ROE are
  trailing 12 months; upside is the mean analyst target vs the current price. A company with no value
  for a filtered field is left out, and a P/E ceiling never passes negative earnings.
- **Risk:** risk contribution uses the Euler decomposition, so contributions sum to total volatility.
  Scenarios scale each holding by its beta to SPY.

## Daily screener snapshot

Downloading growth, margins and analyst data takes one request per company, about 500 in all, which
is too much for the live version to do at every wake-up. Instead, `.github/workflows/screener-data.yml`
runs `scripts/screener_snapshot.py` every weekday at 22:30 UTC. It saves the results as `screener.json`
on the repo's `data` branch, replacing the previous snapshot, and the live server reads it from there
(`SCREENER_DATA_URL`). If fewer than 60% of companies can be fetched, nothing is published and the
previous snapshot stays. To refresh it by hand: **Actions** tab → **Screener data** → **Run workflow**.

## Development

```bash
npm install
npm run build     # bundles src/ into market-terminal.html
npm test          # JS analytics tests + Python server tests (no network)
```

| Path | Contents |
|---|---|
| `src/main.jsx` | App shell: the five screens, command router, keyboard, persistence |
| `src/views/` | One file per group of functions (`Funds.jsx`, `Analyst.jsx`, `Cross.jsx`, `Screener.jsx`, …) |
| `src/lib/` | Analytics, charts, data layer (`data.js`, `funds.js`), command parser, defaults (`universe.js`), simulator |
| `tests/` | `analytics.test.mjs` and `test_server.py` |
| `scripts/screener_snapshot.py`, `.github/workflows/screener-data.yml` | The daily screener snapshot for the live version |

## Known limits

- Yahoo's endpoints are unofficial and can be delayed, rate-limited or changed without notice.
- Analyst ratings, estimates, fund profiles and holdings depend on Yahoo's quoteSummary endpoint and its
  session token. If Yahoo changes it, those views say so and the rest keeps working.
- The Commodities tab uses continuous front-month futures, so long-period returns include roll jumps;
  the ETF screen's commodity funds show investable returns.
- Without the data server, prices are simulated and the tabs that need real data (analysts, fund
  holdings, filings, ownership, economy) say so instead of showing made-up numbers.
- SEC data covers U.S. filers. ETFs, indices, FX and most foreign listings have no statements.
- The Treasury curve and FRED series are end of day or lower frequency.
- Anything that fails to load is labelled **SIM** wherever it appears, never silently mixed in.
- The live version sleeps when idle, starts each wake-up with an empty cache, and uses screener
  fundamentals up to a day old (see [Live version vs running it locally](#live-version-vs-running-it-locally)).

## Troubleshooting

| Symptom | Fix |
|---|---|
| Bottom bar says `SIMULATED PRICES` | Locally: open the page through `http://127.0.0.1:8765`, not by double-clicking the file. On the live version: the server may still be waking up, so wait a minute and reload. |
| `NO DATA FOR XYZ` | Check the Yahoo symbol format, for example `BRK-B`, `^GSPC` or `EURUSD=X`. |
| SEC views are empty / HTTP 403 | The SEC needs a name and email. Check the `SEC EDGAR identity` line at startup; set `SEC_USER_AGENT` or edit `~/.market-terminal/config.json`, then restart. |
| `universe source … failed` at startup | One S&P 500 weights source is blocked or changed; the next one is tried automatically. Only if all three fail does the terminal use its built-in snapshot. |
| Analysts, Ownership or fund profile empty | Yahoo didn't issue a session token. The log line `Yahoo session token unavailable (…)` shows what Yahoo answered at each step; the server waits a minute, then tries again. Restarting also fetches a new token. |
| Economy tab says FRED unavailable | The server switches to your system `curl` automatically; the log shows `FRED accepted curl with …` when it works. If it says FRED is refusing connections, run `curl -sS --http1.1 "https://fred.stlouisfed.org/graph/fredgraph.csv?id=UNRATE" \| head -3`: if that prints data, restart the server; if not, FRED is down or blocking your network, so try later. |
| Live version takes about a minute to open | Normal: the server sleeps after 15 minutes without visitors and wakes on the next visit. |
| Data looks old or marked stale | A source was unreachable and the cached copy was used. Try `REFRESH` later. |
| Quotes stop updating | Yahoo may be rate-limiting you. Wait a minute, then `LIVE ON`. |

All data is for information only and is not investment advice.

This is an independent personal project, not affiliated with or endorsed by Bloomberg L.P.
"Bloomberg" and "Bloomberg Terminal" are trademarks of Bloomberg L.P.
