# No-key market terminal

A keyboard-first, Bloomberg-style market workstation that runs in your browser. It uses real
market data with no API keys, no accounts and nothing to install beyond Python 3.

- `market-terminal.html`: the whole UI in one file (React and Babel from a CDN, canvas charts)
- `terminal_server.py`: a small local helper, Python standard library only, that fetches the data

## Quick start

```bash
python3 terminal_server.py            # Windows: py terminal_server.py
```

Keep both files in the same folder. The script starts a server on `http://127.0.0.1:8765` and
opens it in your browser. The first load takes a few seconds while about 25 tickers download.
Press `Ctrl+C` to stop.

Optional settings:

```bash
export SEC_USER_AGENT="Your Name you@email.com"   # the SEC asks automated clients to identify themselves
export TERMINAL_PORT=8765                         # if busy, the script tries the next 9 ports
python3 terminal_server.py --no-browser           # don't open a browser tab
```

Set `SEC_USER_AGENT` before you rely on `FA` or `DES`. The built-in default is a placeholder,
and the SEC may block requests that use it.

If you open `market-terminal.html` directly, without the server, it runs in **simulated mode**.
The bottom bar shows `SIMULATED` and every number comes from a seeded local engine.

## Data sources

| Data | Source | Notes |
|---|---|---|
| Prices, daily history (10 years), 1D/5D intraday | Yahoo Finance v8 chart endpoint | Unofficial and may be delayed. Quotes refresh every 20 s. |
| Headlines | Yahoo Finance per-symbol RSS | Headline, summary and a link to the full article |
| Treasury curve | U.S. Treasury daily par yield curve (CSV, XML as backup) | End of day: 3M, 6M, 2Y, 5Y, 10Y, 30Y |
| Financial statements | SEC EDGAR XBRL company facts (annual 10-K) | U.S. filers only, so no ETFs, indices, FX or most non-U.S. listings |
| Option chains | Cboe delayed quotes | Bid, ask, last, IV, volume, open interest and delta |

The browser can't call these sites directly because they don't send CORS headers, so the
server fetches them and caches results in memory.

## Layout

| Area | Contents |
|---|---|
| Top bar | `TERMINAL` badge, command line with autocomplete and history, NYSE open/closed, NY / LDN / TYO / UTC clocks |
| 1 WORLD MARKETS | Watchlist grouped into AMERICAS, EUROPE, ASIA-PACIFIC, RATES & FX and US EQUITIES. Prices flash green or red on each update. Click a row to load the ticker. |
| 2 WORKSPACE VIEWPORT | The `GP` chart by default, or `DES`, `FA`, `OMON`, `RV`, `YCRV`, `CORR` or `PORT` |
| 3 NEWS | Headlines for the active ticker or a MACRO feed. Click one to open the summary and link. |
| 4 BACKTEST & RISK | STRAT vs buy-and-hold metrics, and a cumulative-return or drawdown chart with hover readout |
| Bottom bar | Data mode, last quote time, pause button, CSV import, messages and the F-key shortcuts |

## Commands

Commands are case-insensitive. The function can go before or after the ticker, so `AAPL DES` works too.

| Command | What it does | Example |
|---|---|---|
| `<TICKER>` | Sets the active ticker across the chart, news and backtest | `NVDA` |
| `GP <T> [TF]` | Price chart with SMA50/SMA200, volume and a crosshair. TF: `1D 5D 1M 3M 6M YTD 1Y 2Y 5Y` | `GP MSFT 2Y` |
| `DES <T>` | Price stats, valuation, profile (SEC industry, HQ, fiscal year end), 2-year beta vs SPY, 52-week range | `DES AAPL` |
| `FA <T>` | Income statement, balance sheet and cash flow for the last 4 fiscal years, with YoY changes | `FA NVDA` |
| `OMON <T>` | Calls, strike and puts around the money, with expiry tabs, ATM IV and put/call ratios | `OMON SPY` |
| `RV <T1> <T2> …` | Side-by-side multiples, margins and returns. Best value in each column is highlighted. | `RV MSFT AAPL GOOGL` |
| `YCRV` | Treasury curve vs 1 month and 1 year ago, tenor changes, and the 2s10s, 3M10Y, 5s30s, 2s5s10s and 2s30s spreads | `YCRV` |
| `CORR [T1 T2 …]` | Daily log-return correlation heatmap over 3M to 5Y, with a default cross-asset set | `CORR SPY TLT GLD` |
| `BT <T> <SMA\|RSI\|MACD>` | Runs a backtest in pane 4 | `BT SPY SMA` |
| `PORT` | Portfolio with P&L, weights, 1-year vol, beta vs SPY and 1-day VaR | `PORT` |
| `PORT ADD <T> <SH> [COST]` | Adds a position, averaging the cost if you already hold it. Cost defaults to the last price. | `PORT ADD AAPL 10 190` |
| `PORT DEL <T>` / `PORT CLEAR` | Removes one position or all of them | `PORT DEL AAPL` |
| `CSV [T]` / `CSV CLEAR <T>` | Loads a local `Date,Open,High,Low,Close,Volume` file for a ticker, or reverts it | `CSV AAPL` |
| `LIVE [ON\|OFF]` | Pauses or resumes quote polling | `LIVE OFF` |
| `NEWS [T]` | Focuses the news pane on a ticker | `NEWS TSLA` |
| `HELP` | Lists commands and shortcuts | `HELP` |

