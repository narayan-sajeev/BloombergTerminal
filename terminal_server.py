#!/usr/bin/env python3
"""
terminal_server.py: real-data backend for market-terminal.html

    python3 terminal_server.py            # opens http://127.0.0.1:8765 in your browser

Standard library only. No API keys and no accounts. Sources:
  * Prices, history, intraday:  Yahoo Finance v8 chart endpoint (unofficial; quotes may be delayed)
  * Headlines:                  Yahoo Finance per-symbol RSS feed
  * Treasury curve:             U.S. Treasury daily par yield curve (home.treasury.gov)
  * Financial statements:       SEC EDGAR XBRL company facts (annual 10-K data)
  * Option chains:              Cboe delayed-quote JSON used by cboe.com

The browser cannot call these sites directly (they don't send CORS headers), so this
script fetches them for the page and caches the results in memory.

Optional environment variables:
  TERMINAL_PORT=8765
  SEC_USER_AGENT="Your Name your@email.com"   (SEC asks automated clients to identify themselves)
"""
import csv, datetime, email.utils, gzip, html, io, json, math, os, re, sys, threading, time, webbrowser
import urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("TERMINAL_PORT", "8765"))
HERE = os.path.dirname(os.path.abspath(__file__))
HTML_FILE = os.path.join(HERE, "market-terminal.html")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
SEC_UA = os.environ.get("SEC_USER_AGENT", "NoKeyTerminal/1.0 personal-research terminal-user@example.com")
SYM_RE = re.compile(r"^[\^A-Za-z0-9.\-=_]{1,15}$")
POOL = ThreadPoolExecutor(max_workers=6)


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


class Upstream(Exception):
    pass


class NotFound(Exception):
    pass


class Cache:
    def __init__(self):
        self.d, self.lock = {}, threading.Lock()

    def get(self, k, ttl):
        with self.lock:
            v = self.d.get(k)
        return v[1] if v and time.time() - v[0] < ttl else None

    def set(self, k, val):
        with self.lock:
            self.d[k] = (time.time(), val)
        return val


CACHE = Cache()


def cached(key, ttl, fn):
    v = CACHE.get(key, ttl)
    return v if v is not None else CACHE.set(key, fn())


def http_get(url, headers=None, timeout=20):
    h = {"User-Agent": UA, "Accept": "*/*", "Accept-Encoding": "gzip"}
    if headers:
        h.update(headers)
    host, last = urllib.parse.urlsplit(url).netloc, None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout) as r:
                data = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    data = gzip.decompress(data)
                return data
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code} from {host}"
            if e.code == 404:
                raise NotFound(last)
            if e.code in (429, 500, 502, 503, 504):
                time.sleep(1.5 * (attempt + 1))
                continue
            raise Upstream(last)
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last = f"{host}: {getattr(e, 'reason', e)}"
            time.sleep(0.7 * (attempt + 1))
    raise Upstream(last or f"{host}: request failed")


def get_json(url, headers=None, timeout=20):
    return json.loads(http_get(url, headers, timeout).decode("utf-8"))


def clean(o):
    if isinstance(o, float):
        return o if math.isfinite(o) else None
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    return o


# ------------------------------------------------------------------ Yahoo
YSEM = threading.Semaphore(4)


def yahoo_chart(sym, rng, interval):
    q, err = urllib.parse.quote(sym, safe=""), None
    for host in ("query1", "query2"):
        url = (f"https://{host}.finance.yahoo.com/v8/finance/chart/{q}"
               f"?range={rng}&interval={interval}&includePrePost=false&events=div%2Csplit")
        try:
            with YSEM:
                j = get_json(url)
        except NotFound:
            raise NotFound(f"Yahoo Finance has no data for {sym}")
        except Upstream as e:
            err = str(e)
            continue
        ch = j.get("chart") or {}
        if ch.get("error"):
            raise NotFound(f"Yahoo: {ch['error'].get('description') or ch['error'].get('code')}")
        res = (ch.get("result") or [None])[0]
        if not res:
            raise NotFound(f"Yahoo returned no result for {sym}")
        return res
    raise Upstream(err or "Yahoo Finance unavailable")


def _r(x):
    return None if x is None else round(float(x), 6)


