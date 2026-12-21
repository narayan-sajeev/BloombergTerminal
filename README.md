# BloombergTerminal

A keyboard-first, Bloomberg-style market workstation that runs in your browser. It covers stocks,
ETFs, indices, currencies, commodities, crypto, rates and the economy with real data, with no API
keys and no accounts.

**Live version:** [bloombergterminal.onrender.com](https://bloombergterminal.onrender.com), nothing to
install. You can also run it on your own computer with Python 3 (see [Quick start](#quick-start)).

![The terminal: watchlist, news and a security chart](docs/demo.gif)

| | |
|---|---|
| ![Security chart](docs/screenshots/security-chart.png) | ![Macro overview](docs/screenshots/macro-overview.png) |
| ![Markets: movers](docs/screenshots/markets-movers.png) | ![Macro: economy](docs/screenshots/macro-economy.png) |

- `market-terminal.html`: the whole UI in one self-contained file (React and charts bundled in, no CDN)
- `terminal_server.py`: a small helper, Python standard library only (plus the `curl` that ships with macOS, Windows 10+ and Linux, used for FRED), that fetches and caches the data

## What I built and why

I wanted the parts of a Bloomberg terminal I actually use every day, the market overview, a fast
security page, the macro picture, without a $30,000-a-year subscription or a pile of API keys.
Some decisions that shaped it:

- **One information terminal, not a trading toy.** I removed portfolio tracking, backtesting,
  technical indicators and options along the way. Each was more code than insight for what this is
  for: seeing what markets are doing and why.
- **Every question has one obvious home.** Stocks live on MARKETS (indices, sectors, movers,
  earnings, screener), everything else on MACRO (rates, currencies, commodities, crypto, the
  economy and the release calendar); funds on ETFS; side-by-side analysis in COMPARE. Plain words
  work in the command line (`movers`, `yield curve`, `aapl chart`), and every screen has its own
  link.
- **Never show an empty view.** Chart ranges longer than a security's history, comparison periods a
  young fund can't fill, a dividend section for a non-payer, event markers too dense to read: none
  of them are offered at all.
- **Fast without paid data.** The opening security, the watchlist's prices (one batched quote) and
  the S&P 500 movers load together, so the page appears complete; histories and every other screen's
  data then load in the background in order of what people open next. The server gzips what it sends
  (the page goes from about 400 KB to 135 KB) and keeps connections open between requests. The slowest
  upstream sources (measured cold: FRED 5 s with an API key, 10-25 s without, the screener's fundamentals minutes, the release
  calendar 2 s) start loading the moment the server starts, before any page asks; a page that asks
  while one is loading waits for that same fetch instead of starting another. Live
  quotes for what's on screen refresh every 5 seconds, batched 50 symbols to one upstream request
  and paused while the tab is hidden.
- **Keyless (one optional free key) and honest about sources.** Yahoo Finance, SEC EDGAR, the U.S. Treasury, FRED, the
  Federal Reserve, BLS and BEA calendars (read live, so nothing needs updating by hand). Nothing is ever simulated or estimated, and a smoke test
  (`scripts/smoke_test.py`) checks every live source end to end.

## Quick start

```bash
python3 terminal_server.py
```

On Windows, use `py` instead of `python3` here and in the commands below. Keep both files in the same folder. The script starts a server on `http://127.0.0.1:8765` and
opens it in your browser. The page is up as soon as the opening security loads; the watchlist and everything else follow in the background. Press `Ctrl+C` to stop.

Optional settings, each set before starting the server:

| Setting | What it does |
|---|---|
| `export SEC_USER_AGENT="Your Name you@email.com"` | The name and email the SEC asks automated clients to send (set up automatically otherwise; see below) |
| `export FRED_API_KEY=your32characterkey` | Optional: economic data from FRED's official API instead of its download pages (see below) |
| `export TERMINAL_PORT=8765` | The port to use; if it's busy, the script tries the next 9 |
| `export MT_HOME=~/.market-terminal` | Where the disk cache and settings live |
| `python3 terminal_server.py --no-browser` | Start without opening a browser tab |
| `python3 terminal_server.py --no-clear` | Keep the terminal's earlier output instead of clearing it |

SEC EDGAR (used by `FA`, `CF`, `INS` and the valuation in `DES`/`RV`) requires a name and email
in each request. The server sets this up automatically: it uses `SEC_USER_AGENT` if set, otherwise a
saved setting, otherwise your git `user.name` and `user.email`, and if none exist it asks once in the
terminal and saves the answer to `~/.market-terminal/config.json`. It's only sent to sec.gov.

Everything the terminal shows is live data; nothing is ever generated, estimated or filled in. If
the data server isn't running (for example, `market-terminal.html` opened straight from disk) or it
can't reach Yahoo Finance, the terminal shows a **NO LIVE DATA** screen explaining why, with a
RETRY button, instead of anything that could be mistaken for real numbers.

### Optional: a free FRED API key

The Economy tab reads FRED's public download pages, which work without any setup but sit behind
bot protection that can temporarily refuse automated requests. FRED's official API is built for
programs and doesn't have that problem. It needs a free key:

1. Create a free account at [fredaccount.stlouisfed.org](https://fredaccount.stlouisfed.org/apikeys)
   and request an API key (a 32-character code).
2. Add it to `~/.market-terminal/config.json` (the same file that holds your SEC identity) as
   `"fred_api_key": "your key"`, or set `FRED_API_KEY` before starting the server.
3. Restart the server. Its startup log says `FRED: official API (key set)`.

On the hosted version, add `FRED_API_KEY` under the service's **Environment** settings on Render.
The key never appears in logs or in anything sent to the browser.

With a key the Economy tab also stays fresher: the data is refreshed every hour (instead of every
6), and again 10, 30 and 60 minutes after each scheduled CPI, jobs, PCE and GDP release, so a new
number shows the same morning. An open page re-checks every 10 minutes.

## Live version vs running it locally

The [live version](https://bloombergterminal.onrender.com) runs the same code on Render's free plan,
with a few differences:

- **The first visit can take about a minute.** The server sleeps after 15 minutes without visitors and
  wakes on the next visit. To avoid that, point a free uptime monitor (UptimeRobot, cron-job.org) at
  `https://bloombergterminal.onrender.com/api/health` every 5–10 minutes; one always-on service fits
  within Render's 750 free hours a month. While it stays up, the server renews its slow data (FRED,
  the release calendar, the curve, the S&P 500 list, the screener, and the price histories visitors
  opened in the last day) in the background before each copy expires, so visitors never wait for a
  refetch; one monitor on `/api/health` is all it needs.
- **The first load after waking is slower.** The cache resets whenever the server sleeps or restarts,
  so it downloads everything again.
- **Screener fundamentals are refreshed daily.** Growth, margins, ROE and analyst data come from a
  snapshot that a GitHub Actions job takes every weekday after the U.S. close (see
  [Daily screener snapshot](#daily-screener-snapshot)), so they can be up to a day old. Prices, P/E
  and yield are live, as locally.
- **ETF fund sizes come from Yahoo.** ETF Database refuses cloud servers, so Yahoo's figures are used.
  For Vanguard ETFs these cover the whole fund including its mutual-fund share classes, which can lift
  Vanguard funds higher in the ETF themes ranking than they'd be locally.

Your watchlist and settings are saved in your own browser, so other visitors never see them.

## Data sources

| Data | Source | Notes |
|---|---|---|
| Prices, 10-year daily history (full history on demand for MAX), dividends, splits, 1D/5D intraday | Yahoo Finance chart endpoint | Unofficial and may be delayed. Quotes for what's on screen refresh every 5 s (10 s on the live version), batched 50 symbols to a request, and pause while the browser tab is hidden. Intraday keeps about 60 sessions (5-minute bars for 1D, 30-minute for 5D) |
| Ticker search | Yahoo Finance search | Powers the command-line suggestions |
| Headlines | Yahoo Finance per-symbol RSS | |
| News previews | The story's own page, fetched by the server | Only links from the news feed; the opening paragraphs, about 120 words, are shown, with the full story a click away. Paywalled sites show the feed's one-line summary instead |
| ETF profiles and holdings, analyst ratings and price targets, estimates, ownership | Yahoo Finance quoteSummary | Needs an anonymous session cookie and "crumb" token, which the server gets the same way a browser does (from Yahoo's token endpoint, or a quote page if that's refused) |
| ETF assets, expense ratios, yields; crypto market caps; screener prices and multiples | Yahoo Finance batch quote | |
| Screener growth, margins, ROE, debt/equity, analyst targets and ratings | Yahoo Finance quoteSummary (financialData), one company at a time | Loaded in the background three at a time the first time you open the screener (a few minutes for all 500), then kept on disk for a day. The live version reads a daily snapshot instead (see below) |
| Each ETF's own assets | ETF Database (VettaFi) largest-ETFs table, once a day | Corrects Yahoo, whose figure for Vanguard ETFs covers the whole fund including its mutual-fund share classes; Yahoo is used if the page can't be fetched (always the case on the live version) |
| S&P 500 constituents, weights, sectors | State Street SPY holdings file; falls back to iShares IVV, then to the Wikipedia member list weighted by Yahoo market caps | Share classes such as GOOGL/GOOG are merged. Missing sectors are filled in from iShares or Wikipedia |
| Treasury curve | U.S. Treasury daily par yield curve | End of day, 1M to 30Y |
| Economic release calendar | Federal Reserve FOMC calendar page, BLS release schedules (CPI, jobs report) and BEA's (GDP, PCE inflation) | Read live from the agencies' pages and kept 12 hours, so the dates never need updating. If the pages can't be read, the calendar simply doesn't appear |
| Economic indicators | FRED (St. Louis Fed): the official API with a free key, otherwise the public CSV downloads | With a key: about 5 s for all 14 series, refreshed hourly and right after each release. Without one: no setup, fetched with your system `curl` (FRED refuses Python's HTTP client), refreshed every 6 hours, and paused for 30 minutes if FRED refuses a request |
| Financial statements, filings, insider trades | SEC EDGAR (XBRL company facts, submissions, Form 4) | U.S. filers only |
| Earnings release dates (chart markers) | SEC EDGAR 8-K filings reporting Item 2.02 (Results of Operations), with Yahoo's EPS actual vs estimate for the last four quarters | Before the open / after the close comes from the filing's acceptance time. Older filing pages are read too (up to 12), since heavy filers such as banks list under a year of filings in the main feed; those pages are kept on disk for a month |
| Movers and the earnings calendar | Yahoo Finance batch quote for the S&P 500 (the screener's request, with volume and next earnings date) | Refreshed every 30 s; S&P 500 only, so leveraged ETFs don't crowd the lists |

The browser can't call these sites directly because they don't send CORS headers, so the server
fetches them. Results are cached in memory and on disk. If a source is down, the last good copy is
served and marked stale.

Yahoo Finance's data is intended for personal use, so showing it on a public site is a gray area
under its terms, as it is for every free Yahoo-based project. This one is non-commercial and
credits its sources; a commercial version would need a licensed data provider. On the hosted
version, each visitor's requests are capped (generously; a normal visit never comes close) so no one
can make the server hammer Yahoo or SEC and get it blocked for everyone.

## How it works

Type any ticker and press Enter: a stock, ETF, index, currency (`EURUSD`), commodity (`GOLD`, `WTI`)
or crypto (`BTC-USD`). Everything else is four equal buttons in the top bar (Compare opens from a security, ticked ETF rows or `COMP`), each a screen with tabs. Plain words work too: `movers`, `yield curve`, `oil`, `aapl chart`, `compare voo qqq`.

| Screen | Open with | Tabs |
|---|---|---|
| **Security** (the current ticker) | Type a ticker, or click any row anywhere | Overview (with dividends) · Chart · Financials · Analysts · Ownership & Filings (stocks; ETFs and others get Overview and Chart) |
| **Markets** (stocks) | `MKTS` or F2 | Indices · Sectors · Movers (S&P 500 gainers, losers, most active, unusual volume) · Earnings (S&P 500 reports over the next two weeks) · Screener (filter and sort the S&P 500) |
| **Macro** | `MACRO` or F3 | Overview (yields, the dollar, oil, gold, bitcoin, VIX and the curve in one table, plus the next Fed decisions, CPI, jobs, PCE and GDP releases; clicking one opens that indicator's full-size chart) · Rates (Treasury curve) · Currencies · Commodities · Crypto · Economy (with each indicator's next release date; click an indicator to chart it under the list; ⤢ EXPAND opens a full-size chart with 1Y–MAX ranges, key numbers and PREV / NEXT; Esc or ◀ ALL INDICATORS goes back; on a phone, tapping an indicator opens the full-size chart) |
| **ETFs** | `ETF` or F4 | All · U.S. stocks · Sectors · International · Bonds · Commodities · Crypto: one row per investment theme (S&P 500, total market, emerging markets…), as a table, risk/return chart, year-by-year ranking or growth chart |
| **Compare** | `COMP VOO QQQ SCHD`, the amber ⇄ COMPARE button on a security (a stock opens against the S&P 500, a fund against similar funds), or ticked rows on ETFS; `RV <T>` (valuation vs sector peers), `CORR` (major asset classes). In Compare, × removes any ticker (SPY or the one you started from, down to one), the + ADD box adds one, up to six, and one-click suggestions offer the most relevant comparisons: for a stock, peers in the same GICS sub-industry closest in size, a similar stock from Yahoo (which can be outside the S&P 500, e.g. TSM or ASML for AVGO; S&P 500 names from other sectors are left out, since Yahoo's list reflects what viewers also looked at) and its sector fund; for a fund, the funds that move most like it (3-year weekly correlation, one per theme, e.g. QQQ, VGT and IWF for QQQM); and the S&P 500 when no broad benchmark is in the comparison yet; with four or more, the side-by-side sections stack so nothing gets squeezed | Summary (with correlation) · Growth · Annual · Rolling · Drawdown · Holdings · Valuation; tabs and periods the common history can't fill are hidden |

The watchlist sits top left, news bottom left, and the workspace takes the rest of the screen.

The terminal reopens where you left off: the same screen and tab (Macro › Overview, Markets ›
Indices, a comparison…) and the same security on the ticker button, saved in your browser. On a first
visit it opens on the largest company in the S&P 500. A shared link opens its own screen instead.

Every screen has its own link, so you can bookmark it or send it: the address bar always shows it
(`#AAPL/GP` is Apple's chart, `#MKTS/MOST` the movers, `#MACRO/ECO` the economy, `#COMP/VOO,QQQ` a
comparison), and LINK in the workspace header copies it.

While you're on one screen, the data behind the others loads in the background (the current
security's tabs first, then Markets, Macro and ETFs, four requests at a time and paused
while the browser tab is hidden), so switching screens is usually instant. See `src/lib/prefetch.js`.
Click any row in any table to open that security.

On a phone (screens up to 700px wide) the terminal shows one pane at a time: a bar at the bottom switches
between the watchlist, the current security, Markets, Macro, ETFs and news (Compare opens from a
security), and tapping a row opens that security. The command line stays at the top for typing
tickers and plain words. Wide tables scroll sideways with their first column pinned, and tabs and
button rows scroll sideways too. On charts, tap for the crosshair, drag one finger to measure and drag
two fingers sideways to pan. On Economy, tapping an indicator opens its full-size chart. LINK in
the header copies the screen's address; CSV export is desktop only.

### What each tab shows

- **Overview:** stocks get price and returns, TTM valuation, profile, analyst consensus and target,
  forward P/E, next earnings, short interest and calendar-year returns vs the S&P 500. ETFs get fees and
  yearly cost per $10K, AUM, yield, NAV premium/discount, returns vs category and S&P 500 out to since
  inception, risk vs category, allocation, sectors, bond duration and credit, top holdings.
- **Chart:** candles or line, 1 day to 10 years or MAX (since the first trading day; panning back past
  the 10 years loaded at startup fetches the rest), volume bars below the price (VOL toggles them;
  instruments without volume don't offer it), and earnings, dividend and split markers (EVENTS
  toggles them, and isn't offered for yields, indices, currencies and others that have none). Markers
  appear only while they stay readable: splits always, then earnings, then dividends, each only if
  every marker gets about 24 px, so long ranges like 10Y or MAX show just splits (and maybe earnings)
  until you zoom in. Ranges longer than the security's history aren't offered. The header shows the
  next earnings date in the three weeks before it, and the "drag to measure" hint goes away once
  you've used a chart.
- **Financials:** income statement, balance sheet and cash flow for 5 fiscal years plus TTM, with
  growth rates and margins.
- **Analysts:** consensus rating and how it changed, price targets on a chart (the high, mean and low
  targets drawn past today; dragging measures the price up to today), every rating change (targets
  issued before a stock split are adjusted to today's share count using Yahoo's split records), EPS and
  revenue estimates, revisions and earnings surprises.
- **Ownership & Filings:** institutional and fund holders, insider ownership, short interest, insider
  trades, and SEC filings with links. Dividends sit at the bottom of Overview (hidden for non-payers).
- **Compare:** trailing and since-inception returns, 20 risk measures over the common history or 1–20
  years, growth of $10K, calendar years, rolling returns, drawdowns and recovery times, holdings
  overlap and sector mix for funds, and a valuation table for stocks.

### Optional shortcuts

Bloomberg-style codes jump straight to a tab, but nothing requires them:

| Code | Opens |
|---|---|
| `DES` `GP` `FA` `ANR` `EE` `HDS` `INS` `DVD` `CF` + ticker | Security on that tab (`GP AAPL MSFT` opens Compare) |
| `WEI` `SECT` `MOST` `ERN` `EQS` | Markets on that tab |
| `BTMM` `YCRV` `WCRS` `CMDTY` `CRYPTO` `ECO` | Macro on that tab |
| `RV [T…]`, `CORR` | Compare: valuation vs sector peers; the major asset classes |
| `WATCH ADD <T> …`, `WATCH DEL <T>`, `WATCH CLEAR` | Edit MY LIST at the top of the watchlist |
| `EXPORT`, `HELP` | Download the current table, help |
| Plain words: `movers`, `earnings`, `screener`, `yield curve`, `economy`, `oil`, `bitcoin`, `aapl chart`, `msft financials`, `compare voo qqq` | The matching screen, tab or security (suggested as you type) |

A ticker that shares a name with a code (`EE`, `COMP`) opens with a market suffix: `EE US`.

## Defaults, and why

| Default | Rule |
|---|---|
| Watchlist | The U.S. headline indices and the VIX; today's four biggest S&P 500 gainers and losers (live, refreshed every 30 seconds; click a heading for Markets › Movers); the main European and Asian indices. Rates, currencies, commodities and crypto are on Macro rather than repeated here. Your own tickers (`WATCH ADD <T>`, or + WATCH on a security) appear on top as MY LIST, which is hidden while empty |
| ETF themes | About 30 investment exposures (S&P 500, total U.S. market, Nasdaq-100, large growth, developed markets, emerging markets, U.S. aggregate bonds, gold…), each with the major ETFs that track it. The themes are the one deliberate choice; everything else is live data: the theme's largest fund represents it, and themes are ranked by the total assets of their funds. So the screen never lists VOO, IVV and SPY as if they were different investments, and ▸ on any theme shows its alternatives for comparing fees |
| Compare from an ETF | The fund vs the representatives of the two largest other themes in its group (or vs its own theme's largest fund, if it isn't that) |
| Compare from a stock | The stock vs the S&P 500 (`SPY`) |
| Macro overview | 3-month, 5-, 10- and 30-year Treasury yields, the dollar index, EUR, JPY and GBP, WTI, Brent, natural gas, gold, copper, bitcoin, ether and the VIX, in a fixed order |
| Markets | Each market's headline benchmark; G10 and major emerging currencies; the main energy, metal, grain, soft and livestock futures; the ten largest crypto assets; the 11 sector SPDRs; 14 FRED economic series |
| Benchmark | `SPY` (S&P 500) for beta, relative returns and comparisons |

## Keyboard

| Key | Action |
|---|---|
| `ESC` or `/` | Focus the command line (`ESC` also closes pop-ups) |
| `↑` / `↓` | Command history (or move through the watchlist when it's focused) |
| `TAB` | Complete the first suggestion |
| A tab's number, then `Enter` | Open that tab of the current screen (tabs are numbered `1) OVERVIEW  2) CHART …`) |
| `⌘`-click (Ctrl-click on Windows) | Open what you clicked in a new browser tab: a security, a table row, a tab, a screen, a Compare suggestion; on a headline, the publisher's story |
| `F1`–`F4` | Help · Markets · Macro · ETFs (F5 is the browser's reload, which brings you back to the same screen) |
| `◀` `▶`, `Alt+←` `Alt+→`, browser buttons or trackpad swipe | Back / forward through screens, securities and tabs |
| Click and drag on a chart | Measure the change between two points: the range is highlighted and a label shows the change, % change (annualized over a year or more), and high/low on price charts |
| Scroll sideways on a chart (trackpad, or Shift + wheel; two fingers on a phone) | Move the price chart or an Economy chart back and forward in time (1D/5D: by session, about 60 sessions back); `LATEST ▶▶` jumps back |
| `Esc` in a full-size Economy chart | Back to the list of indicators |

## Methodology

- **Prices:** charts use split-adjusted closes. Returns, comparisons and risk use
  dividend-adjusted closes (total return) where Yahoo provides them.
- **Valuation:** TTM = last fiscal year + current year-to-date − prior year-to-date, from 10-K and
  10-Q XBRL data. Restated figures use the latest filing. Share count sums all share classes.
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
- **Market hours:** the NYSE OPEN/CLOSED badge, the intraday session and Movers' unusual-volume
  scaling use today's actual session from Yahoo, so exchange holidays and early closes (Christmas Eve,
  the day after Thanksgiving) are right without a holiday list; hover the badge for today's hours, or when the next session opens.
- **Currencies:** values are shown in each listing's own currency and never converted. In Compare, a
  non-U.S. listing's price and size carry its currency (¥41.0T, £, €…), and sizes in different
  currencies aren't ranked against each other.
- **Stock splits:** everything is on today's share count. Yahoo's prices, volumes, dividends and
  consensus targets come split-adjusted. SEC filings don't: EPS and share counts (and so P/E, market cap
  and the statements) and insider trades are adjusted for any split dated after the filing they came
  from, using Yahoo's split records, as are analysts' historical price targets. Screens that adjust
  something say so in their note.
- **Screener:** P/E is trailing 12 months; forward P/E uses analysts' next-12-month EPS; revenue and
  EPS growth compare the latest quarter with the same quarter a year earlier; margins and ROE are
  trailing 12 months; debt/equity is total debt over shareholders' equity from the latest balance sheet
  (n/m when equity is negative); upside is the mean analyst target vs the current price. A company with
  no value for a filtered field is left out, and a P/E or D/E ceiling never passes negative earnings or
  equity. The QUALITY preset is operating margin ≥ 25%, ROE ≥ 20% and D/E ≤ 1.0x. Each preset sorts by
  the metric that defines it (VALUE: forward P/E, lowest first; GROWTH: EPS growth; QUALITY: ROE; INCOME:
  yield; ANALYST PICKS: upside; MOMENTUM: 1-year return) and highlights its columns. Your own limits on
  any column are under FILTERS ▸.

## Daily screener snapshot

Downloading growth, margins and analyst data takes one request per company, about 500 in all, which
is too much for the live version to do at every wake-up. Instead, `.github/workflows/screener-data.yml`
runs `scripts/screener_snapshot.py` every weekday at 22:30 UTC. It saves the results as `screener.json`
on the repo's `data` branch, replacing the previous snapshot, and the live server reads it from there
(`SCREENER_DATA_URL`). If fewer than 60% of companies can be fetched, nothing is published and the
previous snapshot stays. To refresh it by hand: **Actions** tab → **Screener data** → **Run workflow**.

## Development

Install once, then build (bundles `src/` into `market-terminal.html`) and run the tests (the
JavaScript analytics tests and the Python server tests, no network needed):

```bash
npm install
npm run build
npm test
```

With the server running in another window, the smoke test checks every live data source end to end:

```bash
python3 scripts/smoke_test.py
```

The screenshot script makes the README's screenshots and demo GIF. It needs Playwright and Pillow,
installed once into a virtual environment in the project folder:

```bash
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install playwright pillow
python3 -m playwright install chromium
```

Then, with the server running in another window (later sessions only need the `source` line first):

```bash
python3 scripts/capture_screenshots.py
```

It writes `docs/screenshots/*.png` and `docs/demo.gif`; commit those so the README shows them.

| Path | Contents |
|---|---|
| `src/main.jsx` | App shell: the screens, command router, keyboard, persistence |
| `src/views/` | One file per group of functions (`Funds.jsx`, `Analyst.jsx`, `Cross.jsx`, `Screener.jsx`, …) |
| `src/lib/` | Analytics, charts, data layer (`data.js`, `funds.js`), background loading (`prefetch.js`), release calendar (`calendar.js`), command parser and plain words (`commands.js`), defaults (`universe.js`) |
| `tests/` | `analytics.test.mjs` and `test_server.py` |
| `scripts/screener_snapshot.py`, `.github/workflows/screener-data.yml` | The daily screener snapshot for the live version |
| `scripts/smoke_test.py`, `scripts/capture_screenshots.py` | Live end-to-end check of every data source; README screenshots |

## Known limits

- Yahoo's endpoints are unofficial and can be delayed, rate-limited or changed without notice.
- Analyst ratings, estimates, fund profiles and holdings depend on Yahoo's quoteSummary endpoint and its
  session token. If Yahoo changes it, those views say so and the rest keeps working.
- The Commodities tab uses continuous front-month futures, so long-period returns include roll jumps;
  the ETF screen's commodity funds show investable returns.
- Without the data server (or without Yahoo Finance) there's nothing to show: the terminal displays
  a NO LIVE DATA screen rather than any stand-in numbers.
- SEC data covers U.S. filers. ETFs, indices, FX and most foreign listings have no statements.
- The Treasury curve and FRED series are end of day or lower frequency.
- Anything that fails to load says so (`NO DATA FOR …`, "unavailable", a "—" in a table): no value is
  ever estimated or invented to fill a gap, including the Treasury curve and S&P 500 weights.
- The live version sleeps when idle, starts each wake-up with an empty cache, and uses screener
  fundamentals up to a day old (see [Live version vs running it locally](#live-version-vs-running-it-locally)).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `NO LIVE DATA` screen | Locally: start `python3 terminal_server.py` and open the page through `http://127.0.0.1:8765`, not by double-clicking the file. If the server is running, it couldn't reach Yahoo Finance; check your connection and press RETRY. On the live version: the server may still be waking up, so wait a minute and press RETRY. |
| `NO DATA FOR XYZ` | Check the Yahoo symbol format, for example `BRK-B`, `^GSPC` or `EURUSD=X`. |
| SEC views are empty / HTTP 403 | The SEC needs a name and email. Check the `SEC EDGAR identity` line at startup; set `SEC_USER_AGENT` or edit `~/.market-terminal/config.json`, then restart. |
| `universe source … failed` at startup | One S&P 500 weights source is blocked or changed; the next one is tried automatically. Only if all three fail does the terminal use its built-in snapshot. |
| Analysts, Ownership or fund profile empty | Yahoo didn't issue a session token. The log line `Yahoo session token unavailable (…)` shows what Yahoo answered at each step; the server waits a minute, then tries again. Restarting also fetches a new token. |
| Economy tab says FRED unavailable | The simplest fix is a free FRED API key (see Quick start), which avoids the download pages entirely. Without one, the server uses your system `curl` automatically; if it says FRED is refusing connections, FRED is down or blocking your network for now, so try later. |
| Live version takes about a minute to open | Normal: the server sleeps after 15 minutes without visitors and wakes on the next visit. |
| Data looks old or marked stale | A source was unreachable and the cached copy was used. It's retried automatically; reload the page later. |
| Quotes stop updating | Yahoo may be rate-limiting you. Quotes resume on their own; wait a minute or reload the page. |
| Economy tab shows an old copy; the server log says FRED refused a request (HTTP 403) | FRED's bot protection has temporarily flagged your address (often after many requests in a short time, such as repeated cold-start tests). The server leaves FRED alone for 30 minutes (even across restarts), keeps serving the last good copy, then tries again on its own. If it keeps happening, add a free FRED API key (see Quick start); the official API isn't affected. |

All data is for information only and is not investment advice.

This is an independent personal project, not affiliated with or endorsed by Bloomberg L.P.
"Bloomberg" and "Bloomberg Terminal" are trademarks of Bloomberg L.P.
