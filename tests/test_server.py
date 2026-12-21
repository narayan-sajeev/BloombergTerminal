"""Unit tests for terminal_server.py parsing and math. Run: python3 -m unittest discover -s tests -v"""
import datetime as dt
import os
import sys
import tempfile
import threading
import json
import unittest
import re
import time
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("MT_HOME", tempfile.mkdtemp())
import terminal_server as ts  # noqa: E402


class YahooParsing(unittest.TestCase):
    def test_to_bars_skips_nulls_dedupes_and_keeps_adjclose(self):
        day = 86400
        res = {"meta": {"gmtoffset": -18000}, "timestamp": [1700000000, 1700000000 + day, 1700000000 + day + 60, 1700000000 + 2 * day],
               "indicators": {"quote": [{"open": [1, 2, 2.5, 3], "high": [1, 2, 2.6, 3], "low": [1, 2, 2.4, 3], "close": [1, None, 2.5, 3], "volume": [10, 20, 30, None]}],
                              "adjclose": [{"adjclose": [0.9, None, 2.4, 2.9]}]}}
        bars = ts.to_bars(res)
        self.assertEqual([b["c"] for b in bars], [1, 2.5, 3])
        self.assertEqual(bars[1]["ac"], 2.4)
        self.assertEqual(bars[2]["v"], 0)
        self.assertEqual(len({b["t"] for b in bars}), len(bars))

    def test_events(self):
        res = {"meta": {"gmtoffset": 0}, "events": {"dividends": {"1": {"date": 1700000000, "amount": 0.24}},
                                                   "splits": {"2": {"date": 1600000000, "numerator": 4, "denominator": 1}}}}
        ev = ts.to_events(res)
        self.assertEqual(ev["div"][0]["amt"], 0.24)
        self.assertEqual(ev["split"][0]["num"], 4)


class Universe(unittest.TestCase):
    def test_parse_ivv_merges_share_classes(self):
        rows = ["Ticker,Name,Sector,Asset Class,Market Value,Weight (%),Notional Value,Quantity,Price,Location,Exchange,Currency,FX Rate,Market Currency"]
        rows += [f'T{i},CO {i},Industrials,Equity,"1,000",{0.1:.2f},1,1,1,US,X,USD,1,USD' for i in range(120)]
        rows += ['GOOGL,ALPHABET INC CLASS A,Communication,Equity,"1",2.00,1,1,1,US,X,USD,1,USD',
                 'GOOG,ALPHABET INC CLASS C,Communication,Equity,"1",1.60,1,1,1,US,X,USD,1,USD',
                 'BRKB,BERKSHIRE HATHAWAY INC CLASS B,Financials,Equity,"1",1.70,1,1,1,US,X,USD,1,USD',
                 'USD,USD CASH,Cash and/or Derivatives,Cash,"1",0.10,1,1,1,US,X,USD,1,USD']
        text = 'iShares Core S&P 500 ETF\nFund Holdings as of,"Dec 12, 2026"\n\n' + "\n".join(rows)
        as_of, out = ts.parse_ivv(text)
        self.assertEqual(as_of, "2026-12-12")
        self.assertEqual(out[0]["sym"], "GOOGL")
        self.assertAlmostEqual(out[0]["weight"], 3.6)
        self.assertEqual(out[1]["sym"], "BRK-B")
        self.assertFalse(any(h["sym"] == "USD" for h in out))
        self.assertFalse(any(h["sym"] == "GOOG" for h in out))


class TreasuryAndFred(unittest.TestCase):
    def test_treasury_csv(self):
        text = "Date,1 Mo,3 Mo,6 Mo,1 Yr,2 Yr,5 Yr,10 Yr,30 Yr\n12/12/2026,4.1,4.0,3.9,3.8,3.6,3.7,4.1,4.6\n"
        out = ts.parse_treasury_csv(text)
        self.assertEqual(out["2026-12-12"], [4.0, 3.9, 3.6, 3.7, 4.1, 4.6])

    def test_fred_csv_skips_missing(self):
        dates, vals = ts.parse_fred_csv("observation_date,UNRATE\n2026-09-01,4.3\n2026-10-01,.\n2026-11-01,4.4\n")
        self.assertEqual(dates, ["2026-09-01", "2026-11-01"])
        self.assertEqual(vals, [4.3, 4.4])


def _flow(tag, rows, unit="USD"):
    return {tag: {"units": {unit: [{"start": s, "end": e, "val": v, "form": f, "filed": fd} for s, e, v, f, fd in rows]}}}


class SecFundamentals(unittest.TestCase):
    def facts(self):
        g = {}
        annual = [(f"{y - 1}-10-01", f"{y}-09-30", 100.0 * (y - 2020), "10-K", f"{y}-11-01") for y in range(2021, 2026)]
        # Q1 FY2026 (Oct-Dec 2025) and the comparable Q1 FY2025
        quarters = [("2025-10-01", "2025-12-31", 140.0, "10-Q", "2026-02-01"), ("2024-10-01", "2024-12-31", 110.0, "10-Q", "2025-02-01")]
        g.update(_flow("Revenues", annual + quarters))
        g.update(_flow("NetIncomeLoss", [(s, e, v / 10, f, fd) for s, e, v, f, fd in annual + quarters]))
        g.update(_flow("EarningsPerShareDiluted", [(s, e, v / 100, f, fd) for s, e, v, f, fd in annual + quarters], "USD/shares"))
        g["StockholdersEquity"] = {"units": {"USD": [{"end": "2025-12-31", "val": 900, "form": "10-Q", "filed": "2026-02-01"},
                                                     {"end": "2025-09-30", "val": 800, "form": "10-K", "filed": "2025-11-01"}]}}
        return {"us-gaap": g, "dei": {"EntityCommonStockSharesOutstanding": {"units": {"shares": [
            {"end": "2026-01-20", "val": 600, "accn": "a", "filed": "2026-02-01"}, {"end": "2026-01-20", "val": 400, "accn": "a", "filed": "2026-02-01"}]}}}}

    def test_annual_columns_and_ttm(self):
        out = ts.build_fin(self.facts(), {"filings": {"recent": {"form": ["10-Q"], "filingDate": ["2026-02-01"]}}}, "TEST")
        self.assertEqual(out["years"], ["FY2021", "FY2022", "FY2023", "FY2024", "FY2025"])
        rev = next(r for r in out["income"] if r[4] == "rev")[1]
        self.assertEqual(rev, [100, 200, 300, 400, 500])
        # TTM = FY2025 (500) + Q1 FY26 (140) - Q1 FY25 (110)
        self.assertAlmostEqual(out["ttm"]["rev"], 530)
        self.assertEqual(out["ttm"]["asOf"], "2025-12-31")
        self.assertEqual(out["balanceLatest"]["eq"], 900)
        self.assertEqual(out["sharesOut"], 1000)  # share classes summed

    def test_restatement_uses_latest_filing(self):
        f = self.facts()
        f["us-gaap"]["Revenues"]["units"]["USD"].append({"start": "2024-10-01", "end": "2025-09-30", "val": 555, "form": "10-K/A", "filed": "2026-01-15"})
        out = ts.build_fin(f, {}, "TEST")
        self.assertEqual(next(r for r in out["income"] if r[4] == "rev")[1][-1], 555)

    def test_form4(self):
        xml = b"""<ownershipDocument><reportingOwner><reportingOwnerId><rptOwnerName>DOE JANE</rptOwnerName></reportingOwnerId>
        <reportingOwnerRelationship><isOfficer>1</isOfficer><officerTitle>CFO</officerTitle></reportingOwnerRelationship></reportingOwner>
        <nonDerivativeTable><nonDerivativeTransaction><transactionDate><value>2026-11-03</value></transactionDate>
        <transactionCoding><transactionCode>S</transactionCode></transactionCoding><transactionAmounts>
        <transactionShares><value>1000</value></transactionShares><transactionPricePerShare><value>250.5</value></transactionPricePerShare>
        <transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode></transactionAmounts>
        <postTransactionAmounts><sharesOwnedFollowingTransaction><value>5000</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
        </nonDerivativeTransaction></nonDerivativeTable></ownershipDocument>"""
        owner, role, txs = ts.parse_form4(xml)
        self.assertEqual(owner, "Doe Jane")
        self.assertEqual(role, "CFO")
        self.assertEqual(txs[0]["type"], "Open-market sale")
        self.assertEqual(txs[0]["shares"], 1000)


