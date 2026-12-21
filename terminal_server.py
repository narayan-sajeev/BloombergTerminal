#!/usr/bin/env python3
"""
terminal_server.py: local data server for market-terminal.html

    python3 terminal_server.py            # opens http://127.0.0.1:8765 in your browser

Standard library only (Python 3.9+). No API keys, no accounts.

Sources
  Prices, history, intraday, dividends   Yahoo Finance v8 chart endpoint (unofficial; may be delayed)
  Symbol search, headlines               Yahoo Finance search endpoint, per-symbol RSS feed
  S&P 500 constituents and weights       State Street SPY holdings (then iShares IVV, then Wikipedia + Yahoo caps)
  Treasury curve                         U.S. Treasury daily par yield curve
  Economic data                          FRED graph CSV downloads (St. Louis Fed)
  Financials, filings, insider trades    SEC EDGAR (XBRL company facts, submissions, Form 4)
  Fund profiles, holdings, analyst        Yahoo Finance quoteSummary (anonymous session cookie + crumb,
  ratings, estimates, ownership           the same token any visitor's browser receives)

Browsers can't call these sites directly (no CORS headers), so this script fetches them
and serves the page. Results are cached in memory and on disk; when a source fails, the
last good copy is served and marked stale.

Environment variables
  SEC_USER_AGENT="Your Name you@email.com"   SEC asks automated clients to identify themselves
  FRED_API_KEY=abcd1234…                     optional free key: economic data from FRED's official API
  TERMINAL_PORT=8765                         first port to try (the next 9 are tried if busy)
  MT_HOME=~/.market-terminal                 where the disk cache lives
  HOST=0.0.0.0                               listen on every network interface (for hosting online;
                                             the default 127.0.0.1 only accepts this computer)
  PORT=10000                                 port set by a hosting service such as Render
  NO_SCREENER_JOB=1                          don't download screener fundamentals in the background
  SCREENER_DATA_URL=https://...              where the hosted screener reads its daily fundamentals snapshot

On Render (detected from its RENDER variable) the server listens on 0.0.0.0, never opens a
browser, and skips the screener's background download, so only SEC_USER_AGENT needs setting.
"""
import csv
import datetime as dt
import email.utils
import gzip
import hashlib
import html
import html.parser
import io
import json
import math
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSION = 3
HOSTED = bool(os.environ.get("RENDER"))  # Render sets RENDER=true in every service
HOST = os.environ.get("HOST") or ("0.0.0.0" if HOSTED else "127.0.0.1")
# A hosting service tells the app which port to use through PORT; locally TERMINAL_PORT or 8765.
PORT = int(os.environ.get("PORT") or os.environ.get("TERMINAL_PORT") or "8765")
NO_SCREENER_JOB = bool(os.environ.get("NO_SCREENER_JOB")) or HOSTED
HERE = Path(__file__).resolve().parent
HTML_FILE = HERE / "market-terminal.html"
HOME = Path(os.environ.get("MT_HOME", Path.home() / ".market-terminal"))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
SEC_UA = os.environ.get("SEC_USER_AGENT", "").strip()  # resolved further in resolve_sec_ua()
CONFIG_FILE = HOME / "config.json"


def _git(key):
    import subprocess
    try:
        return subprocess.run(["git", "config", "--global", key], capture_output=True, text=True, timeout=3).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def resolve_sec_ua(interactive=True):
    """SEC EDGAR requires a User-Agent with a name and email. Use, in order: SEC_USER_AGENT,
    the saved setting, your git name and email, or ask once and save the answer."""
    global SEC_UA
    if SEC_UA:
        return "environment"
    try:
        saved = json.loads(CONFIG_FILE.read_text()).get("sec_user_agent", "")
    except (OSError, ValueError):
        saved = ""
    if saved:
        SEC_UA = saved
        return "saved setting"
    name, email = _git("user.name"), _git("user.email")
    if email and "@" in email and "noreply" not in email:
        SEC_UA = f"{name or 'Personal use'} {email}"
        return "git config"
    if interactive and sys.stdin and sys.stdin.isatty():
        print("\nSEC EDGAR (statements, filings, insider trades) asks for a name and email in each request.\n"
              "It's only sent to sec.gov. Example: Jane Doe jane@example.com")
        try:
            ans = input("Your name and email (Enter to skip): ").strip()
        except EOFError:
            ans = ""
        if "@" in ans:
            SEC_UA = ans
            try:
                HOME.mkdir(parents=True, exist_ok=True)
                cfg = {}
                if CONFIG_FILE.exists():
                    cfg = json.loads(CONFIG_FILE.read_text() or "{}")
                cfg["sec_user_agent"] = ans
                CONFIG_FILE.write_text(json.dumps(cfg, indent=2))
            except (OSError, ValueError):
                pass
            return "saved setting"
    return None
SYM_RE = re.compile(r"^[\^A-Za-z0-9.\-=_]{1,15}$")
POOL = ThreadPoolExecutor(max_workers=6)
# separate pool for the S&P 500 batch quotes, so they never wait behind (or block) work on POOL
QPOOL = ThreadPoolExecutor(max_workers=10)
# FRED single-series downloads (via curl): each takes FRED ~8-10 s to produce (measured cold), so the
# Economy tab's 14 go out together, one round instead of three
FREDPOOL = ThreadPoolExecutor(max_workers=4)  # polite: 14 at once was enough for FRED to start refusing (403)
# SEC documents (Form 4 filings, older filing pages): 5 at a time, well under SEC's 10 requests a second
SECPOOL = ThreadPoolExecutor(max_workers=5)


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


class Upstream(Exception):
    """The source failed (network, rate limit, server error)."""


class NotFound(Exception):
    """The source answered, but has no data for this request."""


# --------------------------------------------------------------------------- cache
class Cache:
    """In-memory TTL cache backed by a JSON snapshot on disk.

    A fresh in-memory value is returned directly. Otherwise the loader runs; on success the
    value is stored in memory and on disk. If the loader raises Upstream, the last disk
    snapshot is returned (any age) with "stale": true added, so the UI keeps working.
    """

    def __init__(self, root: Path):
        self.mem, self.lock, self.root, self.keylocks = {}, threading.Lock(), root / "cache", {}
        try:
            self.root.mkdir(parents=True, exist_ok=True)
        except OSError:
            self.root = None

    def _path(self, key):
        return self.root / (hashlib.sha1(repr(key).encode()).hexdigest() + ".json") if self.root else None

    def peek(self, key, max_age):
        """(value, age in seconds) from memory or disk without loading, or (None, None)."""
        with self.lock:
            hit = self.mem.get(key)
        if hit:
            age = time.time() - hit[0]
            return (hit[1], age) if age < max_age else (None, None)
        p = self._path(key)
        if p and p.exists():
            try:
                snap = json.loads(p.read_text())
                age = time.time() - snap["t"]
                if age < max_age:
                    with self.lock:
                        self.mem.setdefault(key, (snap["t"], snap["v"]))
                    return snap["v"], age
            except (OSError, ValueError, KeyError):
                pass
        return None, None

    def put(self, key, val):
        """Store a value fetched elsewhere (e.g. one row of a batch request) in memory only."""
        with self.lock:
            self.mem[key] = (time.time(), val)
        return val

    def get(self, key, ttl, loader, disk=True, quiet=False):
        # the background refresher (refresh_loop) treats anything past 3/4 of its lifetime as due, so
        # slow data is renewed before it expires; visitors still see the current copy meanwhile
        if getattr(_REFRESH, "force", False):
            ttl = 0  # a forced refresh (e.g. right after an economic release)
        elif getattr(_REFRESH, "on", False):
            ttl = ttl * 0.75
        with self.lock:
            hit = self.mem.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        # Callers asking for the same thing at the same time (the startup warm-up and the browser, or two
        # visitors) share one upstream load: the first loads, the rest wait for its result.
        with self.lock:
            kl = self.keylocks.setdefault(key, threading.Lock())
        with kl:
            with self.lock:
                hit = self.mem.get(key)
            if hit and time.time() - hit[0] < ttl:
                return hit[1]
            return self._load(key, ttl, loader, disk, quiet, hit)

    def _load(self, key, ttl, loader, disk, quiet, hit):
        p = self._path(key) if disk else None
        if p and not hit and p.exists():  # warm start from disk if still fresh
            try:
                snap = json.loads(p.read_text())
                if time.time() - snap["t"] < ttl:
                    with self.lock:
                        self.mem[key] = (snap["t"], snap["v"])
                    return snap["v"]
            except (OSError, ValueError, KeyError):
                pass
        try:
            val = loader()
        except Upstream as e:
            if p and p.exists():
                try:
                    snap = json.loads(p.read_text())
                    if not quiet:
                        log(f"serving stale copy for {key[0]}: {e}")
                    v = snap["v"]
                    if isinstance(v, dict):
                        v = {**v, "stale": True, "staleAsOf": snap["t"]}
                    return v
                except (OSError, ValueError, KeyError):
                    pass
            raise
        with self.lock:
            self.mem[key] = (time.time(), val)
        if p:
            try:
                tmp = p.with_suffix(".tmp")
                tmp.write_text(json.dumps({"t": time.time(), "v": val}, separators=(",", ":")))
                tmp.replace(p)
            except OSError:
                pass
        return val


CACHE = Cache(HOME)


# --------------------------------------------------------------------------- http
_SEC_LOCK = threading.Lock()
_SEC_LAST = [0.0]


def http_get(url, headers=None, timeout=20, tries=3):
    h = {"User-Agent": UA, "Accept": "*/*", "Accept-Encoding": "gzip"}
    if headers:
        h.update(headers)
    host, last = urllib.parse.urlsplit(url).netloc, None
    if host.endswith("sec.gov"):  # SEC fair-access limit is 10 requests/second
        with _SEC_LOCK:
            wait = 0.12 - (time.time() - _SEC_LAST[0])
            if wait > 0:
                time.sleep(wait)
            _SEC_LAST[0] = time.time()
    for attempt in range(tries):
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
            if e.code == 403 and host.endswith("sec.gov"):
                raise Upstream("SEC EDGAR refused the request (HTTP 403). It needs your name and email: "
                               f"restart the server and enter them, or set SEC_USER_AGENT. Current: {sec_headers()['User-Agent']}")
            if e.code in (429, 500, 502, 503, 504):
                time.sleep(1.5 * (attempt + 1))
                continue
            raise Upstream(last)
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last = f"{host}: {getattr(e, 'reason', e)}"
            time.sleep(0.7 * (attempt + 1))
    raise Upstream(last or f"{host}: request failed")


def get_json(url, headers=None, timeout=20):
    try:
        return json.loads(http_get(url, headers, timeout).decode("utf-8"))
    except ValueError as e:
        raise Upstream(f"bad JSON from {urllib.parse.urlsplit(url).netloc}: {e}")


def clean(o):
    if isinstance(o, float):
        return o if math.isfinite(o) else None
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    return o


def _num(v):
    try:
        if v is None:
            return None
        s = str(v).strip().replace(",", "")
        return float(s) if s not in ("", ".", "-", "N/A", "NaN") else None
    except ValueError:
        return None


def _d(s):
    return dt.date.fromisoformat(s[:10])


def _iso(epoch):
    """Epoch seconds -> YYYY-MM-DD (UTC), or None."""
    try:
        return dt.datetime.fromtimestamp(int(epoch), dt.timezone.utc).strftime("%Y-%m-%d") if epoch is not None else None
    except (TypeError, ValueError, OverflowError, OSError):
        return None


# --------------------------------------------------------------------------- Yahoo
YSEM = threading.Semaphore(4)


def yahoo_chart(sym, rng, interval):
    q, err = urllib.parse.quote(sym, safe=""), None
    # range=max silently downgrades daily/weekly bars to monthly, so full history is requested by date
    span = f"period1=0&period2={int(time.time()) + 86400}" if rng == "max" else f"range={rng}"
    for host in ("query1", "query2"):
        url = (f"https://{host}.finance.yahoo.com/v8/finance/chart/{q}?{span}&interval={interval}"
               "&includePrePost=false&includeAdjustedClose=true&events=div%2Csplit")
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
    """Yahoo chart result -> list of bars. Null closes are skipped; duplicate dates keep the last."""
    meta = res.get("meta") or {}
    off = meta.get("gmtoffset") or 0
    ts = res.get("timestamp") or []
    ind = res.get("indicators") or {}
    q = (ind.get("quote") or [{}])[0]
    adj = ((ind.get("adjclose") or [{}])[0] or {}).get("adjclose") or []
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
        when = dt.datetime.fromtimestamp(t + off, dt.timezone.utc)
        key = when.strftime("%Y-%m-%d %H:%M" if intraday else "%Y-%m-%d")
        bar = {"t": key, "o": _r(o), "h": _r(max(hi, o, c)), "l": _r(min(lo, o, c)), "c": _r(c), "v": int(at(V, i) or 0)}
        if intraday:
            bar["lbl"] = when.strftime("%H:%M")
        elif at(adj, i) is not None:
            bar["ac"] = _r(at(adj, i))
        if key in seen:
            out[seen[key]] = bar
        else:
            seen[key] = len(out)
            out.append(bar)
    return out


def to_events(res):
    ev = res.get("events") or {}
    off = (res.get("meta") or {}).get("gmtoffset") or 0
    day = lambda t: dt.datetime.fromtimestamp(t + off, dt.timezone.utc).strftime("%Y-%m-%d")
    div = sorted(({"t": day(v["date"]), "amt": v.get("amount")} for v in (ev.get("dividends") or {}).values()
                  if v.get("date") and v.get("amount") is not None), key=lambda x: x["t"])
    spl = sorted(({"t": day(v["date"]), "num": v.get("numerator"), "den": v.get("denominator")}
                  for v in (ev.get("splits") or {}).values() if v.get("date")), key=lambda x: x["t"])
    return {"div": div, "split": spl}


def meta_out(m):
    t, off = m.get("regularMarketTime"), m.get("gmtoffset") or 0
    date = dt.datetime.fromtimestamp(t + off, dt.timezone.utc).strftime("%Y-%m-%d") if t else None
    return {"name": m.get("longName") or m.get("shortName") or m.get("symbol"),
            "exch": m.get("fullExchangeName") or m.get("exchangeName"), "ccy": m.get("currency"),
            "type": m.get("instrumentType"), "price": m.get("regularMarketPrice"), "time": t, "date": date,
            "high": m.get("regularMarketDayHigh"), "low": m.get("regularMarketDayLow"),
            "volume": m.get("regularMarketVolume"), "tz": m.get("exchangeTimezoneName")}


INCOMPLETE = {}  # symbol -> until when Yahoo's broken history for it isn't asked for again


def history(sym, rng="10y"):
    if INCOMPLETE.get(sym, 0) > time.time():
        raise Upstream(f"Yahoo's history for {sym} is incomplete right now; retrying after " + time.strftime("%H:%M", time.localtime(INCOMPLETE[sym])))

    def load():
        res = yahoo_chart(sym, rng, "1d")
        bars, mo = to_bars(res), meta_out(res.get("meta") or {})
        if not bars:
            raise NotFound(f"No price history for {sym}")
        first_trade = (res.get("meta") or {}).get("firstTradeDate")
        broken = lambda b: len(b) < 5 and isinstance(first_trade, (int, float)) and time.time() - first_trade > 30 * 86400
        if rng == "10y" and broken(bars):
            # e.g. a futures contract that has traded for decades coming back with one bar (often around a
            # contract roll): Yahoo's full history is sometimes intact, so try that and keep the last 10 years
            try:
                res2 = yahoo_chart(sym, "max", "1d")
                bars2 = to_bars(res2)
                if not broken(bars2):
                    cut = (dt.date.today() - dt.timedelta(days=3653)).isoformat()
                    res, bars, mo = res2, [b for b in bars2 if b["t"] >= cut], meta_out(res2.get("meta") or {})
            except (Upstream, NotFound):
                pass
        if rng in ("10y", "max") and broken(bars):
            # still incomplete: don't cache it, and don't ask Yahoo again for 15 minutes
            INCOMPLETE[sym] = time.time() + 900
            raise Upstream(f"Yahoo returned an incomplete history for {sym} ({len(bars)} bars); retrying in 15 minutes")
        p = mo["price"]
        if p and mo["date"]:
            last = bars[-1]
            if last["t"] == mo["date"]:
                last["c"] = p
                last["h"], last["l"] = max(last["h"], p), min(last["l"], p)
            elif mo["date"] > last["t"]:
                bars.append({"t": mo["date"], "o": p, "h": mo["high"] or p, "l": mo["low"] or p, "c": p, "v": mo["volume"] or 0})
        log(f"history {sym} {rng}: {len(bars)} bars {bars[0]['t']} -> {bars[-1]['t']}")
        mo["first"] = _iso((res.get("meta") or {}).get("firstTradeDate"))
        return {"sym": sym, "bars": bars, "meta": mo, "events": to_events(res)}
    if rng == "10y" and not getattr(_REFRESH, "on", False):
        HIST_SEEN[sym] = time.time()
    # 3 hours: earlier days' bars don't change during the day, and the page keeps the latest bar
    # current from live quotes, so a few hours' old history is as good as a fresh one
    return CACHE.get(("hist", sym) if rng == "10y" else ("hist-full", sym, rng), HIST_TTL if rng == "10y" else 6 * 3600, load)


HIST_TTL = 3 * 3600
HIST_SEEN = {}  # symbol -> when a page last asked for its 10-year history (the refresher keeps these warm)


def one_quote(sym):
    def load():
        res = yahoo_chart(sym, "5d", "1d")
        mo, bars = meta_out(res.get("meta") or {}), to_bars(res)
        i = next((k for k in range(len(bars) - 1, -1, -1) if bars[k]["t"] == mo["date"]), None)
        today = bars[i] if i is not None else None
        prev = bars[i - 1]["c"] if i else (bars[-1]["c"] if bars and bars[-1]["t"] < (mo["date"] or "") else None)
        return {"price": mo["price"], "date": mo["date"], "time": mo["time"], "high": mo["high"],
                "low": mo["low"], "volume": mo["volume"], "open": today["o"] if today else None, "prev": prev}
    return CACHE.get(("q", sym), QUOTE_TTL, load, disk=False)