def to_bars(res, intraday=False):
    meta = res.get("meta") or {}
    off = meta.get("gmtoffset") or 0
    ts = res.get("timestamp") or []
    q = ((res.get("indicators") or {}).get("quote") or [{}])[0]
    O, H, L, Cl, V = (q.get(k) or [] for k in ("open", "high", "low", "close", "volume"))
    at = lambda a, i: a[i] if i < len(a) else None
    out, seen = [], {}
    for i, t in enumerate(ts):
        c = at(Cl, i)
        if c is None:
            continue
        o = at(O, i) if at(O, i) is not None else c
        hi = at(H, i) if at(H, i) is not None else max(o, c)
        lo = at(L, i) if at(L, i) is not None else min(o, c)
        dt = datetime.datetime.fromtimestamp(t + off, datetime.timezone.utc)
        key = dt.strftime("%Y-%m-%d %H:%M" if intraday else "%Y-%m-%d")
        bar = {"t": key, "o": _r(o), "h": _r(max(hi, o, c)), "l": _r(min(lo, o, c)), "c": _r(c), "v": int(at(V, i) or 0)}
        if intraday:
            bar["lbl"] = dt.strftime("%H:%M")
        if key in seen:
            out[seen[key]] = bar
        else:
            seen[key] = len(out)
            out.append(bar)
    return out


def meta_out(m):
    t, off = m.get("regularMarketTime"), m.get("gmtoffset") or 0
    date = datetime.datetime.fromtimestamp(t + off, datetime.timezone.utc).strftime("%Y-%m-%d") if t else None
    return {"name": m.get("longName") or m.get("shortName") or m.get("symbol"),
            "exch": m.get("fullExchangeName") or m.get("exchangeName"), "ccy": m.get("currency"),
            "type": m.get("instrumentType"), "price": m.get("regularMarketPrice"), "time": t, "date": date,
            "high": m.get("regularMarketDayHigh"), "low": m.get("regularMarketDayLow"),
            "volume": m.get("regularMarketVolume"), "tz": m.get("exchangeTimezoneName")}


def history(sym):
    def load():
        res = yahoo_chart(sym, "10y", "1d")
        bars, mo = to_bars(res), meta_out(res.get("meta") or {})
        if not bars:
            raise NotFound(f"No price history for {sym}")
        p = mo["price"]
        if p and mo["date"]:
            last = bars[-1]
            if last["t"] == mo["date"]:
                last["c"] = p
                last["h"], last["l"] = max(last["h"], p), min(last["l"], p)
            elif mo["date"] > last["t"]:
                bars.append({"t": mo["date"], "o": p, "h": mo["high"] or p, "l": mo["low"] or p, "c": p, "v": mo["volume"] or 0})
        log(f"history {sym}: {len(bars)} bars {bars[0]['t']} -> {bars[-1]['t']}")
        return {"sym": sym, "bars": bars, "meta": mo}
    return cached(("hist", sym), 1800, load)


def one_quote(sym):
    def load():
        res = yahoo_chart(sym, "5d", "1d")
        mo, bars = meta_out(res.get("meta") or {}), to_bars(res)
        today = next((b for b in reversed(bars) if b["t"] == mo["date"]), None)
        return {"price": mo["price"], "date": mo["date"], "time": mo["time"], "high": mo["high"],
                "low": mo["low"], "volume": mo["volume"], "open": today["o"] if today else None}
    return cached(("q", sym), 15, load)


def quotes(syms):
    out, errors = {}, {}
    futs = {s: POOL.submit(one_quote, s) for s in syms}
    for s, f in futs.items():
        try:
            out[s] = f.result()
        except Exception as e:
            errors[s] = str(e)
    return {"quotes": out, "errors": errors}


def intraday(sym, tf):
    def load():
        if tf == "5D":
            bars = to_bars(yahoo_chart(sym, "5d", "30m"), True)
        else:
            bars = to_bars(yahoo_chart(sym, "1d", "5m"), True)
            if len(bars) < 2:
                bars = to_bars(yahoo_chart(sym, "5d", "5m"), True)
                if bars:
                    d = bars[-1]["t"][:10]
                    bars = [b for b in bars if b["t"].startswith(d)]
        if not bars:
            raise NotFound(f"No intraday data for {sym}")
        return {"sym": sym, "tf": tf, "bars": bars}
    return cached(("intra", sym, tf), 60, load)