class BatchQuotes(unittest.TestCase):
    def test_quotes_batch_then_cache_then_fallback(self):
        calls, orig = [], (ts.yahoo_auth_json, ts.one_quote, ts.CACHE)
        ts.CACHE = ts.Cache(Path(tempfile.mkdtemp()))
        def fake(url, body=None):
            calls.append(url)
            return {"quoteResponse": {"result": [
                {"symbol": "AAPL", "regularMarketPrice": 200.5, "regularMarketTime": 1797538800, "gmtOffSetMilliseconds": -18000000,
                 "regularMarketDayHigh": 201, "regularMarketDayLow": 198, "regularMarketVolume": 1e6, "regularMarketOpen": 199},
                {"symbol": "MSFT", "regularMarketPrice": 400.0, "regularMarketTime": 1797538800, "gmtOffSetMilliseconds": -18000000}]}}
        ts.yahoo_auth_json = fake
        ts.one_quote = lambda s: {"price": 1.0, "date": "2026-12-17", "fallback": True}
        try:
            r = ts.quotes(["AAPL", "MSFT", "^ODD"])
            self.assertEqual(len(calls), 1)  # one batch request for both, not one each
            self.assertEqual(r["quotes"]["AAPL"]["price"], 200.5)
            self.assertEqual(r["quotes"]["AAPL"]["date"], "2026-12-17")
            self.assertTrue(r["quotes"]["^ODD"]["fallback"])  # missing from the batch: per-symbol fallback
            ts.quotes(["AAPL", "MSFT"])
            self.assertEqual(len(calls), 1)  # fresh in the cache: no new request
        finally:
            ts.yahoo_auth_json, ts.one_quote, ts.CACHE = orig


class ReleaseCalendar(unittest.TestCase):
    FED = """<div class="panel"><h4><a id="x">2027 FOMC Meetings</a></h4>
      <div class="row"><div class="fomc-meeting__month"><strong>January</strong></div><div class="fomc-meeting__date">26-27</div></div>
      <div class="row"><div><strong>March</strong></div><div>16-17*</div><div>Press Conference</div></div>
      <div class="row"><div><strong>Apr/May</strong></div><div>30-1</div></div>
      <div class="row"><div><strong>October</strong></div><div>26-27</div><div>Monetary Policy Strategy Meeting</div></div>
      <div class="row"><div><strong>November</strong></div><div>16-17*</div></div></div>
      <div class="panel"><h4><a id="y">2026 FOMC Meetings</a></h4><div><strong>December</strong></div><div>8-9*</div>
      <div>Minutes: PDF | HTML (Released December 30, 2026)</div></div>"""
    BLS = """<table><tr><th>Reference Month</th><th>Release Date</th><th>Release Time</th></tr>
      <tr><td>December 2026</td><td>Jan. 13, 2027</td><td>08:30 AM</td></tr>
      <tr><td>May 2027</td><td>Jun. 10, 2027</td><td>08:30 AM</td></tr>
      <tr><td>September 2027</td><td>Oct. 14, 2027</td><td>08:30 AM</td></tr></table>"""

    def test_fomc_decisions_from_fed_page(self):
        ev = ts.parse_fomc(self.FED)
        self.assertEqual([e["date"] for e in ev], ["2027-01-27", "2027-03-17", "2027-05-01", "2027-11-17", "2026-12-09"])
        self.assertEqual(ev[1]["ref"], "with economic projections")  # starred = projections
        self.assertNotIn("2027-10-27", [e["date"] for e in ev])  # strategy meeting: no decision

    BEA = """<table><thead><tr><th>Year 2026</th><th>Release</th></tr></thead><tbody>
      <tr><td>December 23<br>8:30 AM</td><td>News</td><td>GDP (Third Estimate), Industries, Corporate Profits, State GDP, and State Personal Income, 3rd Quarter 2026</td></tr>
      <tr><td>December 23<br>8:30 AM</td><td>News</td><td>Personal Income and Outlays, November 2026</td></tr>
      <tr><td>January 8<br>8:30 AM</td><td>News</td><td>U.S. International Trade in Goods and Services, November 2026</td></tr>
      <tr><td>January 28<br>8:30 AM</td><td>News</td><td>GDP (Advance Estimate), 4th Quarter and Year 2026</td></tr>
      </tbody></table>"""

    def test_bea_schedule_gdp_and_pce(self):
        ev = ts.parse_bea(self.BEA)
        self.assertEqual([(e["date"], e["kind"], e["ref"]) for e in ev],
                         [("2026-12-23", "GDP", "Q3 third"), ("2026-12-23", "PCE", "Nov"), ("2027-01-28", "GDP", "Q4 advance")])  # trade release skipped, year rolls over

    def test_bea_real_markup(self):
        # copied from bea.gov/news/schedule (Dec 2026): the type label's first letter is its own span
        page = """<table><thead><tr><th>Year 2026</th><th>Release</th></tr></thead><tbody>
      <tr class="scheduled-releases-type-press">
        <td class="scheduled-date no-wrap"><div class="release-date">December 23</div>
<small class="text-muted">8:30 AM</small>        </td>
        <td class="views-field views-field-field-scheduled-releases-type"><div class="icon-letter"><span class="caps">N</span><span class="tail">ews</span></div>        </td>
        <td class="release-title views-field">GDP (Third Estimate), Industries, Corporate Profits, State GDP, and State Personal Income, 3rd Quarter 2026        </td>
      </tr>
      <tr class="scheduled-releases-type-press">
        <td class="scheduled-date no-wrap"><div class="release-date">December 23</div>
<small class="text-muted">8:30 AM</small>        </td>
        <td class="views-field"><div class="icon-letter"><span class="caps">N</span><span class="tail">ews</span></div>        </td>
        <td class="release-title views-field">Personal Income and Outlays, November 2026        </td>
      </tr></tbody></table>"""
        ev = ts.parse_bea(page, 2026)
        self.assertEqual([(e["date"], e["time"], e["kind"], e["ref"]) for e in ev], [("2026-12-23", "08:30", "GDP", "Q3 third"), ("2026-12-23", "08:30", "PCE", "Nov")])

    def test_bea_other_layouts(self):
        # the 'Scheduled Date ... Release Title' layout with 08:30:am times and no Year heading
        page = """<div><span>Scheduled Date</span> December 23 08:30:am <span>Release Title</span> Personal Income and Outlays, November 2026</div>
          <div><span>Scheduled Date</span> January 28 08:30:am <span>Release Title</span> GDP (Advance Estimate), 4th Quarter and Year 2026</div>"""
        ev = ts.parse_bea(page, 2026)
        self.assertEqual([(e["date"], e["kind"], e["ref"]) for e in ev], [("2026-12-23", "PCE", "Nov"), ("2027-01-28", "GDP", "Q4 advance")])
        self.assertEqual(ts.parse_bea(page), [])  # no year anywhere: nothing guessed
        # dates written with the year
        ev = ts.parse_bea("<p>Jan. 28, 2027 8:30 a.m. GDP (Advance Estimate), 4th Quarter 2026</p>")
        self.assertEqual([(e["date"], e["ref"]) for e in ev], [("2027-01-28", "Q4 advance")])

    def test_agency_page_falls_back_to_curl_and_skips_block_pages(self):
        calls, orig = [], (ts.http_get, ts.curl_get, ts.sec_headers)
        def blocked(url, *a, **k):
            calls.append("python")
            raise ts.Upstream("HTTP 403")
        def curl(url, headers=None, timeout=25, http1=False, ua=None):
            calls.append(ua or "curl")
            return b"<html>Access Denied</html>" if ua and ua.startswith("Mozilla") else self.BLS.encode()
        ts.http_get, ts.curl_get, ts.sec_headers = blocked, curl, lambda: {"User-Agent": "Test test@example.com"}
        try:
            raw = ts.agency_page("https://www.bls.gov/x", lambda r: bool(ts.parse_bls_schedule(r, "CPI", "CPI")))
        finally:
            ts.http_get, ts.curl_get, ts.sec_headers = orig
        self.assertEqual(len(ts.parse_bls_schedule(raw, "CPI", "CPI")), 3)
        self.assertEqual(calls[0], "python")
        self.assertEqual(calls[-1], "Test test@example.com")  # browser-identity block pages were skipped

    def test_bls_schedule_table(self):
        ev = ts.parse_bls_schedule(self.BLS, "CPI", "CPI inflation")
        self.assertEqual([(e["date"], e["time"], e["ref"]) for e in ev], [("2027-01-13", "08:30", "Dec"), ("2027-06-10", "08:30", "May"), ("2027-10-14", "08:30", "Sep")])


