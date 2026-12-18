#!/usr/bin/env python3
"""
Live smoke test: asks a running terminal server for one sample of every kind of data and reports
what came back. The unit tests run offline against canned responses; this checks the real
upstream sources (Yahoo, SEC, Treasury, FRED, publishers' pages) end to end.

Start the server in one window (python3 terminal_server.py), then in another run:

    python3 scripts/smoke_test.py

To check a server on another address, pass it as the argument, e.g.
python3 scripts/smoke_test.py http://127.0.0.1:8799

Exit code 0 when every check passes, 1 otherwise. Standard library only.
"""
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765").rstrip("/")
results = []


def report(ok, name, secs, detail):
    results.append((ok, name, secs, detail))
    print(f"  {'PASS' if ok else 'FAIL'}  {name:<40}  {secs:5.1f}s  {detail}", flush=True)


def get(path, timeout=120):
    t = time.time()
    try:
        with urllib.request.urlopen(BASE + path, timeout=timeout) as r:
            body = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:  # the server explains failures in a JSON body
        try:
            msg = json.loads(e.read().decode("utf-8")).get("error")
        except Exception:
            msg = None
        raise AssertionError(f"HTTP {e.code}: {msg or e.reason}") from None
    return body, time.time() - t


def check(name, path, test, timeout=120):
    """test(body) -> short detail string; raise AssertionError (or anything) to fail."""
    try:
        body, secs = get(path, timeout)
        if isinstance(body, dict) and body.get("error"):
            raise AssertionError(body["error"])
        report(True, name, secs, test(body))
        return body
    except Exception as e:  # report and keep going
        report(False, name, 0, f"{type(e).__name__}: {e}")
        return None


def need(cond, msg):
    if not cond:
        raise AssertionError(msg)


def years(a, b):
    return (time.mktime(time.strptime(b, "%Y-%m-%d")) - time.mktime(time.strptime(a, "%Y-%m-%d"))) / (365.25 * 86400)


q = urllib.parse.quote
print(f"Checking {BASE} (each line appears as its check finishes; the first run fetches from scratch)\n")
check("server health", "/api/health", lambda j: f"version {j.get('version')}, SEC contact {'set' if j.get('secUserAgent') else 'NOT set'}")
check("S&P 500 constituents", "/api/universe", lambda j: (need(len(j.get("holdings") or []) >= 400, "fewer than 400 holdings"), f"{len(j['holdings'])} companies from {j.get('source')}")[1])

h = check("10-year daily history (AAPL)", "/api/history?sym=AAPL",
          lambda j: (need(len(j["bars"]) > 2000, "under 2,000 bars"), f"{len(j['bars'])} bars {j['bars'][0]['t']} → {j['bars'][-1]['t']}, {len(j['events']['div'])} dividends")[1])
check("full history, MAX (AAPL)", "/api/history?sym=AAPL&range=max",
      lambda j: (need(j["bars"][0]["t"] < "1990-01-01", "starts after 1990"), f"from {j['bars'][0]['t']}")[1])

syms = ["AAPL", "MSFT", "^GSPC", "^TNX", "EURUSD=X", "GC=F", "BTC-USD", "SPY"]
check("batch quotes (8 kinds of instrument)", "/api/quotes?syms=" + q(",".join(syms), safe=","),
      lambda j: (need(len(j["quotes"]) == len(syms), f"missing {sorted(set(syms) - set(j['quotes']))}, errors {j.get('errors')}"),
                 "all returned · AAPL " + str(j["quotes"]["AAPL"]["price"]) + " on " + str(j["quotes"]["AAPL"]["date"]))[1])
check("intraday 1D (SPY)", "/api/intraday?sym=SPY&tf=1D", lambda j: (need(len(j["bars"]) > 50, "few bars"), f"{len(j['bars'])} five-minute bars")[1])
check("ticker search", "/api/search?q=nvidia", lambda j: (need(any(r["sym"] == "NVDA" for r in j["results"]), "NVDA not found"), f"{len(j['results'])} results")[1])

news = check("headlines (AAPL)", "/api/news?s=AAPL", lambda j: (need(len(j["items"]) > 0, "no items"), f"{len(j['items'])} headlines")[1])
if news and news["items"]:
    previews = 0
    for it in news["items"][:6]:
        try:
            a, _ = get("/api/article?url=" + q(it["link"], safe=""), 30)
            if a.get("paras"):
                previews += 1
        except Exception:
            pass
    report(previews > 0, "news previews (first 6 headlines)", 0, f"{previews}/6 readable (paywalled sites fall back to the summary)")