# Quotes are kept only a few seconds: the page polls every 5 s (10 s on the hosted version), and on a
# shared server a quote fetched for one visitor serves everyone else polling in the same window.
QUOTE_TTL = 4


def _batch_quote(q):
    """One row of Yahoo's batch quote -> the same shape one_quote() returns."""
    t, off = q.get("regularMarketTime"), (q.get("gmtOffSetMilliseconds") or 0) / 1000
    date = dt.datetime.fromtimestamp(t + off, dt.timezone.utc).strftime("%Y-%m-%d") if isinstance(t, (int, float)) else None
    return {"price": _f(q.get("regularMarketPrice")), "date": date, "time": t, "high": _f(q.get("regularMarketDayHigh")),
            "low": _f(q.get("regularMarketDayLow")), "volume": _f(q.get("regularMarketVolume")), "open": _f(q.get("regularMarketOpen")),
            "prev": _f(q.get("regularMarketPreviousClose"))}


def quotes(syms):
    """Latest quotes. Fresh ones come from the cache; the rest are fetched 50 to a request with
    Yahoo's batch quote, and anything it doesn't return falls back to the per-symbol chart call."""
    out, errors, need = {}, {}, []
    for s in syms:
        v, age = CACHE.peek(("q", s), QUOTE_TTL)
        if v is not None and age is not None and age < QUOTE_TTL:
            out[s] = v
        else:
            need.append(s)
    for i in range(0, len(need), 50):
        chunk = need[i:i + 50]
        try:
            url = "https://query2.finance.yahoo.com/v7/finance/quote?symbols=" + urllib.parse.quote(",".join(chunk), safe=",")
            for q in (yahoo_auth_json(url).get("quoteResponse") or {}).get("result") or []:
                s = q.get("symbol")
                if s in chunk:
                    row = _batch_quote(q)
                    if row["price"] is not None and row["date"]:
                        out[s] = CACHE.put(("q", s), row)
        except (Upstream, NotFound) as e:
            log(f"batch quote {chunk[0]}..: {e}; falling back to one request per symbol")
    left = [s for s in need if s not in out]
    futs = {s: POOL.submit(one_quote, s) for s in left}
    for s, f in futs.items():
        try:
            out[s] = f.result()
        except Exception as e:
            errors[s] = str(e)
    return {"quotes": out, "errors": errors}


INTRA_DAYS = 60  # Yahoo keeps 5- and 30-minute bars for about the last 60 days


def intraday(sym, tf):
    """Intraday bars for the last ~60 sessions (5-minute for 1D, 30-minute for 5D), so the chart can
    scroll back session by session. The long history is cached for 15 minutes and topped up with a
    fresh fetch of the latest session every minute."""
    iv = "30m" if tf == "5D" else "5m"

    def hist():
        return to_bars(yahoo_chart(sym, f"{INTRA_DAYS}d", iv), True)

    def load():
        old = CACHE.get(("intrahist", sym, iv), 900, hist, disk=False)
        try:
            new = to_bars(yahoo_chart(sym, "1d", iv), True)
        except (NotFound, Upstream):
            new = []
        if new:
            day = new[0]["t"][:10]
            bars = [b for b in old if b["t"][:10] < day] + new
        else:
            bars = list(old)
        # before the open the newest "session" can be a lone placeholder bar: drop it
        if len(bars) > 1 and sum(1 for b in bars if b["t"][:10] == bars[-1]["t"][:10]) < 2:
            day = bars[-1]["t"][:10]
            bars = [b for b in bars if b["t"][:10] != day]
        if len(bars) < 2:
            raise NotFound(f"No intraday data for {sym}")
        return {"sym": sym, "tf": tf, "interval": iv, "bars": bars}
    return CACHE.get(("intra", sym, tf), 60, load, disk=False)


def search(q):
    def load():
        url = "https://query2.finance.yahoo.com/v1/finance/search?" + urllib.parse.urlencode(
            {"q": q, "quotesCount": 8, "newsCount": 0, "listsCount": 0, "enableFuzzyQuery": "false"})
        j = get_json(url)
        out = []
        for x in j.get("quotes") or []:
            if x.get("symbol"):
                out.append({"sym": x["symbol"], "name": x.get("longname") or x.get("shortname") or "",
                            "type": x.get("quoteType") or "", "exch": x.get("exchDisp") or x.get("exchange") or ""})
        return {"q": q, "results": out}
    return CACHE.get(("search", q), 3600, load, disk=False)


def news(s):
    def load():
        url = "https://feeds.finance.yahoo.com/rss/2.0/headline?" + urllib.parse.urlencode({"s": s, "region": "US", "lang": "en-US"})
        try:
            root = ET.fromstring(http_get(url))
        except ET.ParseError as e:
            raise Upstream(f"news feed unreadable: {e}")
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
            except (TypeError, ValueError):
                ts = time.time() * 1000
            src = (it.findtext("source") or "").strip()
            if not src and link:
                src = urllib.parse.urlsplit(link).netloc.replace("www.", "").split(".")[0]
            items.append({"id": f"{s}-{k}-{int(ts)}", "ts": ts, "src": (src or "Yahoo")[:14].upper(),
                          "head": title, "body": [desc] if desc else [], "link": link})
            if link.startswith(("https://", "http://")):
                NEWS_LINKS.add(link)
        items.sort(key=lambda x: -x["ts"])
        return {"s": s, "items": items[:40]}
    return CACHE.get(("news", s), 300, load, disk=False)


# --------------------------------------------------------------------------- market hours
# Today's actual U.S. regular session from Yahoo (SPY's current trading period), so holidays, early
# closes and unscheduled closures are right without a hand-kept holiday list.
def market_hours():
    def load():
        res = yahoo_chart("SPY", "1d", "5m")
        reg = (((res.get("meta") or {}).get("currentTradingPeriod") or {}).get("regular")) or {}
        start, end = reg.get("start"), reg.get("end")
        if not (isinstance(start, (int, float)) and isinstance(end, (int, float)) and end > start):
            raise Upstream("Yahoo gave no trading period")
        return {"start": int(start), "end": int(end), "tz": reg.get("timezone"), "source": "Yahoo Finance (SPY's current trading period)"}
    return CACHE.get(("market",), 600, load, disk=False)


# --------------------------------------------------------------------------- economic release calendar
# Read live from the agencies' own schedule pages, so the dates never need updating by hand:
# the Fed's FOMC calendar, BLS's schedules for CPI and the jobs report, and BEA's for GDP and PCE. If a page can't
# be read, its events are simply left out (and the calendar hides when there are none).
FOMC_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"
BLS_SCHEDULES = {"CPI": ("https://www.bls.gov/schedule/news_release/cpi.htm", "CPI inflation"),
                 "JOBS": ("https://www.bls.gov/schedule/news_release/empsit.htm", "Jobs report (payrolls, unemployment)")}
_MONTHS = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}
# BEA's schedule: this year's page and next year's (GDP and Personal Income and Outlays, which has PCE inflation)
BEA_SCHEDULES = ["https://www.bea.gov/news/schedule", "https://www.bea.gov/news/schedule/next-year"]
_MONTH_RE = r"(January|February|March|April|May|June|July|August|September|October|November|December)"


def _page_text(raw):
    """HTML -> one line of plain text with tags replaced by spaces (enough for these schedule pages)."""
    t = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", raw)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", t))).strip()


def parse_fomc(raw):
    """FOMC meetings from the Fed's calendar page: each year's section ("2027 FOMC Meetings") lists
    months and day ranges ("January 26-27", "Apr/May 30-1", "* " marks projections). The rate decision
    is on the last day; a meeting described as a strategy meeting has no decision and is skipped."""
    text, out = _page_text(raw), []
    heads = list(re.finditer(r"\b(20\d\d) FOMC Meetings\b", text))
    for k, h in enumerate(heads):
        year, body = int(h.group(1)), text[h.end(): heads[k + 1].start() if k + 1 < len(heads) else len(text)]
        ms = list(re.finditer(r"\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
                              r"(?:/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*)? (\d{1,2})-(\d{1,2})(\*?)", body))
        for j, m in enumerate(ms):
            after = body[m.end(): ms[j + 1].start() if j + 1 < len(ms) else len(body)][:200]
            if re.search(r"strategy", after, re.I) or re.search(r"cancel", after, re.I):
                continue
            mon = _MONTHS[(m.group(2) or m.group(1))[:3].lower()]
            try:
                d = dt.date(year, mon, int(m.group(4)))
            except ValueError:
                continue
            out.append({"date": d.isoformat(), "time": "14:00", "kind": "FOMC", "name": "FOMC rate decision",
                        "ref": "with economic projections" if m.group(5) else ""})
    return out


def parse_bls_schedule(raw, kind, name):
    """A BLS 'Schedule of Releases' table: rows of reference month, release date and time, e.g.
    'December 2026  Jan. 13, 2027  08:30 AM'."""
    out = []
    for m in re.finditer(r"\b([A-Z][a-z]+) (20\d\d) ([A-Z][a-z]{2,8})\.? (\d{1,2}), (20\d\d) (\d{1,2}):(\d{2}) ([AP]M)", _page_text(raw)):
        ref, mon = m.group(1)[:3], _MONTHS.get(m.group(3)[:3].lower())
        if not mon or ref.lower() not in _MONTHS:
            continue
        h = int(m.group(6)) % 12 + (12 if m.group(8) == "PM" else 0)
        out.append({"date": dt.date(int(m.group(5)), mon, int(m.group(4))).isoformat(), "time": f"{h:02d}:{m.group(7)}",
                    "kind": kind, "name": name, "ref": ref})
    return out


def parse_bea(raw, default_year=None):
    """GDP and PCE (Personal Income and Outlays) dates from a BEA release-schedule page. BEA's markup
    varies between pages ('April 29 8:30 AM', 'April 29 08:30:am', a 'Year 2027' heading or none), so
    this reads the page as text: each date-and-time is a row, and the row's title is the text up to
    the next date. The year comes from a 'Year 20xx' heading when there is one, else default_year,
    and rolls over when the dates run from December into January."""
    text, out = _page_text(raw), []
    yh = re.search(r"(?<!and )\bYear (20\d\d)\b", text)  # a heading, not "4th Quarter and Year 2026" in a title
    year = int(yh.group(1)) if yh else default_year
    body = text[yh.end():] if yh else text
    mon_re = r"\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
    rows = list(re.finditer(mon_re + r"\.? (\d{1,2})(?:, (20\d\d))?[^0-9A-Za-z]{1,12}(\d{1,2}):(\d{2})\s*:?\s*([AaPp])\.?\s*[Mm]\.?", body))
    last_mon = 0
    for k, m in enumerate(rows):
        title = body[m.end(): rows[k + 1].start() if k + 1 < len(rows) else m.end() + 300]
        # the release type comes first; BEA styles its first letter separately ('<span>N</span><span>ews</span>'),
        # so as text it can read "N ews"
        title = re.sub(r"^[\s|]*(?:N\s*ews|D\s*ata|A\s*rticle|V\s*isual\s*D\s*ata)?[\s|]*(?:Release Title)?[\s|]*", "", title).strip(" |")
        mon = _MONTHS[m.group(1)[:3].lower()]
        if m.group(3):
            year = int(m.group(3))
        elif not year:
            continue  # no year anywhere for this row: don't guess
        elif mon < last_mon:  # the table runs past December into the next year
            year += 1
        last_mon = mon
        h = int(m.group(4)) % 12 + (12 if m.group(6).lower() == "p" else 0)
        try:
            when = {"date": dt.date(year, mon, int(m.group(2))).isoformat(), "time": f"{h:02d}:{m.group(5)}"}
        except ValueError:
            continue
        g = re.match(r"GDP \((Advance|Second|Third)[^)]*\)", title)
        q = re.search(r"(\d)(?:st|nd|rd|th) Quarter", title[:120])
        if g and q:
            out.append({**when, "kind": "GDP", "name": "GDP", "ref": f"Q{q.group(1)} {g.group(1).lower()}"})
        elif title.startswith("Personal Income and Outlays"):
            pm = re.search(_MONTH_RE, title[len("Personal Income and Outlays"):][:40])
            out.append({**when, "kind": "PCE", "name": "PCE inflation", "ref": pm.group(1)[:3] if pm else ""})
    return out


def _save_unreadable(name, raw):
    """Keep a copy of a schedule page that couldn't be read, so the parser can be fixed from it."""
    try:
        d = HOME / "debug"
        d.mkdir(parents=True, exist_ok=True)
        (d / name).write_text(raw, encoding="utf-8")
        return str(d / name)
    except OSError:
        return None


_PAGE_GZ = {}


def _gzip_page(data):
    """The page is the same bytes on every visit: compress it once (at the highest level)."""
    k = hashlib.sha1(data).hexdigest()
    if k not in _PAGE_GZ:
        _PAGE_GZ.clear()
        _PAGE_GZ[k] = gzip.compress(data, 9)
    return _PAGE_GZ[k]


def agency_page(url, looks_ok, keep_as=None):
    """A government schedule page. Some of these sites (like FRED) refuse Python's HTTP client or
    non-browser clients, so curl is tried next with a few connection types, including one that
    identifies us with the SEC contact string; a block page that isn't the schedule doesn't count."""
    errs, first = [], None
    try:
        raw = http_get(url, {"Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9"}, timeout=20, tries=1).decode("utf-8", "replace")
        if looks_ok(raw):
            return raw
        first = first or raw
        errs.append("python: not the schedule page")
    except (Upstream, NotFound) as e:
        errs.append(f"python: {e}")
    variants = [(n, h1, ua) for n, h1, ua in CURL_VARIANTS if ua] + [("HTTP/1.1, contact identity", True, sec_headers()["User-Agent"])] + [(n, h1, ua) for n, h1, ua in CURL_VARIANTS if not ua]
    for name, http1, ua in variants:
        try:
            raw = curl_get(url, {"Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9"}, timeout=20, http1=http1, ua=ua).decode("utf-8", "replace")
        except Upstream as e:
            errs.append(f"curl {name}: {e}")
            continue
        if looks_ok(raw):
            return raw
        first = first or raw
        errs.append(f"curl {name}: not the schedule page")
    saved = _save_unreadable(keep_as, first) if keep_as and first else None
    raise Upstream(("page saved to " + saved + " · " if saved else "") + "; ".join(errs[:3]))


def calendar():
    def load():
        events, errors = [], {}
        try:
            events += parse_fomc(agency_page(FOMC_URL, lambda r: bool(parse_fomc(r))))
        except (Upstream, NotFound) as e:
            errors["FOMC"] = str(e)
        for kind, (url, name) in BLS_SCHEDULES.items():
            try:
                events += parse_bls_schedule(agency_page(url, lambda r, k=kind, n=name: bool(parse_bls_schedule(r, k, n))), kind, name)
            except (Upstream, NotFound) as e:
                errors[kind] = str(e)
        for url in BEA_SCHEDULES:
            yr = dt.date.today().year + (1 if url.endswith("next-year") else 0)
            try:
                events += parse_bea(agency_page(url, lambda r, y=yr: bool(parse_bea(r, y)), keep_as="bea-" + url.rsplit("/", 1)[-1] + ".html"), yr)
            except (Upstream, NotFound) as e:
                errors["BEA " + url.rsplit("/", 1)[-1]] = str(e)
        for k, v in errors.items():
            log(f"release calendar: {k} schedule unavailable ({v[:260]})")
        # the Fed's page lists every meeting back to 2021; only the recent past and the future matter
        since = (dt.date.today() - dt.timedelta(days=7)).isoformat()
        events = [e for e in events if e["date"] >= since]
        if not events:
            raise Upstream("release schedules unavailable: " + "; ".join(f"{k}: {v}" for k, v in errors.items()))
        events = sorted({(e["date"], e["time"], e["kind"]): e for e in events}.values(), key=lambda e: (e["date"], e["time"]))
        return {"events": events, "errors": errors, "source": "Federal Reserve FOMC calendar, BLS and BEA release schedules"}
    return CACHE.get(("calendar4",), 12 * 3600, load)  # calendar4: BEA's split "N ews" label


# --------------------------------------------------------------------------- peers (Compare suggestions)
# S&P 500 members: the same GICS sub-industry (Wikipedia's S&P 500 table lists it), largest by index
# weight, widening to the sector when the sub-industry is small. Anything else (IPOs, mid and small
# caps, foreign listings): Yahoo's own list of similar stocks. Each answer says which basis it used.
SECTOR_SPDR = {"information technology": "XLK", "technology": "XLK", "financials": "XLF", "financial services": "XLF",
               "health care": "XLV", "healthcare": "XLV", "consumer discretionary": "XLY", "consumer cyclical": "XLY",
               "communication services": "XLC", "industrials": "XLI", "consumer staples": "XLP", "consumer defensive": "XLP",
               "energy": "XLE", "utilities": "XLU", "real estate": "XLRE", "materials": "XLB", "basic materials": "XLB"}


def sub_industries():
    """{ticker: GICS sub-industry} for the S&P 500, from Wikipedia (kept a day)."""
    def load():
        rows = parse_wiki_constituents(http_get(WIKI_URL, timeout=30).decode("utf-8", "replace"), with_sub=True)
        return {TICKER_FIX.get(t, t.replace(".", "-")): sub for t, _, _, sub in rows if sub}
    return CACHE.get(("subind",), 24 * 3600, load)


def yahoo_similar(sym, limit=4):
    """Yahoo's similar stocks for a ticker, companies only (no funds); [] if unavailable."""
    try:
        j = get_json(f"https://query2.finance.yahoo.com/v6/finance/recommendationsbysymbol/{urllib.parse.quote(sym)}")
    except (Upstream, NotFound):
        return []
    rec = [r.get("symbol") for r in ((j.get("finance") or {}).get("result") or [{}])[0].get("recommendedSymbols") or [] if r.get("symbol")]
    kinds = {}
    if rec:
        try:
            url = "https://query2.finance.yahoo.com/v7/finance/quote?symbols=" + urllib.parse.quote(",".join(rec[:10]), safe=",")
            kinds = {q.get("symbol"): q.get("quoteType") for q in (yahoo_auth_json(url).get("quoteResponse") or {}).get("result") or []}
        except (Upstream, NotFound):
            pass
    return [x for x in rec if kinds.get(x, "EQUITY") == "EQUITY" and x != sym][:limit]