Aliases: `EURUSD`, `USDJPY`, `TNX`/`US10Y`, `NKY`/`N225`, `UKX`/`FTSE`, `SX5E`/`STOXX`, `GOOG`, `FB`.
Any other Yahoo symbol works as typed, for example `BRK-B`, `^GSPC` or `GC=F`.

## Keyboard

| Key | Action |
|---|---|
| `ESC` or `/` | Focus the command line (`ESC` also closes pop-ups and clears the input) |
| `↑` / `↓` | Step through command history (saved in the browser) |
| `TAB` | Complete the first matching hint |
| `ENTER` | Run the command |
| `F1`–`F5` | HELP · MKTS · FA · OMON · YCRV |

## Backtest method

- **Signals:** SMA is long when SMA50 > SMA200. RSI uses Wilder RSI(14), buys below 30 and sells above 70. MACD is long when the 12/26 line is above its 9-period signal.
- **Execution:** long or flat only. The signal is set at the close and the position is held from the next bar, so there's no look-ahead. Each position change costs 5 bp.
- **Data:** split-adjusted daily closes over up to 10 years. This is price return only, so dividends are excluded.
- **Metrics:** total return, CAGR, volatility, Sharpe and Sortino (rf = 0), max drawdown, Calmar, 1-day historical VaR 95%, win rate (per closed trade), trade count, the end value of $10K, and the current signal (BUY or SELL if it flipped today, otherwise LONG or FLAT). Buy-and-hold is measured over the same window.

## Known limits

- Yahoo's endpoint is unofficial and can be delayed, rate-limited or changed without notice.
- Ratios in `DES` and `RV` use the **last fiscal year** from 10-K data, not the trailing twelve months. There's no forward P/E or analyst consensus.
- Company descriptions are bundled reference text for about 20 well-known tickers. Other equities show their SEC industry classification instead.
- If Cboe has no chain for a ticker, `OMON` shows Black-Scholes prices around the real spot price, clearly marked **MODELED**.
- Any ticker that fails to load shows a red **SIM** or **SIMULATED** label wherever it appears.
- The Treasury curve is end of day. The server caches data in memory only, so it starts cold each time you run it.
- The UI loads React, ReactDOM and Babel from `cdn.jsdelivr.net`, so the page needs internet even in simulated mode.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Bottom bar says `SIMULATED` | The page couldn't reach the server. Open it through `http://127.0.0.1:8765`, not by double-clicking the file. |
| `NO DATA FOR XYZ` | Check the Yahoo symbol format, for example `BRK-B`, `^GSPC` or `EURUSD=X`. |
| `FA` shows "No SEC financials" | The ticker isn't a U.S. 10-K filer, or the SEC blocked the request. Set `SEC_USER_AGENT`. |
| Quotes stop updating | Yahoo may be rate-limiting you. Check the server terminal for errors, wait a minute, then try `LIVE ON`. |
| Blank page with a CDN error | The page couldn't load React from `cdn.jsdelivr.net`. Check your connection. |

All data is for information only and is not investment advice.

This is an independent personal project, not affiliated with or endorsed by Bloomberg L.P.
"Bloomberg" and "Bloomberg Terminal" are trademarks of Bloomberg L.P.