class Warmup(unittest.TestCase):
    def test_eco_ids_match_the_page(self):
        js = (Path(__file__).resolve().parent.parent / "src/lib/universe.js").read_text()
        block = js[js.index("export const ECO"): js.index("];", js.index("export const ECO"))]
        self.assertEqual(re.findall(r"id: '([A-Z0-9]+)'", block), ts.ECO_IDS)  # same order = same cache entry

    def test_concurrent_gets_share_one_load(self):
        c, calls = ts.Cache(Path(tempfile.mkdtemp())), []
        def slow():
            calls.append(1)
            time.sleep(0.2)
            return 42
        th = [threading.Thread(target=lambda: c.get(("k",), 60, slow, disk=False)) for _ in range(5)]
        [t.start() for t in th]
        [t.join() for t in th]
        self.assertEqual(len(calls), 1)


class SplitAdjustment(unittest.TestCase):
    def test_split_factor(self):
        sp = [{"t": "2026-11-20", "num": 10, "den": 1}, {"t": "2020-01-01", "num": 1, "den": 2}]
        self.assertEqual(ts.split_factor(sp, "2026-10-30"), 10)
        self.assertEqual(ts.split_factor(sp, "2026-12-01"), 1)
        self.assertEqual(ts.split_factor(sp, "2019-06-01"), 5)  # 10-for-1, then a 1-for-2 reverse split

    def test_eps_and_shares_adjusted_by_filing_date(self):
        # FY2025 EPS was filed before a 10-for-1 split; FY2026 in a filing after it (already restated)
        facts = {"us-gaap": {"EarningsPerShareDiluted": {"units": {"USD/shares": [
            {"start": "2025-01-01", "end": "2025-12-31", "val": 20.0, "form": "10-K", "filed": "2026-02-10"},
            {"start": "2026-01-01", "end": "2026-12-31", "val": 2.5, "form": "10-K", "filed": "2027-02-10"}]}}}}
        sp = [{"t": "2026-11-20", "num": 10, "den": 1}]
        eps = ts.collect(facts, ["EarningsPerShareDiluted"], ("USD/shares",), True, sp)
        self.assertAlmostEqual(eps[("2025-01-01", "2025-12-31")], 2.0)   # 20 / 10
        self.assertAlmostEqual(eps[("2026-01-01", "2026-12-31")], 2.5)   # filed after the split: unchanged
        raw = ts.collect(facts, ["EarningsPerShareDiluted"], ("USD/shares",), True)
        self.assertAlmostEqual(raw[("2025-01-01", "2025-12-31")], 20.0)  # without split records: as reported


class MarketHours(unittest.TestCase):
    def test_reads_yahoo_trading_period(self):
        orig = (ts.yahoo_chart, ts.CACHE)
        ts.CACHE = ts.Cache(Path(tempfile.mkdtemp()))
        ts.yahoo_chart = lambda sym, rng, iv: {"meta": {"currentTradingPeriod": {"regular": {"start": 1798122600, "end": 1798135200, "timezone": "EST"}}}}
        try:
            m = ts.market_hours()
            self.assertEqual((m["end"] - m["start"]) / 60, 210)  # a half-day session
        finally:
            ts.yahoo_chart, ts.CACHE = orig


class VisitorLimitsTest(unittest.TestCase):
    def test_normal_visit_passes_scraper_is_slowed(self):
        lim, t = ts.VisitorLimits(), 1000.0
        # a normal startup: ~150 requests over a minute touching ~100 symbols, then quote polling
        for i in range(150):
            self.assertTrue(lim.allow("1.1.1.1", [f"S{i % 100}"], now=t + i * 0.4))
        # a scraper asking for thousands of new tickers as fast as it can
        ok = sum(lim.allow("2.2.2.2", [f"T{i}"], now=t + i * 0.01) for i in range(3000))
        self.assertLessEqual(ok, 620)  # the 600 allowance plus a little refill, not 3,000
        # other visitors are unaffected, and the scraper recovers slowly
        self.assertTrue(lim.allow("3.3.3.3", ["AAPL"], now=t + 31))
        self.assertTrue(lim.allow("2.2.2.2", ["NEW1"], now=t + 60))


class FredBackoff(unittest.TestCase):
    def test_403_pauses_fred_instead_of_retrying(self):
        calls, orig = [], (ts.curl_get, dict(ts._FRED))
        def refused(url, headers=None, timeout=25, http1=False, ua=None):
            calls.append(url)
            raise ts.Upstream("HTTP 403 via curl")
        ts.curl_get = refused
        ts._FRED.update(curl=True, variant=None, pause_until=0)
        try:
            with self.assertRaises(ts.FredRefused):
                ts.fred_one("DFF")
            self.assertEqual(len(calls), 1)  # one refusal and it stops: no other addresses or connection types
            with self.assertRaises(ts.FredRefused):
                ts.fred_one("UNRATE")
            self.assertEqual(len(calls), 1)  # paused: no request at all
        finally:
            ts.curl_get = orig[0]
            ts._FRED.clear(); ts._FRED.update(orig[1])