check("release calendar (Fed, BLS, BEA)", "/api/calendar",
      lambda j: (need(len(j["events"]) > 0, "no events"), f"{len(j['events'])} events: " + ", ".join(f"{k} {sum(1 for e in j['events'] if e['kind'] == k)}" for k in ("FOMC", "CPI", "JOBS", "PCE", "GDP")) + (f" · unreadable: {', '.join(j['errors'])}" if j.get("errors") else ""))[1])
check("market hours today (holidays, early closes)", "/api/market",
      lambda j: (need(j["end"] > j["start"], "bad period"), f"{time.strftime('%a %d %b %H:%M', time.localtime(j['start']))}, {(j['end'] - j['start']) // 60} min session")[1])
check("Treasury curve", "/api/curve", lambda j: (need(len(j["rows"]) > 100, "short curve history"), f"{len(j['rows'])} days, latest {j['dates'][-1]}")[1])
# the same 14 series the Economy tab asks for, so this measures what the page actually gets
ECO_IDS = "DFF,T10Y2Y,DFII10,T10YIE,CPIAUCSL,CPILFESL,PCEPILFE,UNRATE,PAYEMS,ICSA,A191RL1Q225SBEA,INDPRO,RSAFS,UMCSENT"
check("FRED economic data (Economy tab's 14 series)", "/api/fred?ids=" + ECO_IDS,
      lambda j: (need(len(j["series"]) >= 12, f"only {len(j['series'])}/14: {j.get('errors')}"), f"{len(j['series'])}/14 series, CPI through " + j["series"]["CPIAUCSL"]["dates"][-1])[1], timeout=180)
check("SEC financial statements (AAPL)", "/api/fin?sym=AAPL", lambda j: (need(j.get("ttm"), "no TTM figures"), "TTM and annual statements present")[1])
check("SEC filings (AAPL)", "/api/filings?sym=AAPL", lambda j: f"{len(j.get('filings') or j.get('rows') or [])} filings")
check("insider trades (AAPL)", "/api/insiders?sym=AAPL", lambda j: f"{len(j.get('txs') or j.get('rows') or [])} transactions")
check("analyst & ownership profile (AAPL)", "/api/profile?sym=AAPL&kind=EQUITY", lambda j: "profile present" if j else "empty")
check("fund profile (VOO)", "/api/profile?sym=VOO&kind=ETF", lambda j: (need(j.get("fund"), "no fund data"), f"{len(j['fund'].get('holdings') or [])} top holdings")[1])
e = check("earnings dates, heavy filer (GS)", "/api/earnings?sym=GS",
          lambda j: (need(len(j["events"]) >= 8, f"only {len(j['events'])} releases"),
                     f"{len(j['events'])} releases, {j['events'][0]['date']} → {j['events'][-1]['date']} ({years(j['events'][0]['date'], j['events'][-1]['date']):.1f} years)"
                     + ("" if years(j['events'][0]['date'], j['events'][-1]['date']) >= 9 else " · under 9 years: older SEC pages not all read"))[1])
check("Compare peers, S&P 500 member (NVDA)", "/api/peers?sym=NVDA",
      lambda j: (need(len(j["peers"]) >= 2, "fewer than 2 peers"), f"{', '.join(p['sym'] for p in j['peers'])} ({j['basis']}; sector fund {j.get('sectorEtf')})")[1])
check("Compare peers, not in the S&P 500 (ARM)", "/api/peers?sym=ARM",
      lambda j: (need(len(j["peers"]) >= 1, "no peers"), f"{', '.join(p['sym'] for p in j['peers'])} ({j['basis']}; sector fund {j.get('sectorEtf')})")[1])
check("S&P 500 movers", "/api/movers", lambda j: (need(len(j["rows"]) >= 400, "fewer than 400 quotes"), f"{len(j['rows'])} quotes, {sum(1 for r in j['rows'] if r.get('earnTs'))} with earnings dates")[1])
check("screener", "/api/screen", lambda j: f"{len(j['rows'])} rows, fundamentals {j.get('done')}/{j.get('total')}", timeout=180)
check("crypto & ETF facts (batch)", "/api/qx?syms=BTC-USD,VOO", lambda j: (need(len(j.get("quotes") or {}) == 2, f"got {sorted(j.get('quotes') or {})}"), "both symbols")[1])
check("weekly long history (VOO, SPY)", "/api/long?syms=VOO,SPY", lambda j: (need(len(j["series"]) == 2, "missing a series"), "both series")[1])

bad = [r for r in results if not r[0]]
print(f"\n{len(results) - len(bad)}/{len(results)} passed" + (" · see FAIL lines above" if bad else ""))
sys.exit(1 if bad else 0)