def peers(sym):
    """Companies to compare a stock with. S&P 500 members: the same GICS sub-industry, closest in size
    first (index weight is proportional to market cap), widening to the sector if the sub-industry is
    small; then Yahoo's similar stocks, which also reach companies outside the index (TSM, ASML for
    a chipmaker). Anything else: Yahoo's similar stocks."""
    def load():
        hold = universe().get("holdings") or []
        me = next((h for h in hold if h["sym"] == sym), None)
        sim = yahoo_similar(sym)
        if me:
            try:
                subs = sub_industries()
            except (Upstream, NotFound):
                subs = {}
            mine, w0 = subs.get(sym), max(me.get("weight") or 0, 1e-6)
            near = lambda h: abs(math.log(max(h.get("weight") or 0, 1e-6) / w0))  # size distance
            same = sorted([h for h in hold if h["sym"] != sym and mine and subs.get(h["sym"]) == mine], key=near)
            out = [{"sym": h["sym"], "why": mine} for h in same[:3]]
            if len(out) < 2:  # a small sub-industry: widen to the sector, still closest in size
                for h in sorted([h for h in hold if h["sym"] != sym and h.get("sector") == me.get("sector")], key=near):
                    if len(out) >= 3:
                        break
                    if all(h["sym"] != o["sym"] for o in out):
                        out.append({"sym": h["sym"], "why": me.get("sector") or "sector"})
            # Yahoo's similar stocks ("viewers also looked at"), including ones outside the S&P 500. An S&P 500
            # name in another sector (TSLA for NVDA) is a popular pick rather than a peer, so it's left out;
            # names outside the index (TSM, ASML) are kept, since their sector isn't known here
            sector_of = {h["sym"]: h.get("sector") for h in hold}
            for x in sim:
                if len(out) >= 5:
                    break
                if x in sector_of and sector_of[x] != me.get("sector"):
                    continue
                if all(x != o["sym"] for o in out):
                    out.append({"sym": x, "why": "similar"})
            return {"sym": sym, "peers": out, "basis": "same sub-industry, closest in size; Yahoo similar stocks",
                    "sectorEtf": SECTOR_SPDR.get((me.get("sector") or "").lower()), "sector": me.get("sector")}
        out = [{"sym": x, "why": "similar"} for x in sim[:4]]
        sector = None
        try:
            sector = ((profile(sym, "EQUITY") or {}).get("about") or {}).get("sector")
        except (Upstream, NotFound, ValueError):
            pass
        return {"sym": sym, "peers": out, "basis": "Yahoo similar stocks", "sectorEtf": SECTOR_SPDR.get((sector or "").lower()), "sector": sector}
    return CACHE.get(("peers3", sym), 24 * 3600, load)  # peers3: Yahoo similar kept to the same sector


# --------------------------------------------------------------------------- article excerpts
# The news pop-up shows the opening paragraphs of a story under its headline. Only links that came
# from the news feed above can be fetched (so the server can't be used to fetch arbitrary pages),
# and only a short preview is kept: about EXCERPT_WORDS words, with the full story a click away.
NEWS_LINKS = set()
EXCERPT_WORDS, EXCERPT_PARAS = 120, 3
_SKIP_TAGS = {"script", "style", "noscript", "nav", "header", "footer", "aside", "figure", "figcaption", "form", "button", "svg", "template"}
_BOILER = re.compile(r"cookie|subscribe|sign (in|up)|newsletter|all rights reserved|advertis|click here|read more|"
                     r"download the app|follow us|getty images|reporting by|editing by|^\(?(reuters|bloomberg|ap)\)?$", re.I)


class _Paras(html.parser.HTMLParser):
    """Collects the text of <p> elements, noting which sit inside an <article> and skipping page chrome."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = self.article = 0
        self.cur = None
        self.out = []  # (text, inside_article)

    def handle_starttag(self, tag, attrs):
        if tag in _SKIP_TAGS:
            self.skip += 1
        elif tag == "article":
            self.article += 1
        elif tag == "p" and not self.skip:
            self.cur = []
        elif tag == "br" and self.cur is not None:
            self.cur.append(" ")

    def handle_endtag(self, tag):
        if tag in _SKIP_TAGS:
            self.skip = max(0, self.skip - 1)
        elif tag == "article":
            self.article = max(0, self.article - 1)
        elif tag == "p" and self.cur is not None:
            self.out.append((re.sub(r"\s+", " ", "".join(self.cur)).strip(), self.article > 0))
            self.cur = None

    def handle_data(self, data):
        if self.cur is not None and not self.skip:
            self.cur.append(data)


def article_excerpt(page):
    """The opening paragraphs of a story page: prose paragraphs (inside <article> when the page has
    one), boilerplate dropped, cut at about EXCERPT_WORDS words."""
    p = _Paras()
    try:
        p.feed(page)
    except Exception:  # a malformed page still gives whatever was read before the error
        pass
    paras = [(t, a) for t, a in p.out if len(t) >= 60 and t.count(" ") >= 8 and not _BOILER.search(t)]
    if any(a for _, a in paras):
        paras = [(t, a) for t, a in paras if a]
    out, words = [], 0
    for t, _ in paras:
        if len(out) >= EXCERPT_PARAS or words >= EXCERPT_WORDS:
            break
        w = t.split()
        if words + len(w) > EXCERPT_WORDS * 1.4:
            t = " ".join(w[:max(20, EXCERPT_WORDS - words)]).rstrip(",;:") + " …"
        out.append(t)
        words += len(t.split())
    return out


BLOCKED_SITES = {}  # publisher -> until when it's left alone (it refused automated reading)


def article(url):
    """The opening paragraphs of a news story. Publishers that refuse automated reading (401/403,
    or a page with no readable text) are remembered for a day, the story and the whole site, so
    the preview falls straight back to the feed's summary without asking again."""
    if url not in NEWS_LINKS:
        raise ValueError("only links from the news feed can be previewed")
    site = urllib.parse.urlsplit(url).netloc.replace("www.", "")
    if BLOCKED_SITES.get(site, 0) > time.time():
        return {"url": url, "paras": [], "site": site, "blocked": True}

    def load():
        try:
            page = http_get(url, {"Accept": "text/html,application/xhtml+xml"}, timeout=15, tries=1).decode("utf-8", "replace")
        except (Upstream, NotFound) as e:
            if re.search(r"HTTP (401|403)\b", str(e)):
                BLOCKED_SITES[site] = time.time() + 86400
                log(f"news previews: {site} refuses automated reading; using feed summaries for its stories today")
                return {"url": url, "paras": [], "site": site, "blocked": True}
            raise
        paras = article_excerpt(page)
        # no readable text (a subscription page or a script-built page): remembered too, as an empty preview
        return {"url": url, "paras": paras, "site": site, "blocked": not paras}
    return CACHE.get(("article", url), 86400, load, disk=False)


# --------------------------------------------------------------------------- S&P 500 universe
IVV_URL = ("https://www.ishares.com/us/products/239726/ishares-core-sp-500-etf/1467271812596.ajax"
           "?fileType=csv&fileName=IVV_holdings&dataType=fund")
TICKER_FIX = {"BRKB": "BRK-B", "BFB": "BF-B", "BRK.B": "BRK-B", "BF.B": "BF-B"}


def parse_ivv(text):
    """iShares holdings CSV -> (as_of, [{sym, name, sector, weight}]) sorted by weight.

    Share classes of one company (e.g. Alphabet A and C) are merged under the larger
    class's ticker, so "top 10" means ten companies.
    """
    text = text.lstrip("\ufeff")
    if text.lstrip()[:1] == "<":
        raise Upstream("iShares returned a web page instead of the holdings file")
    lines = text.splitlines()
    as_of = None
    for ln in lines[:15]:
        if "holdings as of" in ln.lower():
            m = re.search(r'([A-Za-z]{3})[a-z]* (\d{1,2}), (\d{4})', ln)
            if m:
                try:
                    as_of = dt.datetime.strptime(f"{m.group(1)} {m.group(2)}, {m.group(3)}", "%b %d, %Y").date().isoformat()
                except ValueError:
                    pass
    norm = lambda ln: ln.replace('"', "").replace("\ufeff", "").strip().lower()
    start = next((i for i, ln in enumerate(lines) if norm(ln).startswith("ticker,") and "weight" in norm(ln)), None)
    if start is None:
        raise Upstream("IVV holdings file has an unexpected format (no Ticker/Weight header)")
    reader = csv.DictReader(io.StringIO("\n".join(lines[start:])))
    cols = {(c or "").strip().lower(): c for c in reader.fieldnames or []}
    pick = lambda *names: next((cols[n] for n in cols if any(n.startswith(x) for x in names)), None)
    c_t, c_n, c_s, c_a, c_w = pick("ticker"), pick("name"), pick("sector"), pick("asset class"), pick("weight")
    recs = []
    for row in reader:
        if c_a and (row.get(c_a) or "").strip().lower() not in ("equity", ""):
            continue
        recs.append((row.get(c_t), row.get(c_n), row.get(c_s) if c_s else "", _num(row.get(c_w))))
    return as_of, merge_holdings(recs, "IVV holdings file")


SECTOR_FIX = {"communication": "Communication Services", "telecommunication services": "Communication Services",
              "information technology": "Information Technology", "health care": "Health Care", "healthcare": "Health Care",
              "consumer discretionary": "Consumer Discretionary", "consumer staples": "Consumer Staples",
              "financials": "Financials", "industrials": "Industrials", "energy": "Energy", "utilities": "Utilities",
              "real estate": "Real Estate", "materials": "Materials", "communication services": "Communication Services"}


def merge_holdings(recs, what):
    """(ticker, name, sector, weight%) rows -> companies sorted by weight. Share classes of one
    company (Alphabet A and C) are merged under the larger class, so "top 10" means ten companies."""
    groups = {}
    for t, name, sector, w in recs:
        t = (t or "").strip().upper()
        if not t or w is None or not re.match(r"^[A-Z][A-Z0-9.\- /]{0,8}$", t) or t in ("-", "CASH", "USD"):
            continue
        name = (name or "").strip()
        issuer = re.sub(r"[\s.,]+(CLASS|CL)\s+[A-Z]\b.*$", "", name.upper()).strip(" .,")
        sec = (sector or "").strip()
        g = groups.setdefault(issuer, {"sym": None, "name": name, "sector": SECTOR_FIX.get(sec.lower(), sec), "weight": 0.0, "_best": -1})
        g["weight"] += w
        if w > g["_best"]:
            g["_best"], g["sym"] = w, TICKER_FIX.get(t, t.replace(".", "-").replace(" ", "-").replace("/", "-"))
    out = sorted(({k: v for k, v in g.items() if k != "_best"} for g in groups.values()), key=lambda x: -x["weight"])
    for g in out:
        g["name"] = re.sub(r"[\s.,]+(Class|Cl|CLASS|CL)\s+[A-Z]\b.*$", "", g["name"]).strip()
        if g["name"].isupper():
            g["name"] = g["name"].title()
        g["weight"] = round(g["weight"], 4)
    if len(out) < 100:
        raise Upstream(f"{what} looks incomplete ({len(out)} rows)")
    return out


# State Street's SPY holdings (same index), published daily as an Excel file.
SPY_URL = "https://www.ssga.com/us/en/intermediary/library-content/products/fund-data/etfs/us/holdings-daily-us-en-spy.xlsx"


def xlsx_rows(data):
    """First worksheet of an .xlsx file as lists of cell strings (standard library only)."""
    import zipfile
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise Upstream("expected an Excel file but got something else")
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).iter(ns + "si"):
            shared.append("".join(t.text or "" for t in si.iter(ns + "t")))
    sheet = next((n for n in sorted(z.namelist()) if re.match(r"xl/worksheets/sheet\d+\.xml$", n)), None)
    if not sheet:
        raise Upstream("Excel file has no worksheet")
    col = lambda ref: sum((ord(ch) - 64) * 26 ** i for i, ch in enumerate(reversed(re.match(r"[A-Z]+", ref).group())))
    rows = []
    for r in ET.fromstring(z.read(sheet)).iter(ns + "row"):
        cells = {}
        for c in r.iter(ns + "c"):
            t, v = c.get("t"), c.find(ns + "v")
            if t == "s" and v is not None:
                val = shared[int(v.text)]
            elif t == "inlineStr":
                val = "".join(x.text or "" for x in c.iter(ns + "t"))
            else:
                val = v.text if v is not None else ""
            cells[col(c.get("r", "A1"))] = val
        if cells:
            rows.append([cells.get(i, "") for i in range(1, max(cells) + 1)])
    return rows


def parse_spy_xlsx(data):
    rows = xlsx_rows(data)
    as_of = None
    for r in rows[:8]:
        line = " ".join(r)
        m = re.search(r"(\d{1,2})-([A-Za-z]{3})-(\d{4})", line)
        if "as of" in line.lower() and m:
            try:
                as_of = dt.datetime.strptime(m.group(0), "%d-%b-%Y").date().isoformat()
            except ValueError:
                pass
    hi = next((i for i, r in enumerate(rows) if [x.strip().lower() for x in r[:2]] == ["name", "ticker"]), None)
    if hi is None:
        raise Upstream("SPY holdings file has an unexpected format")
    hdr = [x.strip().lower() for x in rows[hi]]
    ix = lambda k: next((i for i, h in enumerate(hdr) if h.startswith(k)), None)
    i_n, i_t, i_w, i_s = ix("name"), ix("ticker"), ix("weight"), ix("sector")
    get = lambda r, i: r[i] if i is not None and i < len(r) else ""
    recs = [(get(r, i_t), get(r, i_n), get(r, i_s), _num(get(r, i_w))) for r in rows[hi + 1:]]
    return as_of, merge_holdings(recs, "SPY holdings file")


# Last resort: the constituent list on Wikipedia, weighted by Yahoo market caps.
WIKI_URL = "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies"