class ArticleRefusals(unittest.TestCase):
    def test_refusing_site_is_asked_once(self):
        calls, orig = [], (ts.http_get, ts.CACHE, dict(ts.BLOCKED_SITES))
        ts.CACHE = ts.Cache(Path(tempfile.mkdtemp()))
        def refused(url, *a, **k):
            calls.append(url)
            raise ts.Upstream("HTTP 403 from www.example-news.com")
        ts.http_get = refused
        a, b = "https://www.example-news.com/story-1", "https://www.example-news.com/story-2"
        ts.NEWS_LINKS.update([a, b])
        try:
            self.assertTrue(ts.article(a)["blocked"])
            self.assertTrue(ts.article(a)["blocked"])   # same story again: remembered
            self.assertTrue(ts.article(b)["blocked"])   # another story from the same site: not asked
            self.assertEqual(len(calls), 1)
        finally:
            ts.http_get, ts.CACHE = orig[0], orig[1]
            ts.BLOCKED_SITES.clear(); ts.BLOCKED_SITES.update(orig[2])


class FredApi(unittest.TestCase):
    def test_official_api_parsing_and_key_never_logged(self):
        key = "0123456789abcdef0123456789abcdef"
        orig = ts.http_get
        ts.http_get = lambda url, *a, **k: json.dumps({"observations": [{"date": "2026-10-01", "value": "4.1"}, {"date": "2026-11-01", "value": "."},
                                                                          {"date": "2026-12-01", "value": "4.0"}]}).encode()
        try:
            r = ts.fred_api_one("UNRATE", key)
            self.assertEqual(r["dates"], ["2026-10-01", "2026-12-01"])  # '.' (missing) skipped
            self.assertEqual(r["values"], [4.1, 4.0])
            def fail(url, *a, **k):
                raise ts.Upstream("HTTP 500 from api.stlouisfed.org " + url)
            ts.http_get = fail
            with self.assertRaises(ts.Upstream) as cm:
                ts.fred_api_one("UNRATE", key)
            self.assertNotIn(key, str(cm.exception))
        finally:
            ts.http_get = orig

    def test_key_format(self):
        os.environ["FRED_API_KEY"] = "not-a-key"
        try:
            self.assertIsNone(ts.fred_api_key())
            os.environ["FRED_API_KEY"] = "0123456789abcdef0123456789abcdef"
            self.assertEqual(ts.fred_api_key(), "0123456789abcdef0123456789abcdef")
        finally:
            del os.environ["FRED_API_KEY"]


class IncompleteHistory(unittest.TestCase):
    def _res(self, n):
        ts0 = 1797600000 - n * 86400
        return {"meta": {"regularMarketPrice": 1, "regularMarketTime": 1797600000, "gmtoffset": 0, "firstTradeDate": 900000000},
                "timestamp": [ts0 + i * 86400 for i in range(n)], "indicators": {"quote": [{k: [1.0] * n for k in ("open", "high", "low", "close")} | {"volume": [0] * n}]}}

    def test_falls_back_to_full_history_then_backs_off(self):
        orig = (ts.yahoo_chart, ts.CACHE, dict(ts.INCOMPLETE))
        ts.CACHE = ts.Cache(Path(tempfile.mkdtemp()))
        calls = []
        try:
            ts.yahoo_chart = lambda sym, rng, iv: calls.append(rng) or (self._res(1) if rng == "10y" else self._res(400))
            self.assertGreaterEqual(len(ts.history("CC=F")["bars"]), 400)  # rescued from the full history (plus today's live bar)
            calls.clear()
            ts.yahoo_chart = lambda sym, rng, iv: calls.append(rng) or self._res(1)
            with self.assertRaises(ts.Upstream):
                ts.history("KC=F")
            with self.assertRaises(ts.Upstream):
                ts.history("KC=F")
            self.assertEqual(calls, ["10y", "max"])  # the second request didn't go to Yahoo at all
        finally:
            ts.yahoo_chart, ts.CACHE = orig[0], orig[1]
            ts.INCOMPLETE.clear(); ts.INCOMPLETE.update(orig[2])


class ReleaseWatch(unittest.TestCase):
    def test_checks_after_releases(self):
        ev = [{"date": "2027-01-13", "time": "08:30", "kind": "CPI"}, {"date": "2027-01-27", "time": "14:00", "kind": "FOMC"}]
        at = lambda hhmm: dt.datetime.fromisoformat(f"2027-01-13T{hhmm}").replace(tzinfo=ts.NY_TZ).astimezone(dt.timezone.utc)
        self.assertEqual(ts.due_releases(ev, at("08:40")), [("2027-01-13", "CPI", 10)])   # 10 minutes after CPI
        self.assertEqual(ts.due_releases(ev, at("09:02")), [("2027-01-13", "CPI", 30)])
        self.assertEqual(ts.due_releases(ev, at("09:31")), [("2027-01-13", "CPI", 60)])
        self.assertEqual(ts.due_releases(ev, at("08:50")), [])                            # between checks
        self.assertEqual(ts.due_releases(ev, at("08:41"), {("2027-01-13", "CPI", 10)}), [])  # already done
        self.assertEqual(ts.due_releases(ev, at("08:29")), [])                            # before the release


class QuietServerErrors(unittest.TestCase):
    def test_client_hangups_are_silent_other_errors_are_not(self):
        import io, contextlib
        srv = ts.QuietServer.__new__(ts.QuietServer)  # handle_error only; no socket needed
        for exc, loud in [(ConnectionResetError(54, "Connection reset by peer"), False), (BrokenPipeError(), False), (ValueError("real bug"), True)]:
            buf = io.StringIO()
            try:
                raise exc
            except Exception:
                with contextlib.redirect_stderr(buf):
                    ts.QuietServer.handle_error(srv, None, ("127.0.0.1", 1))
            self.assertEqual(bool(buf.getvalue()), loud, type(exc).__name__)


class CacheBehaviour(unittest.TestCase):
    def test_stale_copy_served_when_source_fails(self):
        c = ts.Cache(Path(tempfile.mkdtemp()))
        self.assertEqual(c.get(("k",), 0, lambda: {"x": 1}), {"x": 1})

        def boom():
            raise ts.Upstream("down")
        v = c.get(("k",), 0, boom)
        self.assertEqual(v["x"], 1)
        self.assertTrue(v["stale"])

    def test_not_found_is_not_masked(self):
        c = ts.Cache(Path(tempfile.mkdtemp()))

        def nf():
            raise ts.NotFound("nope")
        with self.assertRaises(ts.NotFound):
            c.get(("z",), 60, nf)


R = lambda v: {"raw": v, "fmt": str(v)}