def news(s):
    def load():
        url = "https://feeds.finance.yahoo.com/rss/2.0/headline?" + urllib.parse.urlencode({"s": s, "region": "US", "lang": "en-US"})
        root = ET.fromstring(http_get(url))
        items = []
        for k, it in enumerate(root.iter("item")):
            title = html.unescape((it.findtext("title") or "").strip())
            if not title:
                continue
            link = (it.findtext("link") or "").strip()
            desc = html.unescape(re.sub(r"<[^>]+>", "", it.findtext("description") or "")).strip()
            pub = it.findtext("pubDate")
            try:
                ts = email.utils.parsedate_to_datetime(pub).timestamp() * 1000 if pub else time.time() * 1000
            except Exception:
                ts = time.time() * 1000
            src = (it.findtext("source") or "").strip()
            if not src and link:
                src = urllib.parse.urlsplit(link).netloc.replace("www.", "").split(".")[0].upper()
            items.append({"id": f"{s}-{k}-{int(ts)}", "ts": ts, "src": (src or "YAHOO")[:14].upper(),
                          "head": title, "body": [desc] if desc else [], "link": link})
        items.sort(key=lambda x: -x["ts"])
        return {"s": s, "items": items[:40]}
    return cached(("news", s), 300, load)


# ------------------------------------------------------------------ Treasury
TEN_CSV = ["3 Mo", "6 Mo", "2 Yr", "5 Yr", "10 Yr", "30 Yr"]
TEN_XML = ["BC_3MONTH", "BC_6MONTH", "BC_2YEAR", "BC_5YEAR", "BC_10YEAR", "BC_30YEAR"]


def _num(v):
    try:
        return float(v) if v not in (None, "", "N/A") else None
    except ValueError:
        return None


def treasury_year(y):
    out = {}
    url = (f"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/{y}/all"
           f"?type=daily_treasury_yield_curve&field_tdr_date_value={y}&page&_format=csv")
    try:
        for r in csv.DictReader(io.StringIO(http_get(url).decode("utf-8-sig"))):
            d = (r.get("Date") or "").strip()
            if "/" in d:
                mm, dd, yy = d.split("/")
                d = f"{yy}-{mm.zfill(2)}-{dd.zfill(2)}"
            if re.match(r"^\d{4}-\d{2}-\d{2}$", d):
                out[d] = [_num((r.get(k) or "").strip()) for k in TEN_CSV]
    except Exception as e:
        log(f"treasury csv {y}: {e}; trying XML feed")
    if out:
        return out
    url = f"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value={y}"
    root = ET.fromstring(http_get(url))
    for el in root.iter():
        if el.tag.endswith("}properties") or el.tag == "properties":
            rec = {c.tag.split("}")[-1]: (c.text or "") for c in el}
            d = rec.get("NEW_DATE", "")[:10]
            if d:
                out[d] = [_num(rec.get(k)) for k in TEN_XML]
    return out


def curve():
    def load():
        y = datetime.date.today().year
        rows = {}
        for yr in (y - 1, y):
            try:
                rows.update(treasury_year(yr))
            except Exception as e:
                log(f"treasury {yr}: {e}")
        if len(rows) < 260:
            try:
                rows.update(treasury_year(y - 2))
            except Exception:
                pass
        if not rows:
            raise Upstream("Treasury yield curve unavailable")
        dates = sorted(rows)
        prev, R = [None] * 6, []
        for d in dates:
            vals = [v if v is not None else prev[i] for i, v in enumerate(rows[d])]
            prev = vals
            R.append(vals)
        keep = [i for i, r in enumerate(R) if all(v is not None for v in r)]
        return {"dates": [dates[i] for i in keep], "rows": [R[i] for i in keep], "source": "U.S. Treasury daily par yield curve"}
    return cached(("curve",), 3600, load)


# ------------------------------------------------------------------ SEC EDGAR
SEC_H = lambda: {"User-Agent": SEC_UA}
FORMS = {"10-K", "10-K/A", "10-KT", "20-F", "20-F/A", "40-F"}
T = {
    "rev": ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet",
            "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueGoodsNet", "RevenuesNetOfInterestExpense"],
    "cogs": ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold",
             "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization"],
    "gp": ["GrossProfit"],
    "rd": ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"],
    "sga": ["SellingGeneralAndAdministrativeExpense"],
    "opi": ["OperatingIncomeLoss"],
    "int": ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt"],
    "pre": ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
            "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
            "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"],
    "tax": ["IncomeTaxExpenseBenefit"],
    "ni": ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
    "eps": ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"],
    "shs": ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfSharesOutstandingBasic"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
    "recv": ["AccountsReceivableNetCurrent", "ReceivablesNetCurrent"],
    "inv": ["InventoryNet"],
    "tca": ["AssetsCurrent"],
    "ppe": ["PropertyPlantAndEquipmentNet"],
    "gw": ["Goodwill"],
    "ta": ["Assets"],
    "cl": ["LiabilitiesCurrent"],
    "ltd": ["LongTermDebtNoncurrent", "LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"],
    "tl": ["Liabilities"],
    "eq": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
    "cfo": ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    "da": ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet"],
    "sbc": ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"],
    "div": ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"],
    "buy": ["PaymentsForRepurchaseOfCommonStock"],
}
UNITS = {"eps": ("USD/shares",), "shs": ("shares",)}
INSTANT = {"cash", "recv", "inv", "tca", "ppe", "gw", "ta", "cl", "ltd", "tl", "eq"}