def parse_wiki_constituents(text, with_sub=False):
    m = re.search(r'<table[^>]*id="constituents".*?</table>', text, re.S)
    if not m:
        raise Upstream("Wikipedia S&P 500 table not found")
    out = []
    for tr in re.findall(r"<tr.*?</tr>", m.group(0), re.S)[1:]:
        cells = [html.unescape(re.sub(r"<[^>]+>", "", c)).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        if len(cells) >= 3 and cells[0]:
            out.append((cells[0].upper(), cells[1], cells[2]) + ((cells[3] if len(cells) > 3 else "",) if with_sub else ()))
    if len(out) < 400:
        raise Upstream(f"Wikipedia S&P 500 table looks incomplete ({len(out)} rows)")
    return out


def universe_ivv():
    if True:
        raw = http_get(IVV_URL, {"Referer": "https://www.ishares.com/us/products/239726/ishares-core-sp-500-etf",
                                 "Accept": "text/csv,application/octet-stream,*/*"}).decode("utf-8-sig", "replace")
        try:
            as_of, rows = parse_ivv(raw)
        except Upstream:
            try:  # keep the file so the format change can be diagnosed
                (HOME / "ivv_last_response.txt").write_text(raw[:200000])
                log(f"saved the unparsed IVV file to {HOME / 'ivv_last_response.txt'} (first line: {raw.strip().splitlines()[0][:80] if raw.strip() else 'empty'})")
            except OSError:
                pass
            raise
        return {"asOf": as_of, "source": "iShares Core S&P 500 ETF (IVV) holdings", "holdings": rows}


def universe_spy():
    as_of, rows = parse_spy_xlsx(http_get(SPY_URL, {"Referer": "https://www.ssga.com/", "Accept": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*"}, 30))
    return {"asOf": as_of, "source": "SPDR S&P 500 ETF (SPY) holdings, State Street", "holdings": rows}


def universe_wiki():
    cons = parse_wiki_constituents(http_get(WIKI_URL, timeout=30).decode("utf-8", "replace"))
    syms = [TICKER_FIX.get(t, t.replace(".", "-")) for t, _, _ in cons]
    caps = qx(syms)["quotes"]
    recs = [(sym, name, sector, (caps.get(sym) or {}).get("marketCap")) for sym, (_, name, sector) in zip(syms, cons)]
    total = sum(r[3] for r in recs if r[3])
    if not total:
        raise Upstream("no market caps from Yahoo")
    rows = merge_holdings([(t, n, sec, c / total * 100 if c else None) for t, n, sec, c in recs], "Wikipedia + Yahoo list")
    return {"asOf": dt.date.today().isoformat(), "source": "S&P 500 members (Wikipedia) weighted by Yahoo market cap (approximate)", "holdings": rows}


def _has_sector(h):
    return bool((h.get("sector") or "").strip(" -"))


def sector_maps():
    """Yield {symbol: GICS sector} maps from sources that publish sectors (State Street's SPY file
    sometimes leaves the column blank or "-")."""
    def ivv():
        _, rows = parse_ivv(http_get(IVV_URL, {"Referer": "https://www.ishares.com/us/products/239726/ishares-core-sp-500-etf",
                                              "Accept": "text/csv,application/octet-stream,*/*"}).decode("utf-8-sig", "replace"))
        return "iShares IVV", {h["sym"]: h["sector"] for h in rows if _has_sector(h)}

    def wiki():
        cons = parse_wiki_constituents(http_get(WIKI_URL, timeout=30).decode("utf-8", "replace"))
        return "Wikipedia", {TICKER_FIX.get(t, t.replace(".", "-")): SECTOR_FIX.get(sec.strip().lower(), sec.strip()) for t, _, sec in cons if sec.strip()}
    for fn in (ivv, wiki):
        try:
            yield fn()
        except (Upstream, NotFound) as e:
            log(f"sector source failed: {e}")


def fill_sectors(u):
    """Fill in missing sectors (matching by ticker) when most holdings have none."""
    hold = u.get("holdings") or []
    if not hold or sum(map(_has_sector, hold)) >= 0.8 * len(hold):
        return u
    for name, m in sector_maps():
        n = 0
        for h in hold:
            if not _has_sector(h):
                sec = m.get(h["sym"]) or m.get(h["sym"].replace("-", "."))
                if sec:
                    h["sector"], n = sec, n + 1
        log(f"universe: sectors for {n} companies from {name}")
        if sum(map(_has_sector, hold)) >= 0.95 * len(hold):
            break
    for h in hold:
        if not _has_sector(h):
            h["sector"] = ""
    return u


def universe():
    """S&P 500 companies with index weights and GICS sectors, from the first source that works."""
    def load():
        errs = []
        for name, fn in (("State Street SPY", universe_spy), ("iShares IVV", universe_ivv), ("Wikipedia + Yahoo", universe_wiki)):
            try:
                u = fill_sectors(fn())
                log(f"universe: {len(u['holdings'])} S&P 500 companies from {name}" + (f" as of {u['asOf']}" if u.get("asOf") else ""))
                return u
            except (Upstream, NotFound) as e:
                errs.append(f"{name}: {e}")
                log(f"universe source {name} failed: {e}")
        raise Upstream("; ".join(errs))
    return CACHE.get(("universe", 2), 86400, load)


# --------------------------------------------------------------------------- Treasury
TEN_CSV = ["3 Mo", "6 Mo", "2 Yr", "5 Yr", "10 Yr", "30 Yr"]
TEN_XML = ["BC_3MONTH", "BC_6MONTH", "BC_2YEAR", "BC_5YEAR", "BC_10YEAR", "BC_30YEAR"]


def parse_treasury_csv(text):
    out = {}
    for r in csv.DictReader(io.StringIO(text)):
        d = (r.get("Date") or "").strip()
        if "/" in d:
            mm, dd, yy = d.split("/")
            d = f"{yy}-{mm.zfill(2)}-{dd.zfill(2)}"
        if re.match(r"^\d{4}-\d{2}-\d{2}$", d):
            out[d] = [_num(r.get(k)) for k in TEN_CSV]
    return out


def treasury_year(y):
    url = (f"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/{y}/all"
           f"?type=daily_treasury_yield_curve&field_tdr_date_value={y}&page&_format=csv")
    try:
        out = parse_treasury_csv(http_get(url).decode("utf-8-sig"))
        if out:
            return out
    except (Upstream, NotFound) as e:
        log(f"treasury csv {y}: {e}; trying XML feed")
    url = f"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value={y}"
    try:
        root = ET.fromstring(http_get(url))
    except ET.ParseError as e:
        raise Upstream(f"Treasury XML unreadable: {e}")
    out = {}
    for el in root.iter():
        if el.tag.endswith("}properties") or el.tag == "properties":
            rec = {c.tag.split("}")[-1]: (c.text or "") for c in el}
            d = rec.get("NEW_DATE", "")[:10]
            if d:
                out[d] = [_num(rec.get(k)) for k in TEN_XML]
    return out


def curve():
    def load():
        y = dt.date.today().year
        rows = {}
        for yr in (y - 1, y):
            try:
                rows.update(treasury_year(yr))
            except (Upstream, NotFound) as e:
                log(f"treasury {yr}: {e}")
        if len(rows) < 260:
            try:
                rows.update(treasury_year(y - 2))
            except (Upstream, NotFound):
                pass
        if not rows:
            raise Upstream("Treasury yield curve unavailable")
        dates, prev, R = sorted(rows), [None] * 6, []
        for d in dates:
            prev = [v if v is not None else prev[i] for i, v in enumerate(rows[d])]
            R.append(prev)
        keep = [i for i, r in enumerate(R) if all(v is not None for v in r)]
        return {"dates": [dates[i] for i in keep], "rows": [R[i] for i in keep], "source": "U.S. Treasury daily par yield curve"}
    return CACHE.get(("curve",), 3600, load)


# --------------------------------------------------------------------------- FRED
def _lines(text):
    """Normalize \\r\\n and bare \\r line endings (FRED's combined CSV uses them) and drop a BOM."""
    return text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")


def parse_fred_csv(text):
    rd = csv.reader(io.StringIO(_lines(text), newline=""))
    next(rd, None)  # header: observation_date (or DATE), SERIES_ID
    dates, vals = [], []
    for row in rd:
        if len(row) >= 2 and re.match(r"^\d{4}-\d{2}-\d{2}$", row[0]):
            v = _num(row[1])
            if v is not None:
                dates.append(row[0])
                vals.append(v)
    return dates, vals


def parse_fred_txt(text):
    """FRED's plain-text download: a header block, then 'YYYY-MM-DD  value' lines."""
    dates, vals = [], []
    for ln in _lines(text).split("\n"):
        m = re.match(r"^(\d{4}-\d{2}-\d{2})\s+(\S+)", ln.strip())
        if m:
            v = _num(m.group(2))
            if v is not None:
                dates.append(m.group(1))
                vals.append(v)
    return dates, vals


def parse_fred_multi(text):
    """fredgraph.csv with several ids: one date column, then one column per series (blank or '.' if missing)."""
    rd = csv.reader(io.StringIO(_lines(text), newline=""))
    hdr = next(rd, None) or []
    ids = [h.strip() for h in hdr[1:]]
    out = {i: ([], []) for i in ids}
    for row in rd:
        if not row or not re.match(r"^\d{4}-\d{2}-\d{2}$", row[0]):
            continue
        for k, sid in enumerate(ids, 1):
            v = _num(row[k].strip()) if k < len(row) and row[k].strip() not in ("", ".") else None
            if v is not None:
                out[sid][0].append(row[0])
                out[sid][1].append(v)
    return {k: v for k, v in out.items() if v[0]}


def curl_get(url, headers=None, timeout=25, http1=False, ua=UA):
    """Fetch with the system curl. Some sites (FRED) drop Python's own HTTPS client but accept curl.
    ua=None keeps curl's own User-Agent; http1 forces HTTP/1.1."""
    import shutil
    import subprocess
    exe = shutil.which("curl")
    if not exe:
        raise Upstream("curl not available")
    cmd = [exe, "-sS", "-L", "--compressed", "-m", str(timeout), "-w", "\n%{http_code}"]
    if ua:
        cmd += ["-A", ua]
    if http1:
        cmd.append("--http1.1")
    for k, v in (headers or {}).items():
        cmd += ["-H", f"{k}: {v}"]
    try:
        r = subprocess.run(cmd + [url], capture_output=True, timeout=timeout + 5)
    except subprocess.TimeoutExpired:
        raise Upstream("curl timed out")
    body, _, code = r.stdout.rpartition(b"\n")
    if r.returncode != 0 or not code.strip().isdigit():
        raise Upstream(f"curl failed: {r.stderr.decode('utf-8', 'replace').strip()[:120] or r.returncode}")
    if int(code) >= 400:
        raise Upstream(f"HTTP {int(code)} via curl")
    return body


# FRED: Python's HTTPS client is often dropped by FRED's front end, so after the first refusal
# every FRED request goes through curl. All series come in one request when possible.
_FRED = {"curl": False, "variant": None, "lock": threading.Lock()}


def _cfg_get(key):
    try:
        return json.loads(CONFIG_FILE.read_text() or "{}").get(key)
    except (OSError, ValueError):
        return None


def _cfg_set(key, val):
    try:
        HOME.mkdir(parents=True, exist_ok=True)
        cfg = json.loads(CONFIG_FILE.read_text() or "{}") if CONFIG_FILE.exists() else {}
        cfg[key] = val
        CONFIG_FILE.write_text(json.dumps(cfg, indent=2))
    except (OSError, ValueError):
        pass


# FRED often refuses Python's HTTP client but accepts curl (measured: Python times out, then curl
# works), so curl goes first whenever it's installed (macOS, Linux and Windows 10+ include it),
# with the connection type that worked last time; Python is the fallback without curl. Starting in
# curl mode also skips the one-group probe, so all the series requests go out at once.
import shutil as _shutil
_FRED["pause_until"] = float(_cfg_get("fred_pause_until") or 0)  # a pause from before a restart still holds
_saved = _cfg_get("fred_curl_variant")
if _saved or _shutil.which("curl"):
    _FRED.update(curl=True, variant=_saved or "HTTP/1.1, curl identity")
# Ways to call curl, most likely to be accepted first: a browser User-Agent on a non-browser
# connection is what bot filters flag, so curl's own identity over HTTP/1.1 goes first.
CURL_VARIANTS = (("HTTP/1.1, curl identity", True, None), ("HTTP/1.1, browser identity", True, UA),
                 ("HTTP/2, curl identity", False, None), ("HTTP/2, browser identity", False, UA))
FRED_REF = {"Referer": "https://fred.stlouisfed.org/", "Accept": "text/csv,text/plain,*/*"}


class FredRefused(Upstream):
    """FRED answered 403: it's refusing this address for now."""


FRED_PAUSE = 30 * 60  # after FRED refuses us, leave it alone this long (the last good copy is served)


def fred_get(url):
    if time.time() < _FRED.get("pause_until", 0):
        raise FredRefused("FRED refused recent requests; pausing until " + time.strftime("%H:%M", time.localtime(_FRED["pause_until"])))
    if not _FRED["curl"]:
        try:
            raw = http_get(url, FRED_REF, timeout=4, tries=1)  # FRED answers in about a second when it accepts Python
            if not raw.lstrip().startswith(b"<"):
                return raw.decode("utf-8-sig", "replace")
        except (Upstream, NotFound) as e:
            log(f"FRED refused Python's HTTP client ({e}); switching to curl")
        with _FRED["lock"]:
            _FRED["curl"] = True
    variants = [v for v in CURL_VARIANTS if v[0] == _FRED["variant"]] + [v for v in CURL_VARIANTS if v[0] != _FRED["variant"]]
    errs = []
    for name, http1, ua in variants:
        try:
            raw = curl_get(url, {"Accept": "text/csv,text/plain,*/*"}, timeout=20, http1=http1, ua=ua).decode("utf-8-sig", "replace")
        except Upstream as e:
            errs.append(f"{name}: {e}")
            if "HTTP 403" in str(e):  # refused outright: other connection types won't help, and retrying prolongs a block
                with _FRED["lock"]:
                    if time.time() >= _FRED.get("pause_until", 0):
                        _FRED["pause_until"] = time.time() + FRED_PAUSE
                        _cfg_set("fred_pause_until", _FRED["pause_until"])  # a restart keeps the pause
                        log(f"FRED refused a request (HTTP 403); leaving it alone for {FRED_PAUSE // 60} minutes and serving the last good copy")
                raise FredRefused("FRED refused the request (HTTP 403)")
            continue
        if raw.lstrip().startswith("<"):
            errs.append(f"{name}: got a web page")
            continue
        if _FRED["variant"] != name:
            log(f"FRED accepted curl with {name}")
            _FRED["variant"] = name
            _cfg_set("fred_curl_variant", name)
        return raw
    try:  # curl was refused every way: Python's own client is the last thing to try
        raw = http_get(url, FRED_REF, timeout=8, tries=1)
        if not raw.lstrip().startswith(b"<"):
            return raw.decode("utf-8-sig", "replace")
        errs.append("python: got a web page")
    except (Upstream, NotFound) as e:
        errs.append(f"python: {e}")
    raise Upstream("FRED refused every connection type (" + "; ".join(errs) + ")")


def fred_api_key():
    """A free FRED API key, from FRED_API_KEY or "fred_api_key" in config.json; None to use the
    download pages instead."""
    k = os.environ.get("FRED_API_KEY", "").strip() or (_cfg_get("fred_api_key") or "").strip()
    return k if re.fullmatch(r"[0-9a-fA-F]{32}", k) else None


def fred_api_one(sid, key):
    """One series from FRED's official API (made for programs: no bot protection, 120 requests a
    minute). Missing observations ('.') are skipped."""
    url = "https://api.stlouisfed.org/fred/series/observations?" + urllib.parse.urlencode(
        {"series_id": sid, "api_key": key, "file_type": "json", "observation_start": fred_start()})
    try:
        j = json.loads(http_get(url, {"Accept": "application/json"}, timeout=20, tries=2).decode("utf-8"))
    except (Upstream, NotFound) as e:
        raise Upstream(f"{sid}: FRED API: {str(e).replace(key, '…')}")  # never log the key
    dates, vals = [], []
    for o in j.get("observations") or []:
        v = o.get("value")
        if v not in (None, "", "."):
            try:
                vals.append(float(v)); dates.append(o["date"])
            except (TypeError, ValueError, KeyError):
                pass
    if not dates:
        raise NotFound(f"{sid}: FRED API returned no observations")
    return {"id": sid, "dates": dates, "values": vals}


def fred_start():
    return (dt.date.today() - dt.timedelta(days=11 * 366)).isoformat()


def fred_one(sid):
    """Single series, trying FRED's three download URLs."""
    start, errs = fred_start(), []
    for url, parse in (
        ("https://fred.stlouisfed.org/graph/fredgraph.csv?" + urllib.parse.urlencode({"id": sid, "cosd": start}), parse_fred_csv),
        (f"https://fred.stlouisfed.org/data/{sid}.txt", parse_fred_txt),
    ):
        try:
            try:
                dates, vals = parse(fred_get(url))
            except (csv.Error, ValueError, IndexError) as e:
                errs.append(f"unreadable file ({e})")
                continue
            if dates:
                keep = [k for k, d in enumerate(dates) if d >= start]
                return {"id": sid, "dates": [dates[k] for k in keep], "values": [vals[k] for k in keep]}
            errs.append("no rows")
        except FredRefused:
            raise
        except (Upstream, NotFound) as e:
            errs.append(str(e))
    raise Upstream(f"{sid}: " + " / ".join(errs))


# Native frequency of the series the Economy tab uses. Series are requested together only with
# others of the same frequency, so FRED never converts them (it aggregates mixed-frequency
# downloads to the lowest common frequency). Unknown ids are fetched one at a time.
FRED_FREQ = {"DFF": "d", "T10Y2Y": "d", "DFII10": "d", "T10YIE": "d", "ICSA": "w", "CPIAUCSL": "m", "CPILFESL": "m",
             "PCEPILFE": "m", "UNRATE": "m", "PAYEMS": "m", "INDPRO": "m", "RSAFS": "m", "UMCSENT": "m", "A191RL1Q225SBEA": "q"}


def fred(ids):
    """With a FRED API key: every series from the official API, four at a time. Without one: the
    public download pages (one fredgraph request per frequency group, or one per series via curl)."""
    def load():
        start, out, errors = fred_start(), {}, {}
        key = fred_api_key()
        if key:
            t1 = time.time()
            for sid, f in [(sid, FREDPOOL.submit(fred_api_one, sid, key)) for sid in ids]:
                try:
                    out[sid] = f.result()
                except (Upstream, NotFound) as e:
                    errors[sid] = str(e)
            log(f"FRED API: {len(out)}/{len(ids)} series in {time.time() - t1:.1f}s")
            if not out:
                raise Upstream("FRED API unavailable: " + "; ".join(f"{k}: {v}" for k, v in list(errors.items())[:3]))
            return {"series": out, "errors": errors, "source": "FRED API (St. Louis Fed)"}
        groups = {}
        for i in ids:
            groups.setdefault(FRED_FREQ.get(i, "?" + i), []).append(i)
        # FRED answers slowly (seconds per file), so the four frequency groups (daily, weekly, monthly,
        # quarterly) are requested at the same time rather than one after another
        def group(grp):
            url = "https://fred.stlouisfed.org/graph/fredgraph.csv?" + urllib.parse.urlencode(
                {"id": ",".join(grp), "cosd": ",".join([start] * len(grp))}, safe=",")
            return grp, parse_fred_multi(fred_get(url))
        if not _FRED["curl"]:
            fred_get_probe = list(groups.values())[0]  # the first request settles Python vs curl before the rest go out
            try:
                g, res = group(fred_get_probe)
                out.update({sid: {"id": sid, "dates": d, "values": v} for sid, (d, v) in res.items() if sid in g})
            except (Upstream, NotFound, csv.Error, ValueError, IndexError) as e:
                log(f"FRED request for {','.join(fred_get_probe)} failed: {e}")
                if "refused every connection type" in str(e):
                    raise Upstream("FRED is refusing connections from this computer right now; try again later")
        if _FRED["curl"]:
            # via curl FRED is slow to build multi-series files (about 45 s for the Economy tab's four
            # frequency groups, measured cold), so ask for each series on its own, all at once
            t1 = time.time()
            todo = [i for i in ids if i not in out]
            futs = [(sid, FREDPOOL.submit(fred_one, sid)) for sid in todo]
            for sid, f in futs:
                try:
                    out[sid] = f.result()
                except (Upstream, NotFound) as e:
                    errors[sid] = str(e)
            if todo:
                log(f"FRED: {sum(1 for i in todo if i in out)}/{len(todo)} series one per request in {time.time() - t1:.1f}s")
            groups = {}
        futs = [QPOOL.submit(group, g) for g in groups.values() if not all(i in out for i in g)]
        for f in futs:
            try:
                g, res = f.result()
                out.update({sid: {"id": sid, "dates": d, "values": v} for sid, (d, v) in res.items() if sid in g})
            except (Upstream, NotFound, csv.Error, ValueError, IndexError) as e:
                log(f"FRED group request failed: {e}")
                if "refused every connection type" in str(e):  # refusing this machine outright: stop here
                    raise Upstream("FRED is refusing connections from this computer right now; try again later")
        t0 = time.time()
        for sid in [i for i in ids if i not in out]:
            if time.time() - t0 > 45:  # FRED is down; don't keep the page waiting
                errors[sid] = "skipped: FRED not responding"
                continue
            try:
                out[sid] = fred_one(sid)
            except (Upstream, NotFound) as e:
                errors[sid] = str(e)
        log(f"FRED: {len(out)}/{len(ids)} series" + (f"; {next(iter(errors.values()))}" if errors else "") + (" (via curl)" if _FRED["curl"] else ""))
        if not out:
            raise Upstream("FRED unavailable: " + next(iter(errors.values()), "no data"))
        return {"series": out, "errors": errors, "source": "FRED, Federal Reserve Bank of St. Louis"}
    # with the official API a refresh is cheap (14 requests against a 120-a-minute limit), so new releases
    # show within the hour; the download pages are slow and bot-protected, so they're spared (6 hours)
    return CACHE.get(("fred", ",".join(ids)), 3600 if fred_api_key() else 6 * 3600, load)


# --------------------------------------------------------------------------- SEC EDGAR
def sec_headers():
    return {"User-Agent": SEC_UA or "MarketTerminal personal research tool (set SEC_USER_AGENT)"}


def sec_cik(sym):
    def load():
        j = get_json("https://www.sec.gov/files/company_tickers.json", sec_headers())
        return {v["ticker"].upper(): int(v["cik_str"]) for v in j.values()}
    m = CACHE.get(("sec_tickers",), 86400, load)
    s = sym.upper()
    return m.get(s) or m.get(s.replace(".", "-")) or m.get(s.replace("-", "."))


def sec_submissions(cik):
    return CACHE.get(("sec_sub", cik), 6 * 3600,
                     lambda: get_json(f"https://data.sec.gov/submissions/CIK{cik:010d}.json", sec_headers()))


ANNUAL_FORMS = {"10-K", "10-K/A", "10-KT", "20-F", "20-F/A", "40-F"}
QUARTER_FORMS = {"10-Q", "10-Q/A"}
TAGS = {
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
TTM_KEYS = ("rev", "gp", "opi", "ni", "eps", "da", "cfo", "capex", "div", "buy", "sbc")


def split_factor(splits, after):
    """Product of the split ratios dated after `after` (a YYYY-MM-DD date): 10 for one 10-for-1
    split, 0.1 for a 1-for-10 reverse split, 1 when there were none."""
    f = 1.0
    for x in splits or []:
        if x.get("num") and x.get("den") and str(x.get("t", "")) > str(after or "")[:10]:
            f *= x["num"] / x["den"]
    return f


def collect(facts, tags, units, flow, splits=None):
    """Merge one concept across candidate XBRL tags.

    Flows are keyed (start, end), instants by end. An earlier tag in the list wins for a
    period; later tags only fill periods it lacks. Within a tag, the latest filing wins
    (so restatements replace original values).

    With `splits`, per-share values (EPS) and share counts are put on today's share count: a
    filing made after a split already restates them (accounting rules require it), so each
    value is adjusted only for the splits dated after the filing it came from.
    """
    out = {}
    for rank, tag in enumerate(tags):
        node = (facts.get("us-gaap") or {}).get(tag)
        if not node:
            continue
        for u in units:
            for e in (node.get("units") or {}).get(u, []):
                if e.get("form") not in ANNUAL_FORMS | QUARTER_FORMS or e.get("val") is None or "end" not in e:
                    continue
                if flow != ("start" in e):
                    continue
                key = (e["start"], e["end"]) if flow else e["end"]
                cur, filed = out.get(key), e.get("filed", "")
                if cur is None or rank < cur[2] or (rank == cur[2] and filed > cur[1]):
                    out[key] = (e["val"], filed, rank)
    if splits and units in (("USD/shares",), ("shares",)):
        per_share = units == ("USD/shares",)
        return {k: (v / split_factor(splits, f) if per_share else v * split_factor(splits, f)) for k, (v, f, _) in out.items()}
    return {k: v[0] for k, v in out.items()}


def _days(s, e):
    return (_d(e) - _d(s)).days


def annual(series):
    return {e: v for (s, e), v in series.items() if 340 <= _days(s, e) <= 380}


def _near(mapping, end, tol=20):
    if end in mapping:
        return mapping[end]
    best = None
    for k, v in mapping.items():
        dd = abs((_d(k) - _d(end)).days)
        if dd <= tol and (best is None or dd < best[0]):
            best = (dd, v)
    return best[1] if best else None


def ttm(series, fy_end):
    """Trailing twelve months = last fiscal year + current year-to-date - prior year-to-date.

    Returns (value, period_end). Falls back to the fiscal year when no later 10-Q exists.
    """
    fy = _near(annual(series), fy_end)
    if fy is None:
        return None, None
    fy_d = _d(fy_end)
    ytd = [(s, e, v) for (s, e), v in series.items()
           if 0 < (_d(s) - fy_d).days <= 20 and 75 <= _days(s, e) <= 300 and _d(e) > fy_d]
    if not ytd:
        return fy, fy_end
    s, e, cur = max(ytd, key=lambda x: x[1])
    span = _days(s, e)
    prior = None
    for (ps, pe), v in series.items():
        if abs(_days(ps, pe) - span) <= 12 and abs((_d(e) - _d(pe)).days - 365) <= 20 and abs((_d(s) - _d(ps)).days - 365) <= 20:
            prior = v
            break
    if prior is None:
        return fy, fy_end
    return fy + cur - prior, e


def latest_instant(series):
    if not series:
        return None, None
    end = max(series)
    return series[end], end


def build_fin(facts, sub, sym, years=5, splits=None):
    S = {k: collect(facts, tags, UNITS.get(k, ("USD",)), k not in INSTANT, splits) for k, tags in TAGS.items()}
    raw = sorted(set(annual(S["rev"])) | set(annual(S["ni"])) | set(annual(S["cfo"])))
    ends = []
    for e in raw:
        if ends and (_d(e) - _d(ends[-1])).days < 20:
            ends[-1] = e
        else:
            ends.append(e)
    ends = ends[-years:]
    if not ends:
        raise NotFound(f"No annual XBRL financials found for {sym}")
    A = {k: (S[k] if k in INSTANT else annual(S[k])) for k in S}
    V = {k: [_near(A[k], e) for e in ends] for k in S}
    n = len(ends)
    ok = lambda *xs: all(x is not None for x in xs)
    op = lambda f, a, b: [f(a[i], b[i]) if ok(a[i], b[i]) else None for i in range(n)]
    neg = lambda a: [-x if x is not None else None for x in a]
    div = lambda a, b: [a[i] / b[i] if ok(a[i], b[i]) and b[i] else None for i in range(n)]
    gp = [V["gp"][i] if V["gp"][i] is not None else (V["rev"][i] - V["cogs"][i] if ok(V["rev"][i], V["cogs"][i]) else None) for i in range(n)]
    fcf = op(lambda a, b: a - b, V["cfo"], V["capex"])
    R = lambda lbl, vals, kind="$", key=0, k=None: [lbl, vals, kind, key, k]
    income = [R("Revenue", V["rev"], "$", 1, "rev"), R("Cost of Revenue", V["cogs"]), R("Gross Profit", gp, "$", 1, "gp"),
              R("Research & Development", V["rd"]), R("SG&A", V["sga"]), R("Operating Income", V["opi"], "$", 1, "opi"),
              R("Interest Expense", V["int"]), R("Pretax Income", V["pre"]), R("Income Tax", V["tax"]),
              R("Net Income", V["ni"], "$", 1, "ni"), R("Diluted EPS", V["eps"], "eps", 1, "eps"),
              R("Diluted Shares", V["shs"], "sh"), R("Gross Margin", div(gp, V["rev"]), "pct"),
              R("Operating Margin", div(V["opi"], V["rev"]), "pct"), R("Net Margin", div(V["ni"], V["rev"]), "pct")]
    balance = [R("Cash & Equivalents", V["cash"]), R("Receivables", V["recv"]), R("Inventory", V["inv"]),
               R("Total Current Assets", V["tca"], "$", 1), R("PP&E, net", V["ppe"]), R("Goodwill", V["gw"]),
               R("Total Assets", V["ta"], "$", 1), R("Current Liabilities", V["cl"]), R("Long-Term Debt", V["ltd"]),
               R("Total Liabilities", V["tl"], "$", 1), R("Shareholders' Equity", V["eq"], "$", 1),
               R("Net Debt", op(lambda a, b: a - b, V["ltd"], V["cash"])), R("Debt / Equity", div(V["ltd"], V["eq"]), "x"),
               R("Current Ratio", div(V["tca"], V["cl"]), "x")]
    cashflow = [R("Net Income", V["ni"]), R("Depreciation & Amort.", V["da"]), R("Stock-Based Comp.", V["sbc"]),
                R("Cash from Operations", V["cfo"], "$", 1, "cfo"), R("Capital Expenditure", neg(V["capex"]), "$", 0, "capex"),
                R("Free Cash Flow", fcf, "$", 1, "fcf"), R("Dividends Paid", neg(V["div"]), "$", 0, "div"),
                R("Share Repurchases", neg(V["buy"]), "$", 0, "buy"), R("FCF Margin", div(fcf, V["rev"]), "pct")]
    keep = lambda rows: [r for r in rows if any(v is not None for v in r[1])]

    T, t_end = {}, None
    for k in TTM_KEYS:
        if k in ("gp",):
            continue
        v, e = ttm(S[k], ends[-1])
        T[k] = v
        if e and (t_end is None or e > t_end):
            t_end = e
    gp_t, _ = ttm(S["gp"], ends[-1])
    if gp_t is None and ok(T.get("rev")):
        cogs_t, _ = ttm(S["cogs"], ends[-1])
        gp_t = T["rev"] - cogs_t if cogs_t is not None else None
    T["gp"] = gp_t
    T["fcf"] = T["cfo"] - T["capex"] if ok(T.get("cfo"), T.get("capex")) else None
    T["asOf"] = t_end
    bal = {k: latest_instant(S[k]) for k in ("cash", "ltd", "eq", "ta", "tl")}
    so = ((facts.get("dei") or {}).get("EntityCommonStockSharesOutstanding") or {}).get("units", {}).get("shares", [])
    shares_out = None
    if so:
        best = max(so, key=lambda e: (e.get("end", ""), e.get("filed", "")))
        shares_out = sum(e["val"] for e in so if e.get("end") == best.get("end") and e.get("accn") == best.get("accn"))
        shares_out *= split_factor(splits, best.get("filed"))  # a split since that filing
    rec = (sub.get("filings") or {}).get("recent") or {}
    as_of = next((d for f, d in zip(rec.get("form", []), rec.get("filingDate", [])) if f in ANNUAL_FORMS | QUARTER_FORMS), None)
    addr = (sub.get("addresses") or {}).get("business") or {}
    return {"sym": sym, "years": ["FY" + e[:4] for e in ends], "ends": ends,
            "income": keep(income), "balance": keep(balance), "cashflow": keep(cashflow),
            "ttm": T, "balanceLatest": {k: v[0] for k, v in bal.items()}, "balanceAsOf": bal["eq"][1] or bal["ta"][1],
            "sharesOut": shares_out, "asOf": as_of, "source": "SEC EDGAR XBRL company facts (10-K and 10-Q)",
            "profile": {"name": sub.get("name"), "sic": sub.get("sicDescription"), "city": addr.get("city"),
                        "state": addr.get("stateOrCountry"), "fye": sub.get("fiscalYearEnd"), "cik": sub.get("cik"),
                        "exchanges": sub.get("exchanges")}}


def fin(sym):
    def load():
        cik = sec_cik(sym)
        if not cik:
            raise NotFound(f"{sym} is not an SEC filer (ETFs, indices, FX and most non-U.S. listings have no 10-K data)")
        facts = get_json(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json", sec_headers(), 45).get("facts") or {}
        try:
            sub = sec_submissions(cik)
        except (Upstream, NotFound):
            sub = {}
        try:  # Yahoo's split records, to put pre-split EPS and share counts on today's share count
            splits = (history(sym).get("events") or {}).get("split") or []
        except (Upstream, NotFound):
            splits = []
        out = build_fin(facts, sub, sym, splits=splits)
        out["splits"] = [x for x in splits if x.get("t", "") > (out["ends"][0] if out["ends"] else "")]
        out["profile"]["cik"] = cik
        log(f"fin {sym}: CIK {cik}, FY {out['ends'][0]}..{out['ends'][-1]}, TTM to {out['ttm']['asOf']}")
        return out
    return CACHE.get(("fin2", sym), 12 * 3600, load)  # fin2: split-adjusted per-share values


def _doc_url(cik, accn, doc):
    return f"https://www.sec.gov/Archives/edgar/data/{cik}/{accn.replace('-', '')}/{doc}"


def filings(sym):
    def load():
        cik = sec_cik(sym)
        if not cik:
            raise NotFound(f"{sym} is not an SEC filer")
        sub = sec_submissions(cik)
        r = (sub.get("filings") or {}).get("recent") or {}
        cols = ("form", "filingDate", "reportDate", "accessionNumber", "primaryDocument", "primaryDocDescription")
        rows = []
        for vals in zip(*(r.get(c, []) for c in cols)):
            form, fdate, rdate, accn, doc, desc = vals
            rows.append({"form": form, "date": fdate, "period": rdate or None, "desc": desc or "",
                         "url": _doc_url(cik, accn, doc) if doc else None,
                         "index": f"https://www.sec.gov/Archives/edgar/data/{cik}/{accn.replace('-', '')}/{accn}-index.htm"})
            if len(rows) >= 150:
                break
        return {"sym": sym, "cik": cik, "name": sub.get("name"), "filings": rows, "source": "SEC EDGAR submissions"}
    return CACHE.get(("filings", sym), 3 * 3600, load)


TX_CODES = {"P": "Open-market buy", "S": "Open-market sale", "A": "Grant / award", "M": "Option exercise",
            "F": "Tax withholding", "G": "Gift", "C": "Conversion", "D": "Disposition to issuer", "X": "Option exercise",
            "J": "Other", "W": "Will / inheritance"}


def parse_form4(data):
    root = ET.fromstring(data)
    owner = (root.findtext("reportingOwner/reportingOwnerId/rptOwnerName") or "").strip()
    rel = root.find("reportingOwner/reportingOwnerRelationship")
    roles = []
    if rel is not None:
        yes = lambda tag: (rel.findtext(tag) or "").strip().lower() in ("1", "true")
        if yes("isDirector"):
            roles.append("Director")
        if yes("isOfficer"):
            roles.append((rel.findtext("officerTitle") or "Officer").strip())
        if yes("isTenPercentOwner"):
            roles.append("10% owner")
    txs = []
    for t in root.findall("nonDerivativeTable/nonDerivativeTransaction"):
        code = (t.findtext("transactionCoding/transactionCode") or "").strip()
        txs.append({"date": (t.findtext("transactionDate/value") or "")[:10], "code": code,
                    "type": TX_CODES.get(code, code),
                    "shares": _num(t.findtext("transactionAmounts/transactionShares/value")),
                    "price": _num(t.findtext("transactionAmounts/transactionPricePerShare/value")),
                    "ad": (t.findtext("transactionAmounts/transactionAcquiredDisposedCode/value") or "").strip(),
                    "after": _num(t.findtext("postTransactionAmounts/sharesOwnedFollowingTransaction/value"))})
    return owner.title(), ", ".join(roles), txs


def insiders(sym, limit=25):
    def load():
        cik = sec_cik(sym)
        if not cik:
            raise NotFound(f"{sym} is not an SEC filer")
        r = (sec_submissions(cik).get("filings") or {}).get("recent") or {}
        picks = [(fdate, accn, doc) for form, fdate, accn, doc in zip(r.get("form", []), r.get("filingDate", []), r.get("accessionNumber", []), r.get("primaryDocument", []))
                 if form == "4" and doc][:limit]

        def one(accn, doc):
            raw_doc = doc.split("/", 1)[1] if doc.startswith("xsl") and "/" in doc else doc
            data = CACHE.get(("form4", accn), 30 * 86400, lambda: http_get(_doc_url(cik, accn, raw_doc), sec_headers()).decode("utf-8", "replace"))
            return parse_form4(data.encode("utf-8"))
        try:  # Yahoo's split records, to put older trades on today's share count
            splits = (history(sym).get("events") or {}).get("split") or []
        except (Upstream, NotFound):
            splits = []
        # the filings are independent: fetch them five at a time instead of one after another
        futs = [(fdate, accn, SECPOOL.submit(one, accn, doc)) for fdate, accn, doc in picks]
        rows = []
        for fdate, accn, f in futs:
            try:
                owner, role, txs = f.result()
            except (Upstream, NotFound, ET.ParseError) as e:
                log(f"form 4 {accn}: {e}")
                continue
            for t in txs:
                sf = split_factor(splits, fdate)
                if sf != 1:  # a split since the filing: show the trade on today's share count
                    t = {**t, "shares": t["shares"] * sf if t["shares"] else t["shares"], "price": t["price"] / sf if t["price"] else t["price"],
                         "after": t["after"] * sf if t["after"] else t["after"], "adj": sf}
                rows.append({**t, "owner": owner, "role": role, "filed": fdate,
                             "url": f"https://www.sec.gov/Archives/edgar/data/{cik}/{accn.replace('-', '')}/{accn}-index.htm"})
        return {"sym": sym, "cik": cik, "rows": rows, "source": "SEC EDGAR Form 4 filings"}
    return CACHE.get(("insiders2", sym), 6 * 3600, load)  # insiders2: split-adjusted


# --------------------------------------------------------------------------- Yahoo (cookie + crumb)
# Fund profiles, holdings, analyst ratings, estimates and ownership come from Yahoo's quoteSummary
# endpoint, which wants a session cookie and a "crumb" token. Both are handed to any anonymous
# visitor, so no account is involved: visit fc.yahoo.com for the cookie, then ask for the crumb.
class YahooSession:
    def __init__(self):
        import http.cookiejar
        self.lock, self.crumb, self.t = threading.Lock(), None, 0.0
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def _open(self, url, timeout=20, body=None):
        h = {"User-Agent": UA, "Accept": "*/*", "Accept-Encoding": "gzip"}
        if body is not None:
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=body, headers=h)
        with self.opener.open(req, timeout=timeout) as r:
            data = r.read()
            return gzip.decompress(data) if r.headers.get("Content-Encoding") == "gzip" else data

    @staticmethod
    def _why(e):
        """Short reason for a failed step, for the log."""
        if isinstance(e, urllib.error.HTTPError):
            return f"HTTP {e.code}"
        return str(getattr(e, "reason", e))[:80]

    @staticmethod
    def _valid(c):
        return bool(c) and len(c) < 40 and "<" not in c and " " not in c and "{" not in c

    def get_crumb(self, force=False):
        with self.lock:
            if self.crumb and not force and time.time() - self.t < 6 * 3600:
                return self.crumb
            # after a failure, wait a minute before asking again (each attempt is several requests,
            # and repeated refusals are exactly what gets a server rate-limited)
            if not self.crumb and getattr(self, "fail_t", 0) and time.time() - self.fail_t < 60:
                raise Upstream(f"Yahoo Finance did not issue a session token (crumb): {self.fail_why}")
            steps = []
            # 1-2: the usual route: a cookie from fc.yahoo.com (or the home page), then the crumb endpoint
            for seed in ("https://fc.yahoo.com/", "https://finance.yahoo.com/"):
                try:
                    self._open(seed, 10)
                except Exception as e:  # noqa: BLE001 - fc.yahoo.com answers 404 but still sets the cookie
                    if not (isinstance(e, urllib.error.HTTPError) and e.code == 404):
                        steps.append(f"{urllib.parse.urlsplit(seed).netloc}: {self._why(e)}")
                for host in ("query2", "query1"):
                    try:
                        c = self._open(f"https://{host}.finance.yahoo.com/v1/test/getcrumb", 10).decode("utf-8", "replace").strip()
                    except Exception as e:  # noqa: BLE001
                        steps.append(f"{host} getcrumb: {self._why(e)}")
                        continue
                    if self._valid(c):
                        self.crumb, self.t, self.fail_t = c, time.time(), 0
                        return c
                    steps.append(f"{host} getcrumb: unexpected answer")
            # 3: a quote page embeds the crumb in its HTML
            try:
                page = self._open("https://finance.yahoo.com/quote/SPY/", 15).decode("utf-8", "replace")
                m = re.search(r'"crumb"\s*:\s*"([^"]{4,40})"', page)
                c = m.group(1).encode().decode("unicode_escape") if m else ""
                if self._valid(c):
                    self.crumb, self.t, self.fail_t = c, time.time(), 0
                    log("Yahoo session token taken from a quote page")
                    return c
                steps.append("quote page: no token in it")
            except Exception as e:  # noqa: BLE001
                steps.append(f"quote page: {self._why(e)}")
            self.fail_t, self.fail_why = time.time(), "; ".join(dict.fromkeys(steps)) or "no reason given"
            log(f"Yahoo session token unavailable ({self.fail_why})")
            raise Upstream(f"Yahoo Finance did not issue a session token (crumb): {self.fail_why}")

    def get_json(self, url, tries=3, body=None):
        last = None
        for attempt in range(tries):
            crumb = self.get_crumb(force=attempt > 0 and last == "auth")
            full = url + ("&" if "?" in url else "?") + "crumb=" + urllib.parse.quote(crumb)
            try:
                with YSEM:
                    return json.loads(self._open(full, body=body).decode("utf-8"))
            except urllib.error.HTTPError as e:
                if e.code in (401, 403):
                    last = "auth"
                    continue
                if e.code == 404:
                    try:
                        body = json.loads(e.read().decode("utf-8"))
                        msg = ((body.get("quoteSummary") or body.get("finance") or {}).get("error") or {}).get("description")
                    except Exception:  # noqa: BLE001
                        msg = None
                    raise NotFound(msg or "Yahoo Finance has no data for this symbol")
                if e.code in (429, 500, 502, 503, 504):
                    last = f"HTTP {e.code}"
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise Upstream(f"HTTP {e.code} from Yahoo Finance")
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                last = str(getattr(e, "reason", e))
                time.sleep(0.7 * (attempt + 1))
            except ValueError as e:
                raise Upstream(f"bad JSON from Yahoo Finance: {e}")
        raise Upstream(f"Yahoo Finance: {last}")


YS = YahooSession()


def yahoo_auth_json(url, body=None):
    """Indirection so tests can replace the authenticated fetch. body: JSON-encodable dict for a POST."""
    return YS.get_json(url, body=None if body is None else json.dumps(body).encode("utf-8"))


def unraw(o):
    """Yahoo wraps numbers as {"raw": 1.2, "fmt": "1.20"}; keep the raw value, drop empty dicts."""
    if isinstance(o, dict):
        if "raw" in o:
            return o["raw"]
        if not o:
            return None
        return {k: unraw(v) for k, v in o.items()}
    if isinstance(o, list):
        return [unraw(v) for v in o]
    return o


FUND_MODULES = "price,summaryDetail,defaultKeyStatistics,fundProfile,topHoldings,fundPerformance,quoteType"
EQUITY_MODULES = ("price,summaryDetail,defaultKeyStatistics,financialData,recommendationTrend,upgradeDowngradeHistory,"
                  "earningsTrend,earningsHistory,calendarEvents,majorHoldersBreakdown,institutionOwnership,fundOwnership,"
                  "assetProfile,quoteType")

SECTOR_NAMES = {
    "realestate": "Real Estate", "consumer_cyclical": "Consumer Cyclical", "basic_materials": "Basic Materials",
    "consumer_defensive": "Consumer Defensive", "technology": "Technology", "communication_services": "Communication Services",
    "financial_services": "Financial Services", "utilities": "Utilities", "industrials": "Industrials", "energy": "Energy",
    "healthcare": "Healthcare",
}
RATING_NAMES = {"aaa": "AAA", "aa": "AA", "a": "A", "bbb": "BBB", "bb": "BB", "b": "B", "below_b": "Below B",
                "us_government": "U.S. Government", "other": "Other"}


def _f(x):
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) else None


def _kv_list(items, names):
    """[{"technology": 0.3}, ...] -> [{"k": "Technology", "w": 0.3}], largest first."""
    out = []
    for d in items or []:
        for k, v in (d or {}).items():
            if _f(v) is not None:
                out.append({"k": names.get(k, k.replace("_", " ").title()), "w": v})
    return sorted(out, key=lambda x: -x["w"])


def _period_returns(d):
    keys = [("ytd", "YTD"), ("oneMonth", "1M"), ("threeMonth", "3M"), ("oneYear", "1Y"), ("threeYear", "3Y"),
            ("fiveYear", "5Y"), ("tenYear", "10Y")]
    return {lbl: _f((d or {}).get(k)) for k, lbl in keys}


def parse_fund(r):
    fp, th, perf = r.get("fundProfile") or {}, r.get("topHoldings") or {}, r.get("fundPerformance") or {}
    ks, sd = r.get("defaultKeyStatistics") or {}, r.get("summaryDetail") or {}
    fees = fp.get("feesExpensesInvestment") or {}
    eq, bd = th.get("equityHoldings") or {}, th.get("bondHoldings") or {}
    tr, trc = perf.get("trailingReturns") or {}, perf.get("trailingReturnsCat") or {}
    atr = perf.get("annualTotalReturns") or {}
    cat_by_year = {x.get("year"): _f(x.get("annualValue")) for x in atr.get("returnsCat") or []}
    annual = sorted(({"year": int(x["year"]), "fund": _f(x.get("annualValue")), "cat": cat_by_year.get(x.get("year"))}
                     for x in atr.get("returns") or [] if str(x.get("year", "")).isdigit()), key=lambda x: x["year"])
    rs = perf.get("riskOverviewStatistics") or {}
    rcat = {x.get("year"): x for x in rs.get("riskStatisticsCat") or []}

    def risk_row(x, c):
        ks_ = ("alpha", "beta", "meanAnnualReturn", "rSquared", "stdDev", "sharpeRatio", "treynorRatio")
        return {k: _f(x.get(k)) for k in ks_} | {"cat": {k: _f((c or {}).get(k)) for k in ks_}}

    risk = [{"period": x.get("year"), **risk_row(x, rcat.get(x.get("year")))} for x in rs.get("riskStatistics") or []]
    po = perf.get("performanceOverview") or {}
    nav, price = _f(sd.get("navPrice")) or _f(ks.get("navPrice")), _f((r.get("price") or {}).get("regularMarketPrice"))
    return {
        "family": fp.get("family") or ks.get("fundFamily"), "category": fp.get("categoryName") or ks.get("category"),
        "legalType": fp.get("legalType") or ks.get("legalType"),
        "expense": _f(fees.get("annualReportExpenseRatio")) or _f(sd.get("expenseRatio")) or _f(ks.get("annualReportExpenseRatio")),
        "turnover": _f(fees.get("annualHoldingsTurnover")) or _f(ks.get("annualHoldingsTurnover")),
        "aum": _f(ks.get("totalAssets")) or _f(sd.get("totalAssets")) or _f(fees.get("totalNetAssets")),
        "yield": _f(sd.get("yield")) or _f(ks.get("yield")) or _f(sd.get("trailingAnnualDividendYield")),
        "inception": _iso(ks.get("fundInceptionDate")), "beta3y": _f(ks.get("beta3Year")), "nav": nav,
        "premium": (price / nav - 1) if price and nav else None,
        "holdings": [{"sym": h.get("symbol"), "name": h.get("holdingName"), "w": _f(h.get("holdingPercent"))}
                     for h in th.get("holdings") or [] if _f(h.get("holdingPercent")) is not None],
        "sectors": _kv_list(th.get("sectorWeightings"), SECTOR_NAMES),
        "assets": {k: _f(th.get(k + "Position")) for k in ("stock", "bond", "cash", "preferred", "convertible", "other")},
        "equity": {"pe": _f(eq.get("priceToEarnings")), "pb": _f(eq.get("priceToBook")), "ps": _f(eq.get("priceToSales")),
                   "pcf": _f(eq.get("priceToCashflow")), "mcap": _f(eq.get("medianMarketCap")), "g3y": _f(eq.get("threeYearEarningsGrowth"))},
        "bond": {"duration": _f(bd.get("duration")), "maturity": _f(bd.get("maturity")), "ratings": _kv_list(th.get("bondRatings"), RATING_NAMES)},
        "trailing": _period_returns(tr), "trailingCat": _period_returns(trc), "trailingAsOf": _iso(tr.get("asOfDate")),
        "annual": annual, "risk": risk,
        "overview": {"yearsUp": _f(po.get("numYearsUp")), "yearsDown": _f(po.get("numYearsDown")),
                     "best1y": _f(po.get("bestOneYrTotalReturn")), "worst1y": _f(po.get("worstOneYrTotalReturn")),
                     "best3y": _f(po.get("bestThreeYrTotalReturn")), "worst3y": _f(po.get("worstThreeYrTotalReturn"))},
    }


def parse_analyst(r):
    fd = r.get("financialData") or {}
    trend = [{"period": t.get("period"), "sb": t.get("strongBuy") or 0, "b": t.get("buy") or 0, "h": t.get("hold") or 0,
              "s": t.get("sell") or 0, "ss": t.get("strongSell") or 0} for t in (r.get("recommendationTrend") or {}).get("trend") or []]
    acts = []
    for a in (r.get("upgradeDowngradeHistory") or {}).get("history") or []:
        acts.append({"date": _iso(a.get("epochGradeDate")), "firm": a.get("firm"), "action": a.get("action"),
                     "from": a.get("fromGrade") or "", "to": a.get("toGrade") or "",
                     "pt": _f(a.get("currentPriceTarget")), "ptPrior": _f(a.get("priorPriceTarget"))})
    acts.sort(key=lambda x: x["date"] or "", reverse=True)
    out = {"mean": _f(fd.get("recommendationMean")), "key": fd.get("recommendationKey"), "n": _f(fd.get("numberOfAnalystOpinions")),
           "tgtMean": _f(fd.get("targetMeanPrice")), "tgtMedian": _f(fd.get("targetMedianPrice")),
           "tgtHigh": _f(fd.get("targetHighPrice")), "tgtLow": _f(fd.get("targetLowPrice")), "price": _f(fd.get("currentPrice")),
           "trend": trend, "actions": acts[:60]}
    return out if (out["n"] or trend or acts) else None


def parse_estimates(r):
    periods = []
    for t in (r.get("earningsTrend") or {}).get("trend") or []:
        e, v = t.get("earningsEstimate") or {}, t.get("revenueEstimate") or {}
        et, rv = t.get("epsTrend") or {}, t.get("epsRevisions") or {}
        periods.append({
            "period": t.get("period"), "end": t.get("endDate"), "growth": _f(t.get("growth")),
            "eps": {"avg": _f(e.get("avg")), "low": _f(e.get("low")), "high": _f(e.get("high")), "n": _f(e.get("numberOfAnalysts")),
                    "yearAgo": _f(e.get("yearAgoEps")), "growth": _f(e.get("growth"))},
            "rev": {"avg": _f(v.get("avg")), "low": _f(v.get("low")), "high": _f(v.get("high")), "n": _f(v.get("numberOfAnalysts")),
                    "yearAgo": _f(v.get("yearAgoRevenue")), "growth": _f(v.get("growth"))},
            "trend": {k: _f(et.get(k)) for k in ("current", "7daysAgo", "30daysAgo", "60daysAgo", "90daysAgo")},
            "revisions": {"up7": _f(rv.get("upLast7days")), "up30": _f(rv.get("upLast30days")),
                          "down7": _f(rv.get("downLast7Days") if rv.get("downLast7Days") is not None else rv.get("downLast7days")),
                          "down30": _f(rv.get("downLast30days"))},
        })
    hist = []
    for h in (r.get("earningsHistory") or {}).get("history") or []:
        hist.append({"date": _iso(h.get("quarter")), "actual": _f(h.get("epsActual")), "est": _f(h.get("epsEstimate")),
                     "surprise": _f(h.get("surprisePercent"))})
    hist.sort(key=lambda x: x["date"] or "")
    ce = r.get("calendarEvents") or {}
    earn = ce.get("earnings") or {}
    nxt = {"earnings": [d for d in (_iso(x) for x in earn.get("earningsDate") or []) if d],
           "epsAvg": _f(earn.get("earningsAverage")), "revAvg": _f(earn.get("revenueAverage")),
           "exDiv": _iso(ce.get("exDividendDate")), "divDate": _iso(ce.get("dividendDate"))}
    return {"periods": periods, "history": hist, "next": nxt} if (periods or hist or nxt["earnings"]) else None


def parse_holders(r):
    mh = r.get("majorHoldersBreakdown") or {}

    def own(mod):
        return [{"name": o.get("organization"), "date": _iso(o.get("reportDate")), "pct": _f(o.get("pctHeld")),
                 "shares": _f(o.get("position")), "value": _f(o.get("value")), "chg": _f(o.get("pctChange"))}
                for o in (r.get(mod) or {}).get("ownershipList") or []]

    out = {"insiders": _f(mh.get("insidersPercentHeld")), "institutions": _f(mh.get("institutionsPercentHeld")),
           "instFloat": _f(mh.get("institutionsFloatPercentHeld")), "instCount": _f(mh.get("institutionsCount")),
           "inst": own("institutionOwnership"), "funds": own("fundOwnership")}
    return out if (out["inst"] or out["institutions"] is not None) else None


def parse_summary(res, sym):
    r = unraw(res) or {}
    qt = ((r.get("quoteType") or {}).get("quoteType") or (r.get("price") or {}).get("quoteType") or "").upper()
    sd, ks, ap, pr = r.get("summaryDetail") or {}, r.get("defaultKeyStatistics") or {}, r.get("assetProfile") or {}, r.get("price") or {}
    out = {"sym": sym, "kind": qt or None, "name": pr.get("longName") or pr.get("shortName"),
           "stats": {"mcap": _f(sd.get("marketCap")) or _f(pr.get("marketCap")), "trailingPE": _f(sd.get("trailingPE")),
                     "forwardPE": _f(sd.get("forwardPE")) or _f(ks.get("forwardPE")), "peg": _f(ks.get("pegRatio")),
                     "epsFwd": _f(ks.get("forwardEps")), "beta": _f(sd.get("beta")) or _f(ks.get("beta")),
                     "divRate": _f(sd.get("dividendRate")), "divYield": _f(sd.get("dividendYield")), "payout": _f(sd.get("payoutRatio")),
                     "sharesShort": _f(ks.get("sharesShort")), "shortFloat": _f(ks.get("shortPercentOfFloat")),
                     "shortRatio": _f(ks.get("shortRatio")), "floatShares": _f(ks.get("floatShares")),
                     "shortAsOf": _iso(ks.get("dateShortInterest"))},
           "about": {"summary": ap.get("longBusinessSummary"), "sector": ap.get("sector"), "industry": ap.get("industry"),
                     "employees": _f(ap.get("fullTimeEmployees")), "website": ap.get("website"), "country": ap.get("country"),
                     "city": ap.get("city")} if ap else None}
    if qt in ("ETF", "MUTUALFUND") or r.get("fundProfile") or r.get("topHoldings"):
        out["fund"] = parse_fund(r)
    else:
        out["analyst"], out["estimates"], out["holders"] = parse_analyst(r), parse_estimates(r), parse_holders(r)
    return out


def profile(sym, kind=""):
    def load():
        mods = FUND_MODULES if kind in ("ETF", "FUND", "MUTUALFUND") else EQUITY_MODULES
        url = f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{urllib.parse.quote(sym, safe='')}?modules={mods}"
        j = yahoo_auth_json(url)
        qs = j.get("quoteSummary") or {}
        if qs.get("error"):
            raise NotFound(f"Yahoo: {qs['error'].get('description') or qs['error'].get('code')}")
        res = (qs.get("result") or [None])[0]
        if not res:
            raise NotFound(f"Yahoo has no profile for {sym}")
        return parse_summary(res, sym)
    return CACHE.get(("prof", sym, kind), 6 * 3600, load)


QX_FIELDS = ("longName", "shortName", "quoteType", "netAssets", "netExpenseRatio", "marketCap", "trailingAnnualDividendYield",
             "dividendYield", "ytdReturn", "averageAnalystRating", "firstTradeDateMilliseconds", "regularMarketPrice",
             "regularMarketChangePercent", "sharesOutstanding", "averageDailyVolume3Month", "fundFamily")


def parse_qx(j):
    out = {}
    for q in (j.get("quoteResponse") or {}).get("result") or []:
        s = q.get("symbol")
        if not s:
            continue
        o = {k: q.get(k) for k in QX_FIELDS if q.get(k) is not None}
        if "firstTradeDateMilliseconds" in o:
            o["first"] = _iso(o.pop("firstTradeDateMilliseconds") / 1000)
        if "netExpenseRatio" in o:  # Yahoo reports this one in percent
            o["netExpenseRatio"] = o["netExpenseRatio"] / 100
        out[s] = o
    return out


# --------------------------------------------------------------------------- earnings dates
def _earn_timing(acc):
    """EDGAR acceptance time -> 'AMC' (after the close), 'BMO' (before the open) or 'DMH' (during market hours).
    The submissions feed writes Eastern time with a 'Z' suffix, so the clock digits are read as Eastern."""
    try:
        h, m = int(acc[11:13]), int(acc[14:16])
    except (TypeError, ValueError):
        return None
    mins = h * 60 + m
    return "AMC" if mins >= 16 * 60 else "BMO" if mins < 9 * 60 + 30 else "DMH"


def _earn_rows(r):
    """Earnings releases in one columnar block of SEC filings: 8-Ks that report Item 2.02 (Results of Operations)."""
    out = []
    for form, fdate, items, acc in zip(r.get("form", []), r.get("filingDate", []), r.get("items", []), r.get("acceptanceDateTime", [])):
        if form != "8-K" or "2.02" not in (items or "").replace(" ", "").split(","):
            continue
        # acceptance date, not filing date: filings accepted after 5:30 pm carry the next day's filing date
        out.append({"date": (acc or "")[:10] or fdate, "time": _earn_timing(acc)})
    return out


EARN_PAGES_MAX = 40  # older filing pages to read per company at most (heavy filers like banks have dozens)
EARN_YEARS = 10.5     # ...stopping once the pages read reach back this far (the chart's 10 years)


def sec_older_earnings(page):
    """Earnings releases from one of a company's older filing pages. Those pages never change once
    written, so only the matching rows are kept, on disk, for a month."""
    return CACHE.get(("sec_earn_page", page), 30 * 86400,
                     lambda: _earn_rows(get_json(f"https://data.sec.gov/submissions/{page}", sec_headers())))


def earnings_dates(sub):
    """Earnings release dates from SEC 8-K filings that report Item 2.02 (Results of Operations).
    The main submissions file only lists a company's latest ~1,000 filings, which for a heavy filer
    (a bank issuing structured notes files thousands a year) is under a year, so the older filing
    pages it points to are read too, newest first."""
    f = sub.get("filings") or {}
    rows = _earn_rows(f.get("recent") or {})
    pages = sorted((x for x in f.get("files") or [] if x.get("name")), key=lambda x: x.get("filingTo") or "", reverse=True)
    cutoff = (dt.date.today() - dt.timedelta(days=int(EARN_YEARS * 365.25))).isoformat()
    # only the pages needed to reach back ~10 years (each page lists its date range), fetched five at a time
    need = []
    for pg in pages[:EARN_PAGES_MAX]:
        need.append(pg)
        if (pg.get("filingFrom") or "9999") < cutoff:
            break
    for pg, f in [(pg, SECPOOL.submit(sec_older_earnings, pg["name"])) for pg in need]:
        try:
            rows += f.result()
        except (Upstream, NotFound) as e:
            log(f"earnings: older SEC filings {pg['name']} unavailable ({e})")
    out, seen = [], set()
    for e in sorted(rows, key=lambda x: x["date"]):
        if e["date"] not in seen:
            seen.add(e["date"])
            out.append(e)
    return out


def attach_eps(events, hist):
    """Match Yahoo's EPS history (keyed by fiscal quarter end) to the first release within 100 days after it."""
    for h in hist or []:
        q = h.get("date")
        if not q:
            continue
        lim = (dt.date.fromisoformat(q) + dt.timedelta(days=100)).isoformat()
        for e in events:
            if q < e["date"] <= lim and "eps" not in e:
                e.update(quarter=q, eps=h.get("actual"), est=h.get("est"), surprise=h.get("surprise"))
                break
    return events


def earnings(sym):
    def load():
        events, src = [], []
        cik = sec_cik(sym)
        if cik:
            events = earnings_dates(sec_submissions(cik))
            src.append("SEC EDGAR 8-K Item 2.02 filings")
        est = None
        try:
            est = (profile(sym) or {}).get("estimates")
        except (Upstream, NotFound) as e:
            log(f"earnings {sym}: no Yahoo EPS history ({e})")
        if est:
            attach_eps(events, est.get("history"))
            src.append("Yahoo Finance EPS history")
        nxt = (est or {}).get("next") or {}
        return {"sym": sym, "events": events, "next": (nxt.get("earnings") or [None])[0], "source": " + ".join(src)}
    return CACHE.get(("earn2", sym), 6 * 3600, load)  # earn2: older SEC pages read back 10 years


# --------------------------------------------------------------------------- S&P 500 screener
# Prices and multiples come from Yahoo's batch quote (50 symbols a call, refreshed every 15 minutes).
# Growth, margins and analyst targets need one quoteSummary call per company, so a background job
# fills them in a few at a time and keeps each for a day on disk. When hosted (or with
# NO_SCREENER_JOB set) that job is skipped: hundreds of requests at every wake-up is the kind of
# traffic that gets a free hosting service suspended.
SCREEN_Q = {"regularMarketPrice": "px", "regularMarketChangePercent": "chg", "marketCap": "mcap", "trailingPE": "pe",
            "forwardPE": "fpe", "priceToBook": "pb", "trailingAnnualDividendYield": "yld", "fiftyTwoWeekChangePercent": "y1",
            # for Markets > MOVERS (volume vs normal) and EARNINGS (next report date, epoch seconds)
            "regularMarketVolume": "vol", "averageDailyVolume3Month": "avgVol", "earningsTimestamp": "earnTs",
            "earningsTimestampStart": "earnTs0"}
FD_KEYS = {"targetMeanPrice": "tgt", "recommendationMean": "rating", "numberOfAnalystOpinions": "nAn", "revenueGrowth": "revG",
           "earningsGrowth": "epsG", "grossMargins": "gm", "operatingMargins": "om", "profitMargins": "nm",
           "returnOnEquity": "roe", "debtToEquity": "de"}
FD_TTL, FD_KEEP = 86400, 14 * 86400
_SCR = {"lock": threading.Lock(), "running": False, "note": None, "started": None}

# Hosted, the fundamentals come from a daily snapshot instead: a scheduled GitHub Actions job
# (.github/workflows/screener-data.yml) runs scripts/screener_snapshot.py and publishes
# screener.json on the repo's "data" branch, which this server reads. Set SCREENER_DATA_URL to
# point elsewhere; on Render the URL is otherwise built from the repo Render deploys.
_SNAP = {"fail_t": 0.0, "why": None}


def snapshot_url():
    url = os.environ.get("SCREENER_DATA_URL", "").strip()
    if url:
        return url
    slug = os.environ.get("RENDER_GIT_REPO_SLUG", "").strip()
    return f"https://raw.githubusercontent.com/{slug}/data/screener.json" if slug else None


def screener_snapshot():
    """The daily fundamentals snapshot, or None (no URL, not published yet, or unreachable)."""
    url = snapshot_url()
    if not url:
        _SNAP["why"] = "no SCREENER_DATA_URL set"
        return None
    if _SNAP["fail_t"] and time.time() - _SNAP["fail_t"] < 600:  # retry a failed fetch every 10 minutes
        return None

    def load():
        j = get_json(url, timeout=30)
        if not isinstance(j.get("fd"), dict) or not j["fd"]:
            raise Upstream("the screener snapshot has no data")
        log(f"screener snapshot: fundamentals for {len(j['fd'])} companies, taken {j.get('asOf')}")
        return j
    try:
        snap = CACHE.get(("scrsnap", url), 3 * 3600, load, quiet=True)
        _SNAP.update(fail_t=0.0, why=None)
        return snap
    except (Upstream, NotFound) as e:
        _SNAP.update(fail_t=time.time(), why=str(e))
        log(f"screener snapshot unavailable from {url}: {e}")
        return None


def screen_quotes(syms, ttl=900):
    """Batch quotes for many symbols, 50 to a request, the requests run in parallel (about ten for
    the S&P 500), so a cold movers list takes one round trip rather than ten."""
    out, futs = {}, []
    for i in range(0, len(syms), 50):
        chunk = syms[i:i + 50]

        def load(chunk=chunk):
            url = "https://query2.finance.yahoo.com/v7/finance/quote?symbols=" + urllib.parse.quote(",".join(chunk), safe=",")
            res = {}
            for q in (yahoo_auth_json(url).get("quoteResponse") or {}).get("result") or []:
                if q.get("symbol"):
                    o = {v: _f(q.get(k)) for k, v in SCREEN_Q.items()}
                    if o["y1"] is not None:
                        o["y1"] /= 100  # Yahoo gives this one in percent
                    res[q["symbol"]] = o
            return res
        futs.append((chunk, QPOOL.submit(CACHE.get, ("scrq", ",".join(chunk)), ttl, load, True, True)))
    for chunk, f in futs:
        try:
            out.update(f.result())
        except (Upstream, NotFound) as e:
            log(f"screener quotes {chunk[0]}..: {e}")
    return out


def fd_one(sym):
    def load():
        url = f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{urllib.parse.quote(sym, safe='')}?modules=financialData"
        res = (((yahoo_auth_json(url).get("quoteSummary") or {}).get("result")) or [None])[0]
        if not res:
            raise NotFound(f"Yahoo has no financial data for {sym}")
        fd = (unraw(res) or {}).get("financialData") or {}
        return {v: _f(fd.get(k)) for k, v in FD_KEYS.items()}
    return CACHE.get(("fd", sym), FD_TTL, load, quiet=True)


def _screen_job(syms):
    """Fetch financialData for syms, three at a time; stop if Yahoo keeps refusing."""
    import queue
    q, fails, stop = queue.Queue(), [0], threading.Event()
    for s in syms:
        q.put(s)

    def work():
        while not stop.is_set():
            try:
                s = q.get_nowait()
            except queue.Empty:
                return
            try:
                fd_one(s)
                fails[0] = 0
            except NotFound:
                pass
            except Upstream as e:
                fails[0] += 1
                if "429" in str(e):
                    time.sleep(20)
                if fails[0] >= 8:
                    _SCR["note"] = f"Yahoo stopped answering ({e}); the rest will load next time you open the screener"
                    stop.set()
            except Exception as e:  # noqa: BLE001 - one bad symbol must not end the job
                log(f"screener {s}: {e}")
    t0 = time.time()
    ws = [threading.Thread(target=work, daemon=True) for _ in range(3)]
    for w in ws:
        w.start()
    for w in ws:
        w.join()
    log(f"screener: fundamentals for {len(syms)} companies in {time.time() - t0:.0f}s" + (" (stopped early)" if stop.is_set() else ""))
    with _SCR["lock"]:
        _SCR["running"] = False


def movers():
    """S&P 500 quotes for Markets > MOVERS and EARNINGS: the screener's batch quote (50 symbols a
    call), refreshed every 30 seconds rather than 15 minutes because movers are about right now."""
    hold = universe().get("holdings") or []
    qs = screen_quotes([h["sym"] for h in hold], ttl=30)
    rows = [{"sym": h["sym"], "name": h.get("name"), "sector": h.get("sector"), **qs[h["sym"]]} for h in hold if qs.get(h["sym"])]
    if hold and not rows:
        raise Upstream("Yahoo Finance returned no S&P 500 quotes")
    return {"rows": rows, "total": len(hold), "asOf": int(time.time())}


def screen():
    u = universe()
    hold = u.get("holdings") or []
    syms = [h["sym"] for h in hold]
    qs = screen_quotes(syms)
    snap = screener_snapshot() if NO_SCREENER_JOB else None
    sfd = (snap or {}).get("fd") or {}
    rows, todo, have = [], [], 0
    for h in hold:
        s = h["sym"]
        if NO_SCREENER_JOB:
            # a company missing from the snapshot shows "—" rather than a loading marker
            f, age = (sfd.get(s) or ({v: None for v in FD_KEYS.values()} if sfd else None)), 0
        else:
            f, age = CACHE.peek(("fd", s), FD_KEEP)
        if f is not None:
            have += 1
        if f is None or age > FD_TTL:
            todo.append(s)
        rows.append({"sym": s, "name": h.get("name"), "sector": h.get("sector"), "w": h.get("weight"),
                     **(qs.get(s) or {}), **(f or {})})
    with _SCR["lock"]:
        if todo and not _SCR["running"] and not NO_SCREENER_JOB:
            _SCR.update(running=True, note=None, started=time.time())
            threading.Thread(target=_screen_job, args=(todo,), daemon=True).start()
        running, note = _SCR["running"], _SCR["note"]
    source = "Yahoo Finance quotes and financialData; S&P 500 members from " + (u.get("source") or "index provider")
    if NO_SCREENER_JOB:
        running = False
        if snap:
            note = None
            source += f"; growth, margins and analyst data from a daily snapshot taken {snap.get('asOf') or 'recently'}"
        else:
            note = "Growth, margins and analyst data aren't available on this version right now; run it locally for those"
    # hosted: report the fundamentals as complete so the page doesn't keep polling for them
    done = len(syms) if NO_SCREENER_JOB else have
    return {"rows": rows, "done": done, "total": len(syms), "running": running, "note": note,
            "asOf": u.get("asOf"), "source": source}


# ETF Database (VettaFi) publishes each ETF's own assets (shares outstanding x price) for the 100
# largest funds. Yahoo's figure for Vanguard ETFs is the whole fund including its mutual-fund
# share classes, so this table is used to correct it when the page can be fetched.
ETFDB_URL = "https://etfdb.com/compare/market-cap/"


def parse_etfdb(text):
    """{symbol: assets in dollars} from the ETF Database 'largest ETFs' table."""
    out = {}
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", text, re.S):
        cells = [html.unescape(re.sub(r"<[^>]+>", "", c)).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        if len(cells) < 3 or not re.match(r"^[A-Z][A-Z.]{0,5}$", cells[0]):
            continue
        money = next((c for c in cells[1:] if re.match(r"^\$[\d,]+(\.\d+)?$", c)), None)
        if money:
            out[cells[0]] = float(money[1:].replace(",", ""))
    if len(out) < 20:
        raise Upstream(f"ETF Database table not found ({len(out)} rows)")
    # The table is in thousands of dollars (VOO shows as $1,050,180,000.00 for ~$1.05 trillion).
    if max(out.values()) < 5e10:
        out = {k: v * 1000 for k, v in out.items()}
    return out


def get_text_any(url, headers=None):
    """Python's client first, then the curl variants (some sites refuse Python but accept curl)."""
    errs = []
    try:
        raw = http_get(url, headers, timeout=15, tries=1)
        return raw.decode("utf-8", "replace")
    except (Upstream, NotFound) as e:
        errs.append(f"python: {e}")
    for name, http1, ua in CURL_VARIANTS:
        try:
            return curl_get(url, headers, timeout=20, http1=http1, ua=ua).decode("utf-8", "replace")
        except Upstream as e:
            errs.append(f"{name}: {e}")
    raise Upstream("; ".join(errs))


def etf_assets_table():
    if HOSTED:  # ETF Database refuses cloud servers (HTTP 403 every time), so don't spend requests on it
        raise NotFound("ETF Database refuses cloud servers; Yahoo's fund sizes are used")

    def load():
        aum = parse_etfdb(get_text_any(ETFDB_URL, {"Accept": "text/html", "Referer": "https://etfdb.com/"}))
        log(f"ETF assets from ETF Database: {len(aum)} funds (largest: " + ", ".join(f"{k} ${v / 1e9:.0f}B" for k, v in sorted(aum.items(), key=lambda x: -x[1])[:5]) + ")")
        return {"aum": aum, "source": "ETF Database (VettaFi), largest ETFs by assets"}
    return CACHE.get(("etfdb",), 24 * 3600, load)


def qx(syms):
    """Batch quote with fund/crypto fields (AUM, expense ratio, market cap, yield) for screens."""
    out = {}
    for i in range(0, len(syms), 50):
        chunk = syms[i:i + 50]
        def load(chunk=chunk):
            url = "https://query2.finance.yahoo.com/v7/finance/quote?symbols=" + urllib.parse.quote(",".join(chunk), safe=",")
            return parse_qx(yahoo_auth_json(url))
        out.update(CACHE.get(("qx", ",".join(chunk)), 3600, load))
    return {"quotes": out}


def weekly(sym):
    """Full history (since inception) of weekly dividend-adjusted closes."""
    def load():
        res = yahoo_chart(sym, "max", "1wk")
        bars, m = to_bars(res), res.get("meta") or {}
        pts = [[b["t"], b.get("ac") if b.get("ac") is not None else b["c"]] for b in bars]
        if len(pts) < 2:
            raise NotFound(f"No long history for {sym}")
        return {"sym": sym, "w": pts, "first": _iso(m.get("firstTradeDate")) or pts[0][0],
                "name": m.get("longName") or m.get("shortName"), "type": m.get("instrumentType")}
    return CACHE.get(("wk-full", sym), 12 * 3600, load)


def weekly_many(syms):
    out, errors = {}, {}
    futs = {s: POOL.submit(weekly, s) for s in syms}
    for s, f in futs.items():
        try:
            out[s] = f.result()
        except Exception as e:  # noqa: BLE001
            errors[s] = str(e)
    return {"series": out, "errors": errors}


# --------------------------------------------------------------------------- icons
# The tab icon (an amber ">_" prompt on black) and the iPhone/iPad home-screen icon. Browsers ask for
# /favicon.ico and /apple-touch-icon.png on their own, so the page needs no <link> tags for them.
import base64 as _b64  # noqa: E402

FAVICON_ICO = _b64.b64decode(
    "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"
)
APPLE_ICON_PNG = _b64.b64decode(
    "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"
    "KjHOOUo3YShh2V9x7TkgBDsLmDDCCDR+I795ieffjk6kcXCUtnuOx+7C2oKToQ1ekpYWFq2piiX78oMji3vuxPcKPlra4CXA"
    "46I7ea85ehsOjlJ6ux6BZkgdt17A3NMK7p57VJM6Pm9n7ip+vaUqyCgnOCL31EwexV1zGf3VYrhn2Kkaiz+Ytz5k5h38/oMq"
    "elplecCRGY9rp7H0XJRXDPeMSomPV8sD61n8EH9qr67nmJY6HBn3/NqB3DmX047GtmHSxSolDXzeyuJ7osY1fCfVEyUNR8Y9"
    "Z5/Ird9h/yGxexa4lIRbvPzBbNjMZfey7Y94qhjbzBwc++SeU6ET3VashFELlhseZemvonvdqvOR2KUIx4C755sfcPm9/PaN"
    "rqJWnVFycJSae1qqN0oIjpJyT09Vb8IoOThKzT111ZNRKnA493RwOPd0cDj3dHA493RwOPd0cDj3dDHgcDj3dHB8QTJAhEE1"
    "XHE615/n3NPB0b1lVWjDtyfw0++iP8UEZemeIgN/5oLWxSO7SHAYgxIe2sScFzj1aHQ7BT20MTodagjPb+aSe/rNPa0txvlB"
    "VZc5LAh0Bsy9j/9ZSmMtVhdqS3DknnDjv3LdE9H5oV/SMESwlsOHMecUrB7I00hvX0/zLqQot8wUT0jDBuEPzVz5IPd9n2AX"
    "fn9/xhn3fLeJBffy9OtIP23fUoK2jD6IpRfBbgaQjkd/T/OuCNaK6lbCi/j+lzhjLLNOQ+/E6z/zyLjnwxv4/i9pbsNXaNOf"
    "27dSAcHnmM4BOJPDxkAWs8kqdisbPj100RpOHs3I4ZjO6NHA/eKerbv40f3ctbEf3DNXcfE9jDeQcBTzlYst3+Hxv593MPtu"
    "BIx82dpp4lLy/P9x4k+5ayOeQsTNe5YhHGH+9xUb3+KGx/Eb0fpLJQyVRCW58TFOvYmtH0elxLp5jDKFIywuvuL6X7NpC37D"
    "vlzl0TmTg3n3U751M3/7GNq4ec+KgCNsKwLD7NW0tYHXt2tdG8TDG8TDGzjhep5+PXoYinEJowLgyHS227bzgwfx6tC9HtdA"
    "49XTmmL+Ki5cRXNb5J4OjMqBI9PZrn6BtRvwB/UsH849qwiOcLyVsOCXNH2CqslXF5x7ViMcIrS0891fIB4m26ywc88qhSPT"
    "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"
    "AAAASUVORK5CYII="
)
# Linked from the page as well: an explicit tag (with a version number) makes browsers fetch the icon
# even when they remember an earlier visit that had none. Bump ICON_VERSION after changing the icon.
ICON_VERSION = 1
ICON_LINKS = (f'<link rel="icon" href="/favicon.ico?v={ICON_VERSION}" sizes="any">'
              f'<link rel="apple-touch-icon" href="/apple-touch-icon.png?v={ICON_VERSION}">').encode()
ICONS = {"/favicon.ico": (FAVICON_ICO, "image/x-icon"), "/apple-touch-icon.png": (APPLE_ICON_PNG, "image/png"),
         "/apple-touch-icon-precomposed.png": (APPLE_ICON_PNG, "image/png")}


# --------------------------------------------------------------------------- HTTP server
# --------------------------------------------------------------------------- visitor limits (hosted)
class VisitorLimits:
    """Keeps one visitor from making the public server hammer Yahoo and SEC (which would get the
    server's address throttled or blocked for everyone). Two allowances per address, each a bucket
    that refills over time: all API requests (600, then 5 a second), and symbols the visitor hasn't
    asked about before (600, then one every 2 seconds), which is what makes the server fetch
    something new. A normal visit (the startup preload touches roughly 250 symbols across the
    watchlist, Markets, Macro and the ETF screen) stays well inside both."""

    def __init__(self, req=(600, 5.0), syms=(600, 0.5)):
        self.req, self.syms, self.lock, self.v = req, syms, threading.Lock(), {}

    @staticmethod
    def _take(bucket, cap, rate, now, n=1):
        level = min(cap, bucket[0] + (now - bucket[1]) * rate)
        if level < n:
            bucket[0], bucket[1] = level, now
            return False
        bucket[0], bucket[1] = level - n, now
        return True

    def allow(self, ip, symbols=(), now=None):
        now = time.time() if now is None else now
        with self.lock:
            v = self.v.get(ip)
            if v is None:
                if len(self.v) > 5000:  # forget visitors idle for an hour
                    for k in [k for k, x in self.v.items() if now - x["seen"] > 3600]:
                        del self.v[k]
                v = self.v[ip] = {"req": [self.req[0], now], "sym": [self.syms[0], now], "known": set(), "seen": now}
            v["seen"] = now
            if not self._take(v["req"], *self.req, now):
                return False
            new = [x for x in symbols if x not in v["known"]]
            if new and not self._take(v["sym"], *self.syms, now, len(new)):
                return False
            v["known"].update(new)
            return True


LIMITS = VisitorLimits()


class QuietServer(ThreadingHTTPServer):
    """The HTTP server, minus tracebacks for clients that simply hang up. Connections are kept open
    between requests, so a browser closing an idle one (on reload, tab switch or sleep) is routine;
    any other error is still printed in full."""
    daemon_threads = True

    def handle_error(self, request, client_address):
        if isinstance(sys.exc_info()[1], (ConnectionResetError, BrokenPipeError, ConnectionAbortedError, TimeoutError)):
            return
        super().handle_error(request, client_address)


class Handler(BaseHTTPRequestHandler):
    server_version = f"MarketTerminal/{VERSION}"
    # keep connections open between requests (every response sends Content-Length), so the page's
    # dozens of small requests don't each pay for a new connection
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json; charset=utf-8", cache="no-store"):
        data = body if isinstance(body, bytes) else json.dumps(clean(body), separators=(",", ":")).encode("utf-8")
        # gzip text responses: price histories and the page shrink 4-6x, which matters most on the
        # hosted version (over the internet) and on phones
        zipped = len(data) > 1400 and ctype.startswith(("application/json", "text/")) and "gzip" in (self.headers.get("Accept-Encoding") or "")
        if zipped:
            data = _gzip_page(data) if ctype.startswith("text/html") else gzip.compress(data, 5)
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        if zipped:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.send_header("Access-Control-Allow-Origin", "*")
        try:
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the browser gave up on this request (e.g. a timeout); nothing to send it to

    def do_HEAD(self):
        # hosting health checks sometimes probe with HEAD; answer them without a body
        self.send_response(200 if urllib.parse.urlsplit(self.path).path in ("/", "/api/health", *ICONS) else 404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        qs = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        path = u.path
        if path in ICONS:
            data, ctype = ICONS[path]
            return self.send(200, data, ctype, cache="public, max-age=86400")
        if path in ("/", "/index.html", "/market-terminal.html"):
            try:
                page = HTML_FILE.read_bytes()
                if b'rel="icon"' not in page:
                    page = re.sub(rb"<head[^>]*>", lambda m: m.group(0) + ICON_LINKS, page, count=1)
                return self.send(200, page, "text/html; charset=utf-8")
            except OSError:
                return self.send(404, {"error": f"market-terminal.html not found next to {Path(__file__).name}"})
        if not path.startswith("/api/"):
            return self.send(404, {"error": "not found"})
        if HOSTED and path != "/api/health":
            # behind Render's proxy the visitor's address is the first one in X-Forwarded-For
            ip = (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[0].strip()
            asked = [x for k in ("sym", "syms", "ids") for x in (qs.get(k) or "").upper().split(",") if x]
            if not LIMITS.allow(ip, asked[:200]):
                return self.send(429, {"error": "Too many requests from your address; wait a minute and reload."})

        def sym(k="sym"):
            s = (qs.get(k) or "").strip().upper()
            if not SYM_RE.match(s):
                raise ValueError(f"bad symbol '{s}'")
            return s

        def need(v, msg):
            if not v:
                raise ValueError(msg)
            return v

        def sym_list(k, cap):
            return [s for s in (qs.get(k) or "").upper().split(",") if SYM_RE.match(s)][:cap]

        try:
            routes = {
                "/api/health": lambda: {"ok": True, "version": VERSION, "secUserAgent": bool(SEC_UA), "hosted": HOSTED},
                "/api/history": lambda: history(sym(), "max" if qs.get("range") == "max" else "10y"),
                "/api/quotes": lambda: quotes(sym_list("syms", 150)),
                "/api/intraday": lambda: intraday(sym(), "5D" if (qs.get("tf") or "").upper() == "5D" else "1D"),
                "/api/search": lambda: search(need((qs.get("q") or "").strip()[:40], "missing q")),
                "/api/news": lambda: news(need(",".join(sym_list("s", 6)), "missing symbol")),
                "/api/universe": universe,
                "/api/curve": curve,
                "/api/market": market_hours,
                "/api/calendar": calendar,
                "/api/fred": lambda: fred([i for i in (qs.get("ids") or "").split(",") if re.match(r"^[A-Z0-9]{2,30}$", i)][:20]),
                "/api/fin": lambda: fin(sym()),
                "/api/filings": lambda: filings(sym()),
                "/api/insiders": lambda: insiders(sym()),
                "/api/profile": lambda: profile(sym(), (qs.get("kind") or "").upper()[:12]),
                "/api/qx": lambda: qx(need(sym_list("syms", 150), "missing syms")),
                "/api/etfaum": lambda: etf_assets_table(),
                "/api/long": lambda: weekly_many(need(sym_list("syms", 80), "missing syms")),
                "/api/earnings": lambda: earnings(sym()),
                "/api/screen": screen,
                "/api/movers": movers,
                "/api/peers": lambda: peers(sym()),
                "/api/article": lambda: article(need((qs.get("url") or "").strip()[:2000], "missing url")),
            }
            if path not in routes:
                return self.send(404, {"error": "unknown endpoint"})
            return self.send(200, routes[path]())
        except ValueError as e:
            return self.send(400, {"error": str(e)})
        except NotFound as e:
            return self.send(404, {"error": str(e)})
        except Exception as e:  # noqa: BLE001 - report every other failure to the UI
            log(f"{path} {qs}: {e}")
            return self.send(502, {"error": str(e)})


# The Economy tab's series, in the order the page requests them (same cache entry; checked by a test
# against src/lib/universe.js)
ECO_IDS = ["DFF", "T10Y2Y", "DFII10", "T10YIE", "CPIAUCSL", "CPILFESL", "PCEPILFE", "UNRATE", "PAYEMS", "ICSA",
           "A191RL1Q225SBEA", "INDPRO", "RSAFS", "UMCSENT"]


_REFRESH = threading.local()


def refresh_loop():
    """Every 30 minutes, renew the slow shared data (FRED, the release calendar, the Treasury curve,
    S&P 500 constituents, ETF assets, the screener) once it's three-quarters through its cache time,
    so on an always-on server no visitor ever waits for an expired copy to be fetched again."""
    jobs = [("FRED economic data", lambda: fred(ECO_IDS)), ("release calendar", calendar), ("Treasury curve", curve),
            ("S&P 500 constituents", universe), ("screener", screen)] + ([] if HOSTED else [("ETF assets", etf_assets_table)])
    while True:
        time.sleep(1800)
        _REFRESH.on = True
        try:
            for name, fn in jobs:
                try:
                    fn()
                except Exception as e:  # noqa: BLE001 - the next round (or a visitor) tries again
                    log(f"refresh: {name} unavailable ({str(e)[:120]})")
            # price histories pages asked for in the last day (the watchlist, Markets, Macro, the
            # securities people open), renewed before they expire so they're always ready
            recent = [sym for sym, t in list(HIST_SEEN.items()) if time.time() - t < 86400]
            def renew(sym):  # the refresh flag is per thread, so set it in the worker too
                _REFRESH.on = True
                try:
                    return history(sym)
                finally:
                    _REFRESH.on = False
            for f in [POOL.submit(renew, sym) for sym in recent]:
                try:
                    f.result()
                except Exception:  # noqa: BLE001 - a symbol that fails now is retried by the page
                    pass
        finally:
            _REFRESH.on = False


try:
    from zoneinfo import ZoneInfo
    NY_TZ = ZoneInfo("America/New_York")
except Exception:  # noqa: BLE001 - no time-zone database (some Windows installs): Eastern Standard Time
    NY_TZ = dt.timezone(dt.timedelta(hours=-5))
RELEASE_KINDS = {"CPI", "JOBS", "PCE", "GDP"}  # releases that change the Economy tab's numbers
RELEASE_CHECKS = (10, 30, 60)  # minutes after a release to fetch again (FRED posts most within the hour)


def due_releases(events, now, done=()):
    """(date, kind, minutes) checks that are due at `now` (UTC): a release of a watched kind that
    happened between m and m+5 minutes ago, for each m in RELEASE_CHECKS, not done yet."""
    out = []
    for e in events:
        if e.get("kind") not in RELEASE_KINDS:
            continue
        try:  # release times are New York time
            local = dt.datetime.fromisoformat(f"{e['date']}T{e['time']}").replace(tzinfo=NY_TZ)
        except (KeyError, ValueError):
            continue
        mins = (now - local.astimezone(dt.timezone.utc)).total_seconds() / 60
        out += [(e["date"], e["kind"], m) for m in RELEASE_CHECKS if m <= mins < m + 5 and (e["date"], e["kind"], m) not in done]
    return out


def release_watch():
    """With a FRED API key: fetch the Economy tab's series again 10, 30 and 60 minutes after each
    scheduled CPI, jobs, PCE and GDP release (times from the release calendar), so new numbers show
    the same morning instead of whenever the hourly refresh comes round."""
    done = set()
    while True:
        time.sleep(60)
        if not fred_api_key():
            continue
        try:
            events = (calendar() or {}).get("events") or []
        except Exception:  # noqa: BLE001 - no calendar, nothing to watch for
            continue
        for key in due_releases(events, dt.datetime.now(dt.timezone.utc), done):
            done.add(key)
            _REFRESH.force = True
            try:
                fred(ECO_IDS)
                log(f"economic data refreshed {key[2]} min after the {key[1]} release")
            except Exception as ex:  # noqa: BLE001 - the next check tries again
                log(f"refresh after the {key[1]} release failed ({str(ex)[:100]})")
            finally:
                _REFRESH.force = False


def warm_caches():
    """Start the slow upstream fetches the moment the server starts, before any page asks: measured cold,
    FRED takes 5-25 s, the release calendar 2 s and the screener's fundamentals minutes, while
    everything else takes under a second. Each runs in its own thread; a page that asks while one is
    still loading simply waits for that same load (see Cache.get)."""
    def run(name, fn):
        try:
            fn()
        except Exception as e:  # noqa: BLE001 - the page retries and reports its own errors
            log(f"warm-up: {name} unavailable ({str(e)[:160]})")
    jobs = [("FRED economic data", lambda: fred(ECO_IDS)), ("release calendar", calendar), ("Treasury curve", curve),
            ("S&P 500 constituents", universe)] + ([] if HOSTED else [("ETF assets", etf_assets_table)])
    for name, fn in jobs:
        threading.Thread(target=run, args=(name, fn), daemon=True).start()
    # once the constituents are known: today's movers, and (running locally) the screener's
    # fundamentals download, which takes a few minutes for all 500 companies
    def after_universe():
        run("S&P 500 constituents", universe)
        run("S&P 500 movers", movers)
        if not NO_SCREENER_JOB:
            run("screener fundamentals", screen)
    threading.Thread(target=after_universe, daemon=True).start()
    threading.Thread(target=refresh_loop, daemon=True).start()
    threading.Thread(target=release_watch, daemon=True).start()


def clear_screen():
    """Clear the terminal window (and its scrollback) so each run starts on a clean screen."""
    if not sys.stdout.isatty() or "--no-clear" in sys.argv:
        return
    if os.name == "nt":
        os.system("cls")
    else:
        sys.stdout.write("\033[H\033[2J\033[3J")
        sys.stdout.flush()


def main():
    clear_screen()
    how = resolve_sec_ua(interactive=not HOSTED)
    threading.Thread(target=warm_caches, daemon=True).start()
    srv, port = None, PORT
    # a hosting service assigns one exact port; locally the next 9 are tried if it's busy
    tries = [PORT] if os.environ.get("PORT") else range(PORT, PORT + 10)
    for p in tries:
        try:
            srv = QuietServer((HOST, p), Handler)
            port = p
            break
        except OSError:
            continue
    if not srv:
        sys.exit(f"No free port between {PORT} and {PORT + 9}" if len(tries) > 1 else f"Port {PORT} is not available")
    url = f"http://{'127.0.0.1' if HOST in ('0.0.0.0', '::') else HOST}:{port}/"
    if HOST in ("0.0.0.0", "::"):
        log(f"Market terminal listening on all interfaces, port {port}" + (" (hosted)" if HOSTED else ""))
    else:
        log(f"Market terminal running at {url}  (Ctrl+C to stop)")
    log(f"Disk cache: {CACHE.root or 'disabled'}")
    if SEC_UA:
        log(f"SEC EDGAR identity: {SEC_UA}  (from {how}; change it in {CONFIG_FILE} or with SEC_USER_AGENT)")
    else:
        log('SEC EDGAR needs a name and email: run with SEC_USER_AGENT="Your Name you@email.com" so FA, CF and INS work.')
    log("FRED: official API (key set)" if fred_api_key() else "FRED: public download pages (set FRED_API_KEY, or fred_api_key in config.json, to use the official API)")
    if NO_SCREENER_JOB:
        log("Screener background download is off (hosted or NO_SCREENER_JOB set); fundamentals come from "
            + (snapshot_url() or "nowhere: set SCREENER_DATA_URL"))
    if "--no-browser" not in sys.argv and not HOSTED and HOST not in ("0.0.0.0", "::"):
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    # Exit at once: background fetches may still be waiting on Yahoo/FRED, and
    # Python would otherwise block on them at exit (a second Ctrl+C then prints
    # a traceback). Cache files are written atomically, so nothing is left half-done.
    try:
        srv.server_close()
    except Exception:
        pass
    log("stopped")
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(0)


if __name__ == "__main__":
    main()