class QuoteSummaryParsing(unittest.TestCase):
    def test_unraw(self):
        self.assertEqual(ts.unraw({"a": R(1.5), "b": {}, "c": [R(2)], "d": "x"}), {"a": 1.5, "b": None, "c": [2], "d": "x"})

    def test_fund(self):
        res = {
            "quoteType": {"quoteType": "ETF"}, "price": {"regularMarketPrice": R(101.0), "longName": "Test ETF"},
            "summaryDetail": {"navPrice": R(100.0), "yield": R(0.012), "totalAssets": R(5e11)},
            "defaultKeyStatistics": {"fundInceptionDate": R(727660800), "beta3Year": R(1.0)},
            "fundProfile": {"family": "Fam", "categoryName": "Large Blend", "legalType": "Exchange Traded Fund",
                            "feesExpensesInvestment": {"annualReportExpenseRatio": R(0.0003), "annualHoldingsTurnover": R(0.02)}},
            "topHoldings": {"stockPosition": R(0.99), "cashPosition": R(0.01),
                            "holdings": [{"symbol": "AAPL", "holdingName": "Apple", "holdingPercent": R(0.07)}],
                            "sectorWeightings": [{"technology": R(0.3)}, {"realestate": R(0.02)}],
                            "equityHoldings": {"priceToEarnings": R(25.0)}, "bondRatings": [{"aaa": R(0.5)}]},
            "fundPerformance": {"trailingReturns": {"asOfDate": R(1700000000), "oneYear": R(0.2), "fiveYear": R(0.14)},
                                "trailingReturnsCat": {"oneYear": R(0.18)},
                                "annualTotalReturns": {"returns": [{"year": "2024", "annualValue": R(0.25)}, {"year": "2023", "annualValue": R(0.26)}],
                                                       "returnsCat": [{"year": "2024", "annualValue": R(0.21)}]},
                                "riskOverviewStatistics": {"riskStatistics": [{"year": "5y", "alpha": R(-0.03), "beta": R(1.0), "stdDev": R(17.6)}],
                                                           "riskStatisticsCat": [{"year": "5y", "stdDev": R(18.0)}]}},
        }
        p = ts.parse_summary(res, "TST")
        f = p["fund"]
        self.assertEqual(p["kind"], "ETF")
        self.assertEqual(f["inception"], "1993-01-22")
        self.assertAlmostEqual(f["expense"], 0.0003)
        self.assertAlmostEqual(f["premium"], 0.01)
        self.assertEqual(f["sectors"][0], {"k": "Technology", "w": 0.3})
        self.assertEqual([a["year"] for a in f["annual"]], [2023, 2024])
        self.assertEqual(f["annual"][1]["cat"], 0.21)
        self.assertEqual(f["trailing"]["1Y"], 0.2)
        self.assertEqual(f["trailingCat"]["1Y"], 0.18)
        self.assertEqual(f["risk"][0]["cat"]["stdDev"], 18.0)
        self.assertEqual(f["bond"]["ratings"][0]["k"], "AAA")

    def test_equity(self):
        res = {
            "quoteType": {"quoteType": "EQUITY"},
            "financialData": {"recommendationMean": R(1.9), "recommendationKey": "buy", "numberOfAnalystOpinions": R(40),
                              "targetMeanPrice": R(250.0), "targetHighPrice": R(300.0), "targetLowPrice": R(180.0), "currentPrice": R(220.0)},
            "recommendationTrend": {"trend": [{"period": "0m", "strongBuy": 10, "buy": 20, "hold": 8, "sell": 1, "strongSell": 1}]},
            "upgradeDowngradeHistory": {"history": [
                {"epochGradeDate": 1700000000, "firm": "A", "toGrade": "Buy", "fromGrade": "Hold", "action": "up", "currentPriceTarget": 260, "priorPriceTarget": 230},
                {"epochGradeDate": 1710000000, "firm": "B", "toGrade": "Hold", "fromGrade": "Hold", "action": "main"}]},
            "earningsTrend": {"trend": [{"period": "0q", "endDate": "2026-12-31", "earningsEstimate": {"avg": R(1.5), "numberOfAnalysts": R(30)},
                                         "revenueEstimate": {"avg": R(1e11)}, "epsTrend": {"current": R(1.5), "90daysAgo": R(1.4)},
                                         "epsRevisions": {"upLast30days": R(5), "downLast7Days": R(1)}}]},
            "earningsHistory": {"history": [{"quarter": R(1727654400), "epsActual": R(1.2), "epsEstimate": R(1.1), "surprisePercent": R(0.09)}]},
            "calendarEvents": {"earnings": {"earningsDate": [R(1769990400)]}, "exDividendDate": R(1765000000)},
            "majorHoldersBreakdown": {"insidersPercentHeld": R(0.02), "institutionsPercentHeld": R(0.6), "institutionsCount": R(5000)},
            "institutionOwnership": {"ownershipList": [{"organization": "Big Co", "pctHeld": R(0.08), "position": R(1e9), "reportDate": R(1727654400)}]},
            "defaultKeyStatistics": {"shortPercentOfFloat": R(0.01), "forwardEps": R(7.0)},
        }
        p = ts.parse_summary(res, "TST")
        a, e, h = p["analyst"], p["estimates"], p["holders"]
        self.assertNotIn("fund", p)
        self.assertEqual(a["n"], 40)
        self.assertEqual(a["actions"][0]["firm"], "B")  # newest first
        self.assertEqual(a["actions"][1]["pt"], 260)
        self.assertEqual(a["trend"][0]["sb"], 10)
        self.assertEqual(e["periods"][0]["eps"]["avg"], 1.5)
        self.assertEqual(e["periods"][0]["revisions"]["down7"], 1)
        self.assertEqual(e["next"]["earnings"], ["2026-02-02"])
        self.assertEqual(e["history"][0]["surprise"], 0.09)
        self.assertEqual(h["inst"][0]["name"], "Big Co")
        self.assertEqual(p["stats"]["shortFloat"], 0.01)

    def test_qx(self):
        j = {"quoteResponse": {"result": [{"symbol": "VOO", "netAssets": 7e11, "netExpenseRatio": 0.03, "firstTradeDateMilliseconds": 1283265000000}]}}
        q = ts.parse_qx(j)["VOO"]
        self.assertAlmostEqual(q["netExpenseRatio"], 0.0003)
        self.assertEqual(q["first"], "2010-08-31")

class Robustness(unittest.TestCase):
    def test_ivv_quoted_header_and_bom(self):
        rows = ['"Ticker","Name","Sector","Asset Class","Market Value","Weight (%)","Notional Value"']
        rows += [f'"T{i}","CO {i} INC","Industrials","Equity","1","{1 - i * 0.001:.3f}","1"' for i in range(120)]
        rows += ['"XTSLA","BLK CSH FND TREASURY SL AGENCY","Cash and/or Derivatives","Money Market","1","0.1","1"', '"-","USD CASH","Cash","Cash","1","0.01","1"']
        text = "\ufeffiShares Core S&P 500 ETF\nFund Holdings as of,\"Dec 12, 2026\"\n\n" + "\n".join(rows)
        as_of, out = ts.parse_ivv(text)
        self.assertEqual(as_of, "2026-12-12")
        self.assertEqual(len(out), 120)
        self.assertEqual(out[0]["sym"], "T0")

    def test_ivv_html_is_reported(self):
        with self.assertRaises(ts.Upstream):
            ts.parse_ivv("<!DOCTYPE html><html>blocked</html>")

    def test_full_history_requests_by_date(self):
        seen = []
        orig = ts.get_json
        ts.get_json = lambda url, *a, **k: seen.append(url) or {"chart": {"result": [{"meta": {}, "timestamp": []}]}}
        try:
            ts.yahoo_chart("SPY", "max", "1d")
            ts.yahoo_chart("SPY", "10y", "1d")
        finally:
            ts.get_json = orig
        self.assertIn("period1=0", seen[0])
        self.assertNotIn("range=max", seen[0])
        self.assertIn("range=10y", seen[1])

    def test_sec_identity_from_git(self):
        orig_git, orig_ua, orig_cfg = ts._git, ts.SEC_UA, ts.CONFIG_FILE
        ts.SEC_UA, ts.CONFIG_FILE = "", Path(tempfile.mkdtemp()) / "config.json"
        ts._git = lambda k: {"user.name": "Jane Doe", "user.email": "jane@example.com"}[k]
        try:
            self.assertEqual(ts.resolve_sec_ua(interactive=False), "git config")
            self.assertEqual(ts.SEC_UA, "Jane Doe jane@example.com")
        finally:
            ts._git, ts.SEC_UA, ts.CONFIG_FILE = orig_git, orig_ua, orig_cfg