def _d(s):
    return datetime.date.fromisoformat(s)


def series(facts, tags, units, flow):
    out = {}
    for tag in tags:
        node = (facts.get("us-gaap") or {}).get(tag)
        if not node:
            continue
        for u in units:
            for e in (node.get("units") or {}).get(u, []):
                if e.get("form") not in FORMS or "end" not in e or e.get("val") is None:
                    continue
                if flow:
                    if "start" not in e:
                        continue
                    if not 340 <= (_d(e["end"]) - _d(e["start"])).days <= 380:
                        continue
                elif "start" in e:
                    continue
                prev = out.get(e["end"])
                if prev is None or (prev[2] == tag and e.get("filed", "") > prev[1]):
                    out[e["end"]] = (e["val"], e.get("filed", ""), tag)
    return {k: v[0] for k, v in out.items()}


def sec_cik(sym):
    def load():
        j = get_json("https://www.sec.gov/files/company_tickers.json", SEC_H())
        return {v["ticker"].upper(): int(v["cik_str"]) for v in j.values()}
    m = cached(("sec_tickers",), 86400, load)
    s = sym.upper()
    return m.get(s) or m.get(s.replace(".", "-")) or m.get(s.replace("-", "."))


def fin(sym):
    def load():
        cik = sec_cik(sym)
        if not cik:
            raise NotFound(f"{sym} is not in the SEC ticker list (ETFs, indices, FX and most non-U.S. listings have no 10-K data)")
        facts = get_json(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json", SEC_H(), 45).get("facts") or {}
        try:
            sub = get_json(f"https://data.sec.gov/submissions/CIK{cik:010d}.json", SEC_H())
        except Exception:
            sub = {}
        S = {k: series(facts, tags, UNITS.get(k, ("USD",)), k not in INSTANT) for k, tags in T.items()}
        raw = sorted(set(S["rev"]) | set(S["ni"]) | set(S["cfo"]))
        ends = []
        for e in raw:
            if ends and (_d(e) - _d(ends[-1])).days < 20:
                ends[-1] = e
            else:
                ends.append(e)
        ends = ends[-4:]
        if not ends:
            raise NotFound(f"No annual XBRL financials found for {sym}")

        def pick(s, end):
            if end in s:
                return s[end]
            best = None
            for k, v in s.items():
                dd = abs((_d(k) - _d(end)).days)
                if dd <= 20 and (best is None or dd < best[0]):
                    best = (dd, v)
            return best[1] if best else None

        V = {k: [pick(S[k], e) for e in ends] for k in S}
        n = len(ends)
        ok = lambda *xs: all(x is not None for x in xs)
        op = lambda f, a, b: [f(a[i], b[i]) if ok(a[i], b[i]) else None for i in range(n)]
        neg = lambda a: [-x if x is not None else None for x in a]
        div = lambda a, b: [a[i] / b[i] if ok(a[i], b[i]) and b[i] else None for i in range(n)]
        gp = [V["gp"][i] if V["gp"][i] is not None else (V["rev"][i] - V["cogs"][i] if ok(V["rev"][i], V["cogs"][i]) else None) for i in range(n)]
        fcf = op(lambda a, b: a - b, V["cfo"], V["capex"])
        R = lambda lbl, vals, kind="$", key=0: [lbl, vals, kind, key]
        income = [R("Revenue", V["rev"], "$", 1), R("Cost of Revenue", V["cogs"]), R("Gross Profit", gp, "$", 1),
                  R("Research & Development", V["rd"]), R("SG&A", V["sga"]), R("Operating Income", V["opi"], "$", 1),
                  R("Interest Expense", V["int"]), R("Pretax Income", V["pre"]), R("Income Tax", V["tax"]),
                  R("Net Income", V["ni"], "$", 1), R("Diluted EPS", V["eps"], "eps", 1), R("Diluted Shares", V["shs"], "sh"),
                  R("Gross Margin", div(gp, V["rev"]), "pct"), R("Operating Margin", div(V["opi"], V["rev"]), "pct"),
                  R("Net Margin", div(V["ni"], V["rev"]), "pct")]
        balance = [R("Cash & Equivalents", V["cash"]), R("Receivables", V["recv"]), R("Inventory", V["inv"]),
                   R("Total Current Assets", V["tca"], "$", 1), R("PP&E, net", V["ppe"]), R("Goodwill", V["gw"]),
                   R("Total Assets", V["ta"], "$", 1), R("Current Liabilities", V["cl"]), R("Long-Term Debt", V["ltd"]),
                   R("Total Liabilities", V["tl"], "$", 1), R("Shareholders' Equity", V["eq"], "$", 1),
                   R("Net Debt", op(lambda a, b: a - b, V["ltd"], V["cash"])), R("Debt / Equity", div(V["ltd"], V["eq"]), "x")]
        cashflow = [R("Net Income", V["ni"]), R("Depreciation & Amort.", V["da"]), R("Stock-Based Comp.", V["sbc"]),
                    R("Cash from Operations", V["cfo"], "$", 1), R("Capital Expenditure", neg(V["capex"])),
                    R("Free Cash Flow", fcf, "$", 1), R("Dividends Paid", neg(V["div"])),
                    R("Share Repurchases", neg(V["buy"])), R("FCF Margin", div(fcf, V["rev"]), "pct")]
        keep = lambda rows: [r for r in rows if any(v is not None for v in r[1])]
        L = lambda k: V[k][-1]
        g = (V["rev"][-1] / V["rev"][-2] - 1) if n > 1 and ok(V["rev"][-1], V["rev"][-2]) and V["rev"][-2] else None
        so_node = ((facts.get("dei") or {}).get("EntityCommonStockSharesOutstanding") or {}).get("units", {}).get("shares", [])
        shares_out = None
        if so_node:
            best = max(so_node, key=lambda e: (e.get("end", ""), e.get("filed", "")))
            shares_out = sum(e["val"] for e in so_node if e.get("end") == best.get("end") and e.get("accn") == best.get("accn"))
        rec = (sub.get("filings") or {}).get("recent") or {}
        as_of = next((d for f, d in zip(rec.get("form", []), rec.get("filingDate", [])) if f in FORMS), None)
        addr = (sub.get("addresses") or {}).get("business") or {}
        log(f"fin {sym}: CIK {cik}, periods {ends}")
        return {"sym": sym, "years": ["FY" + e[:4] for e in ends], "ends": ends,
                "income": keep(income), "balance": keep(balance), "cashflow": keep(cashflow),
                "latest": {"rev": L("rev"), "ni": L("ni"), "eps": L("eps"), "opi": L("opi"), "da": L("da"), "cash": L("cash"),
                           "ltd": L("ltd"), "eq": L("eq"), "divs": L("div"), "g": g, "gm": div(gp, V["rev"])[-1],
                           "om": div(V["opi"], V["rev"])[-1], "fcf": fcf[-1], "shs": L("shs")},
                "sharesOut": shares_out, "asOf": as_of, "source": "SEC EDGAR XBRL company facts (10-K)",
                "profile": {"name": sub.get("name"), "sic": sub.get("sicDescription"), "city": addr.get("city"),
                            "state": addr.get("stateOrCountry"), "fye": sub.get("fiscalYearEnd"), "cik": cik,
                            "exchanges": sub.get("exchanges")}}
    return cached(("fin", sym), 43200, load)


# ------------------------------------------------------------------ Cboe options
OCC = re.compile(r"^(.*?)(\d{6})([CP])(\d{8})$")


def options(sym):
    def load():
        s = sym.upper()
        cs = "_" + s[1:] if s.startswith("^") else s
        j = get_json(f"https://cdn.cboe.com/api/global/delayed_quotes/options/{urllib.parse.quote(cs)}.json",
                     {"Referer": "https://www.cboe.com/", "Origin": "https://www.cboe.com"})
        d = j.get("data") or {}
        spot = d.get("current_price") or d.get("close") or d.get("prev_day_close")
        today = datetime.date.today()
        chains = {}
        for o in d.get("options") or []:
            m = OCC.match(o.get("option") or "")
            if not m:
                continue
            exp = datetime.datetime.strptime(m.group(2), "%y%m%d").date()
            if exp < today:
                continue
            K = int(m.group(4)) / 1000
            iv = o.get("iv")
            iv = iv * 100 if iv is not None and iv <= 5 else iv
            side = {"bid": o.get("bid"), "ask": o.get("ask"), "last": o.get("last_trade_price"), "iv": iv,
                    "vol": o.get("volume"), "oi": o.get("open_interest"), "d": o.get("delta")}
            row = chains.setdefault(exp, {}).setdefault(K, {"K": K, "c": None, "p": None})
            key = "c" if m.group(3) == "C" else "p"
            if row[key] is None:
                row[key] = side
        if not chains or not spot:
            raise NotFound(f"Cboe has no listed options for {sym}")
        exps = []
        for exp in sorted(chains)[:10]:
            rows = sorted(chains[exp].values(), key=lambda r: abs(r["K"] - spot))[:21]
            rows.sort(key=lambda r: r["K"])
            exps.append({"ds": exp.isoformat(), "days": (exp - today).days, "monthly": 15 <= exp.day <= 21 and exp.weekday() == 4, "rows": rows})
        return {"sym": sym, "spot": spot, "asOf": j.get("timestamp"), "expiries": exps, "source": "Cboe delayed quotes"}
    return cached(("opt", sym), 60, load)


# ------------------------------------------------------------------ HTTP server
class Handler(BaseHTTPRequestHandler):
    server_version = "NoKeyTerminal/1.0"

    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json; charset=utf-8"):
        data = body if isinstance(body, bytes) else json.dumps(clean(body), separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        qs = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        path = u.path
        if path in ("/", "/index.html", "/market-terminal.html"):
            try:
                with open(HTML_FILE, "rb") as f:
                    return self.send(200, f.read(), "text/html; charset=utf-8")
            except OSError:
                return self.send(404, {"error": f"market-terminal.html not found next to {os.path.basename(__file__)}"})
        if not path.startswith("/api/"):
            return self.send(404, {"error": "not found"})

        def sym(k="sym"):
            s = (qs.get(k) or "").strip().upper()
            if not SYM_RE.match(s):
                raise ValueError(f"bad symbol '{s}'")
            return s
        try:
            if path == "/api/health":
                return self.send(200, {"ok": True, "mode": "live", "sources": ["Yahoo Finance", "U.S. Treasury", "SEC EDGAR", "Cboe"]})
            if path == "/api/history":
                return self.send(200, history(sym()))
            if path == "/api/quotes":
                syms = [s for s in (qs.get("syms") or "").upper().split(",") if SYM_RE.match(s)][:40]
                return self.send(200, quotes(syms))
            if path == "/api/intraday":
                tf = "5D" if (qs.get("tf") or "").upper() == "5D" else "1D"
                return self.send(200, intraday(sym(), tf))
            if path == "/api/curve":
                return self.send(200, curve())
            if path == "/api/fin":
                return self.send(200, fin(sym()))
            if path == "/api/options":
                return self.send(200, options(sym()))
            if path == "/api/news":
                s = ",".join(x for x in (qs.get("s") or "").upper().split(",") if SYM_RE.match(x))[:80]
                if not s:
                    raise ValueError("missing symbol")
                return self.send(200, news(s))
            return self.send(404, {"error": "unknown endpoint"})
        except ValueError as e:
            return self.send(400, {"error": str(e)})
        except NotFound as e:
            return self.send(404, {"error": str(e)})
        except Exception as e:
            log(f"{path} {qs}: {e}")
            return self.send(502, {"error": str(e)})


def main():
    srv, port = None, PORT
    for p in range(PORT, PORT + 10):
        try:
            srv = ThreadingHTTPServer(("127.0.0.1", p), Handler)
            port = p
            break
        except OSError:
            continue
    if not srv:
        sys.exit(f"No free port between {PORT} and {PORT + 9}")
    url = f"http://127.0.0.1:{port}/"
    log(f"Terminal running at {url}  (Ctrl+C to stop)")
    log("Sources: Yahoo Finance (prices, news) · U.S. Treasury (curve) · SEC EDGAR (financials) · Cboe (options)")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        log("stopped")


if __name__ == "__main__":
    main()