def make_xlsx(rows):
    """Minimal .xlsx with shared strings (text) and numeric cells, like State Street's file."""
    import zipfile
    strings, sheet = [], []
    for ri, row in enumerate(rows, 1):
        cells = []
        for ci, v in enumerate(row):
            ref = chr(65 + ci) + str(ri)
            if isinstance(v, (int, float)):
                cells.append(f'<c r="{ref}"><v>{v}</v></c>')
            else:
                strings.append(v)
                cells.append(f'<c r="{ref}" t="s"><v>{len(strings) - 1}</v></c>')
        sheet.append(f'<row r="{ri}">{"".join(cells)}</row>')
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    esc = lambda x: x.replace("&", "&amp;").replace("<", "&lt;")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("xl/sharedStrings.xml", f'<sst {ns}>' + "".join(f"<si><t>{esc(x)}</t></si>" for x in strings) + "</sst>")
        z.writestr("xl/worksheets/sheet1.xml", f'<worksheet {ns}><sheetData>' + "".join(sheet) + "</sheetData></worksheet>")
    return buf.getvalue()


import io  # noqa: E402


class UniverseSources(unittest.TestCase):
    def test_spy_xlsx(self):
        rows = [["Fund Name:", "SPDR® S&P 500® ETF Trust"], ["Ticker Symbol:", "SPY"], ["Holdings:", "As of 12-Dec-2026"], [],
                ["Name", "Ticker", "Identifier", "SEDOL", "Weight", "Sector", "Shares Held", "Local Currency"],
                ["NVIDIA CORP", "NVDA", "67066G104", "2379504", 7.9, "Information Technology", 1, "USD"],
                ["ALPHABET INC CL A", "GOOGL", "x", "x", 3.1, "Communication Services", 1, "USD"],
                ["ALPHABET INC CL C", "GOOG", "x", "x", 2.5, "Communication Services", 1, "USD"],
                ["BERKSHIRE HATHAWAY INC CL B", "BRK.B", "x", "x", 1.6, "Financials", 1, "USD"]]
        rows += [[f"COMPANY {i} INC", f"C{i}", "x", "x", 0.1, "Industrials", 1, "USD"] for i in range(110)]
        rows += [["US DOLLAR", "CASH_USD", "", "", 0.05, "", 1, "USD"], ["Past performance is no guarantee…"]]
        as_of, out = ts.parse_spy_xlsx(make_xlsx(rows))
        self.assertEqual(as_of, "2026-12-12")
        self.assertEqual([o["sym"] for o in out[:3]], ["NVDA", "GOOGL", "BRK-B"])
        self.assertAlmostEqual(out[1]["weight"], 5.6)
        self.assertEqual(out[1]["name"], "Alphabet Inc")
        self.assertEqual(out[1]["sector"], "Communication Services")
        self.assertEqual(len(out), 113)

    def test_wiki_table(self):
        row = lambda t, n, s: f'<tr><td><a href="x">{t}</a></td><td><a>{n}</a></td><td>{s}</td><td>Sub</td></tr>'
        page = '<table class="wikitable" id="constituents"><tbody><tr><th>Symbol</th></tr>' + \
            "".join(row(f"T{i}", f"Co {i} &amp; Sons", "Industrials") for i in range(450)) + row("BRK.B", "Berkshire", "Financials") + "</tbody></table>"
        out = ts.parse_wiki_constituents(page)
        self.assertEqual(out[0], ("T0", "Co 0 & Sons", "Industrials"))
        self.assertEqual(out[-1][0], "BRK.B")

    def test_peers_same_sub_industry_then_sector(self):
        orig = (ts.universe, ts.sub_industries, ts.CACHE)
        ts.CACHE = ts.Cache(Path(tempfile.mkdtemp()))
        hold = [{"sym": "NVDA", "weight": 7, "sector": "Information Technology"}, {"sym": "AAPL", "weight": 6, "sector": "Information Technology"},
                {"sym": "AVGO", "weight": 2, "sector": "Information Technology"}, {"sym": "AMD", "weight": 0.5, "sector": "Information Technology"},
                {"sym": "XOM", "weight": 1, "sector": "Energy"}, {"sym": "CVX", "weight": 0.7, "sector": "Energy"}]
        ts.universe = lambda: {"holdings": hold}
        orig_sim = ts.yahoo_similar
        ts.yahoo_similar = lambda sym, limit=4: ["TSLA", "TSM", "ASML"] if sym == "NVDA" else []
        hold.append({"sym": "TSLA", "weight": 2.5, "sector": "Consumer Discretionary"})
        ts.sub_industries = lambda: {"NVDA": "Semiconductors", "AVGO": "Semiconductors", "AMD": "Semiconductors", "AAPL": "Technology Hardware",
                                     "XOM": "Integrated Oil & Gas", "CVX": "Integrated Oil & Gas"}
        try:
            n = ts.peers("NVDA")
            self.assertEqual([p["sym"] for p in n["peers"]], ["AVGO", "AMD", "TSM", "ASML"])  # its industry, closest in size, then Yahoo's similar (outside the index too); TSLA (another sector) left out
            self.assertEqual(n["sectorEtf"], "XLK")
            x = ts.peers("XOM")
            self.assertEqual([p["sym"] for p in x["peers"]], ["CVX"])  # one in the sub-industry; no other energy names to widen to
            self.assertEqual(x["sectorEtf"], "XLE")
        finally:
            ts.universe, ts.sub_industries, ts.CACHE = orig
            ts.yahoo_similar = orig_sim

    def test_wiki_sub_industry_column(self):
        row = lambda t: f'<tr><td>{t}</td><td>Co</td><td>Information Technology</td><td>Semiconductors</td></tr>'
        page = '<table id="constituents"><tr><th>x</th></tr>' + "".join(row(f"T{i}") for i in range(410)) + "</table>"
        self.assertEqual(ts.parse_wiki_constituents(page, with_sub=True)[0], ("T0", "Co", "Information Technology", "Semiconductors"))

    def test_fallback_order(self):
        calls = []
        def boom(name):
            def f():
                calls.append(name)
                raise ts.Upstream(name + " down")
            return f
        orig = (ts.universe_spy, ts.universe_ivv, ts.universe_wiki, ts.CACHE)
        ts.universe_spy, ts.universe_ivv = boom("spy"), boom("ivv")
        ts.universe_wiki = lambda: {"asOf": None, "source": "wiki", "holdings": [{"sym": "A", "sector": "Energy"}]}
        ts.CACHE = ts.Cache(Path(tempfile.mkdtemp()))
        try:
            self.assertEqual(ts.universe()["source"], "wiki")
            self.assertEqual(calls, ["spy", "ivv"])
        finally:
            ts.universe_spy, ts.universe_ivv, ts.universe_wiki, ts.CACHE = orig


class FredFallback(unittest.TestCase):
    def setUp(self):
        self.orig = (ts.http_get, ts.curl_get, ts.CACHE)
        ts.CACHE = ts.Cache(Path(tempfile.mkdtemp()))
        ts._FRED["curl"] = False

    def tearDown(self):
        ts.http_get, ts.curl_get, ts.CACHE = self.orig
        ts._FRED["curl"] = False

    def test_grouped_by_frequency(self):
        urls = []
        def curl(url, *a, **k):
            urls.append(urllib.parse.unquote(url))
            ids = re.search(r"id=([A-Z0-9,]+)", urllib.parse.unquote(url)).group(1).split(",")
            return ("observation_date," + ",".join(ids) + "\n2025-10-01," + ",".join("1" for _ in ids) + "\n").encode()
        ts.http_get, ts.curl_get = (lambda *a, **k: (_ for _ in ()).throw(ts.Upstream("x"))), curl
        out = ts.fred(["DFF", "T10Y2Y", "UNRATE", "CPIAUCSL", "A191RL1Q225SBEA", "NEWID"])
        self.assertEqual(len(out["series"]), 6)
        got = sorted(re.search(r"id=([A-Z0-9,]+)", u).group(1) for u in urls)
        # the first group settles Python vs curl; once on curl, the rest go one series per request
        # (FRED builds multi-series files slowly), in parallel
        self.assertEqual(got, ["A191RL1Q225SBEA", "CPIAUCSL", "DFF,T10Y2Y", "NEWID", "UNRATE"])

    def test_carriage_return_line_endings(self):
        for nl in ("\r", "\r\n"):
            text = "\ufeff" + nl.join(["observation_date,DFF,UNRATE", "2025-10-01,4.1,4.4", "2025-11-01,4.0,4.5", ""])
            out = ts.parse_fred_multi(text)
            self.assertEqual(out["UNRATE"][1], [4.4, 4.5])
            self.assertEqual(out["DFF"][1], [4.1, 4.0])
            one = nl.join(["observation_date,DFF", "2025-10-01,4.1", "2025-11-01,4.0", ""])
            self.assertEqual(ts.parse_fred_csv(one)[1], [4.1, 4.0])

    def test_multi_csv(self):
        text = "observation_date,DFF,UNRATE\n2025-10-01,4.1,4.4\n2025-10-02,4.1,\n2025-11-01,.,4.5\n"
        out = ts.parse_fred_multi(text)
        self.assertEqual(out["DFF"], (["2025-10-01", "2025-10-02"], [4.1, 4.1]))
        self.assertEqual(out["UNRATE"], (["2025-10-01", "2025-11-01"], [4.4, 4.5]))

    def test_python_refused_then_curl_combined(self):
        calls = []
        def refused(url, *a, **k):
            calls.append("py")
            raise ts.Upstream("fred.stlouisfed.org: Remote end closed connection without response")
        def curl(url, *a, **k):
            calls.append("curl")
            return b"observation_date,DFF,UNRATE\n2025-10-01,4.1,4.4\n"
        ts.http_get, ts.curl_get = refused, curl
        out = ts.fred(["DFF", "UNRATE"])
        self.assertEqual(sorted(out["series"]), ["DFF", "UNRATE"])
        self.assertEqual(calls, ["py", "curl", "curl"])  # daily and monthly groups; Python tried only once
        self.assertTrue(ts._FRED["curl"])

    def test_curl_variants_tried_in_order_and_remembered(self):
        tried = []
        def refused(url, *a, **k):
            raise ts.Upstream("timed out")
        def curl(url, headers=None, timeout=25, http1=False, ua=ts.UA):
            tried.append((http1, ua is None))
            if http1 and ua is not None:  # only "HTTP/1.1, browser identity" works
                return b"observation_date,DFF\n2025-10-01,4.1\n"
            raise ts.Upstream("curl: (92) HTTP/2 stream 1 was not closed cleanly")
        ts.http_get, ts.curl_get = refused, curl
        ts._FRED["variant"] = None
        self.assertIn("DFF", ts.fred(["DFF"])["series"])
        self.assertEqual(tried, [(True, True), (True, False)])
        self.assertEqual(ts._FRED["variant"], "HTTP/1.1, browser identity")
        tried.clear()
        ts.CACHE = ts.Cache(Path(tempfile.mkdtemp()))
        ts.fred(["DFF"])
        self.assertEqual(tried, [(True, False)])  # the working variant goes first next time
        ts._FRED["variant"] = None

    def test_fully_blocked_fails_fast(self):
        calls = []
        def refused(url, *a, **k):
            calls.append(url)
            raise ts.Upstream("reset")
        ts.http_get, ts.curl_get = refused, refused
        with self.assertRaises(ts.Upstream) as cm:
            ts.fred(["DFF", "UNRATE", "CPIAUCSL"])
        self.assertIn("refusing connections", str(cm.exception))
        # Python, each curl variant, then Python once more as the last resort; no per-series retries
        self.assertEqual(len(calls), 2 + len(ts.CURL_VARIANTS))

    def test_missing_series_fetched_one_at_a_time(self):
        def fake(url, *a, **k):
            if "id=CPIAUCSL%2CUNRATE" in url or "id=CPIAUCSL,UNRATE" in url:
                return b"observation_date,CPIAUCSL\n2025-10-01,4.1\n"
            if "fredgraph" in url:
                raise ts.Upstream("timed out")
            if "downloaddata" in url:
                return b"<!DOCTYPE html><html></html>"
            return b"Title: Unemployment Rate\n\nDATE        VALUE\n2025-10-01   4.4\n2025-11-01   4.5\n"
        ts.http_get = fake
        ts.curl_get = fake
        out = ts.fred(["CPIAUCSL", "UNRATE"])
        self.assertEqual(out["series"]["UNRATE"]["values"], [4.4, 4.5])
        self.assertEqual(out["series"]["CPIAUCSL"]["values"], [4.1])



class YahooSessionFetch(unittest.TestCase):
    def test_get_json_adds_crumb(self):
        ys, seen = ts.YahooSession(), []
        ys.get_crumb = lambda force=False: "abc"
        ys._open = lambda url, timeout=20, body=None: (seen.append(url), b'{"ok": 1}')[1]
        self.assertEqual(ys.get_json("https://query2.finance.yahoo.com/v7/finance/quote?symbols=SPY"), {"ok": 1})
        self.assertTrue(seen[0].endswith("&crumb=abc"))



class ETFAssets(unittest.TestCase):
    def test_parse_etfdb_thousands(self):
        row = lambda t, n, a, v: f'<tr><td><a href="/etf/{t}/">{t}</a></td><td>{n}</td><td>${a}</td><td>{v}</td></tr>'
        page = "<table><thead><tr><th>Symbol</th></tr></thead><tbody>" + row("VOO", "Vanguard S&amp;P 500 ETF", "1,050,180,000.00", "8,943,491") + \
            row("IEMG", "iShares Core MSCI Emerging Markets ETF", "137,963,000.00", "14,437,169") + \
            "".join(row(f"E{chr(65 + i)}", "x", "20,000,000.00", "1") for i in range(26)) + row("VWO", "Vanguard FTSE EM", "111,812,000.00", "1") + "</tbody></table>"
        aum = ts.parse_etfdb(page)
        self.assertAlmostEqual(aum["VOO"], 1.05018e12)
        self.assertGreater(aum["IEMG"], aum["VWO"])

    def test_too_few_rows(self):
        with self.assertRaises(ts.Upstream):
            ts.parse_etfdb("<html>Access denied</html>")

if __name__ == "__main__":
    unittest.main()


class IntradayHistory(unittest.TestCase):
    def setUp(self):
        self._yc, self._tb = ts.yahoo_chart, ts.to_bars
        ts.CACHE.mem.clear() if hasattr(ts.CACHE, "mem") else None

    def tearDown(self):
        ts.yahoo_chart, ts.to_bars = self._yc, self._tb

    def _run(self, hist, latest, sym):
        ts.yahoo_chart = lambda s, rng, iv: rng
        ts.to_bars = lambda res, intra=False: list(hist if res.endswith("d") and res != "1d" else latest)
        return ts.intraday(sym, "1D")["bars"]

    def test_merges_fresh_session_into_history(self):
        b = lambda t, c: {"t": t, "o": c, "h": c, "l": c, "c": c, "v": 1}
        hist = [b("2026-12-10 09:30", 1), b("2026-12-10 09:35", 2), b("2026-12-11 09:30", 3), b("2026-12-11 09:35", 4)]
        latest = [b("2026-12-11 09:30", 30), b("2026-12-11 09:35", 40), b("2026-12-11 09:40", 50)]
        bars = self._run(hist, latest, "MERGE")
        self.assertEqual([x["c"] for x in bars], [1, 2, 30, 40, 50])

    def test_drops_lone_placeholder_bar_before_the_open(self):
        b = lambda t, c: {"t": t, "o": c, "h": c, "l": c, "c": c, "v": 1}
        hist = [b("2026-12-10 09:30", 1), b("2026-12-10 09:35", 2)]
        latest = [b("2026-12-11 09:30", 9)]
        bars = self._run(hist, latest, "LONE")
        self.assertEqual([x["t"][:10] for x in bars], ["2026-12-10", "2026-12-10"])


class EarningsAndScreener(unittest.TestCase):
    def test_timing_from_acceptance_time(self):
        self.assertEqual(ts._earn_timing("2026-10-30T16:31:12.000Z"), "AMC")
        self.assertEqual(ts._earn_timing("2026-10-30T07:02:00.000Z"), "BMO")
        self.assertEqual(ts._earn_timing("2026-10-30T11:00:00.000Z"), "DMH")
        self.assertIsNone(ts._earn_timing(""))

    def test_earnings_dates_use_item_202_and_acceptance_date(self):
        sub = {"filings": {"recent": {
            "form": ["8-K", "8-K", "10-Q", "8-K", "8-K"],
            "filingDate": ["2026-10-31", "2026-09-01", "2026-11-01", "2026-07-30", "2026-07-30"],
            "items": ["2.02,9.01", "5.02", "", "2.02", "2.02,7.01"],
            "acceptanceDateTime": ["2026-10-30T17:45:00.000Z", "2026-09-01T08:00:00.000Z", "", "2026-07-30T16:30:00.000Z", "2026-07-30T16:40:00.000Z"]}}}
        ev = ts.earnings_dates(sub)
        self.assertEqual([e["date"] for e in ev], ["2026-07-30", "2026-10-30"])  # filed after 5:30 pm -> acceptance date kept
        self.assertEqual(ev[1]["time"], "AMC")

    def test_earnings_dates_read_older_filing_pages(self):
        cols = lambda d, acc: {"form": ["8-K", "424B2"], "filingDate": [d, d], "items": ["2.02,9.01", ""], "acceptanceDateTime": [acc, acc]}
        sub = {"filings": {"recent": cols("2026-10-15", "2026-10-15T07:30:00.000Z"),
                           "files": [{"name": "CIK0000000001-submissions-002.json", "filingTo": "2024-12-31"},
                                     {"name": "CIK0000000001-submissions-001.json", "filingTo": "2026-01-31"}]}}
        pages = {"CIK0000000001-submissions-001.json": cols("2025-10-14", "2025-10-14T07:30:00.000Z"),
                 "CIK0000000001-submissions-002.json": cols("2024-10-15", "")}
        seen, orig = [], (ts.get_json, ts.CACHE)
        ts.CACHE = ts.Cache(Path(tempfile.mkdtemp()))
        ts.get_json = lambda url, *a, **k: seen.append(url.rsplit("/", 1)[1]) or pages[url.rsplit("/", 1)[1]]
        try:
            ev = ts.earnings_dates(sub)
        finally:
            ts.get_json, ts.CACHE = orig
        self.assertEqual([e["date"] for e in ev], ["2024-10-15", "2025-10-14", "2026-10-15"])
        self.assertEqual(seen, ["CIK0000000001-submissions-001.json", "CIK0000000001-submissions-002.json"])  # newest page first
        self.assertEqual(ev[1]["time"], "BMO")

    def test_article_excerpt_takes_opening_paragraphs_only(self):
        body = " ".join(["word"] * 50)
        page = ("<html><nav><p>Sign in to read more of our coverage today, it is free and easy</p></nav>"
                "<p>Outside the article: this related-links paragraph should be ignored entirely by the reader.</p>"
                "<article><p>Short.</p>"
                f"<p>Shares rose sharply on Thursday after the company reported results. {body}</p>"
                f"<p>Second paragraph with more detail about guidance and margins. {body}</p>"
                f"<p>Third paragraph that should be cut short because the excerpt is full. {body}</p>"
                "<p>Subscribe to our newsletter for more stories like this one every single day.</p></article></html>")
        ex = ts.article_excerpt(page)
        self.assertTrue(ex[0].startswith("Shares rose sharply"))
        self.assertLessEqual(sum(len(p.split()) for p in ex), int(ts.EXCERPT_WORDS * 1.4) + 2)
        self.assertFalse(any("Subscribe" in p or "related-links" in p for p in ex))

    def test_article_only_for_feed_links(self):
        with self.assertRaises(ValueError):
            ts.article("http://169.254.169.254/latest/meta-data/")

    def test_eps_matched_to_first_release_after_quarter_end(self):
        ev = [{"date": "2026-07-30"}, {"date": "2026-10-30"}]
        ts.attach_eps(ev, [{"date": "2026-09-30", "actual": 1.2, "est": 1.1, "surprise": 0.09}, {"date": "2025-03-31", "actual": 1, "est": 1}])
        self.assertNotIn("eps", ev[0])
        self.assertEqual((ev[1]["eps"], ev[1]["quarter"]), (1.2, "2026-09-30"))

    def test_screen_merges_quotes_with_cached_fundamentals_and_starts_job(self):
        saved = (ts.universe, ts.screen_quotes, ts._screen_job)
        started = []
        try:
            ts.universe = lambda: {"holdings": [{"sym": "AAA", "name": "A", "sector": "Tech", "weight": 2}, {"sym": "BBB", "name": "B", "sector": "Energy", "weight": 1}], "source": "test"}
            ts.screen_quotes = lambda syms: {"AAA": {"px": 10, "pe": 20}, "BBB": {"px": 5}}
            ts._screen_job = lambda syms: started.append(syms)
            ts.CACHE.mem[("fd", "AAA")] = (time.time(), {"tgt": 12, "om": 0.3})
            ts._SCR["running"] = False
            out = ts.screen()
            for _ in range(50):
                if started:
                    break
                time.sleep(0.01)
            rows = {r["sym"]: r for r in out["rows"]}
            self.assertEqual((rows["AAA"]["pe"], rows["AAA"]["tgt"]), (20, 12))
            self.assertNotIn("tgt", rows["BBB"])
            self.assertEqual((out["done"], out["total"]), (1, 2))
            self.assertEqual(started, [["BBB"]])
        finally:
            ts.universe, ts.screen_quotes, ts._screen_job = saved
            ts._SCR["running"] = False
            ts.CACHE.mem.pop(("fd", "AAA"), None)


class SectorFill(unittest.TestCase):
    def test_fills_blank_or_dash_sectors_from_another_source(self):
        saved = ts.sector_maps
        try:
            ts.sector_maps = lambda: iter([("test", {"AAA": "Energy", "BRK-B": "Financials"})])
            u = {"holdings": [{"sym": "AAA", "sector": "-"}, {"sym": "BRK-B", "sector": ""}, {"sym": "CCC", "sector": "-"}]}
            ts.fill_sectors(u)
            self.assertEqual([h["sector"] for h in u["holdings"]], ["Energy", "Financials", ""])
        finally:
            ts.sector_maps = saved

    def test_leaves_complete_sectors_alone(self):
        u = {"holdings": [{"sym": f"S{i}", "sector": "Energy"} for i in range(10)]}
        self.assertIs(ts.fill_sectors(u), u)
