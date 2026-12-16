#!/usr/bin/env python3
"""
screener_snapshot.py: download the screener's fundamentals for every S&P 500 company.

    python3 scripts/screener_snapshot.py screener.json

Run once a day by .github/workflows/screener-data.yml, which publishes the file on the repo's
"data" branch. The hosted server reads it there, so the live screener has growth, margins, ROE
and analyst data without downloading 500 companies at every wake-up. Uses the same code as
terminal_server.py (Yahoo Finance quoteSummary, one company at a time, three at once).

Exits with an error, so nothing is published, if less than 60% of companies could be fetched.
"""
import datetime as dt
import json
import os
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.setdefault("MT_HOME", tempfile.mkdtemp(prefix="mt-snapshot-"))
import terminal_server as ts  # noqa: E402

MIN_COVERAGE = 0.6


def fetch(sym):
    try:
        return sym, ts.fd_one(sym), None
    except (ts.NotFound, ts.Upstream) as e:
        return sym, None, str(e)


def main(out_path):
    t0 = time.time()
    u = ts.universe()
    syms = [h["sym"] for h in u.get("holdings") or []]
    if not syms:
        sys.exit("No S&P 500 list available")
    fd, errors = {}, {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for n, (sym, f, err) in enumerate(pool.map(fetch, syms), 1):
            if f is not None:
                fd[sym] = f
            else:
                errors[sym] = err
            if n % 100 == 0:
                ts.log(f"{n}/{len(syms)} companies, {len(fd)} with data")
    cover = len(fd) / len(syms)
    ts.log(f"fundamentals for {len(fd)}/{len(syms)} companies ({cover:.0%}) in {time.time() - t0:.0f}s")
    if errors:
        ts.log("examples of failures: " + "; ".join(f"{k}: {v}" for k, v in list(errors.items())[:5]))
    if cover < MIN_COVERAGE:
        sys.exit(f"Only {cover:.0%} of companies fetched (need {MIN_COVERAGE:.0%}); not publishing")
    snap = {"asOf": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), "count": len(fd),
            "total": len(syms), "fd": fd}
    with open(out_path, "w") as fh:
        json.dump(ts.clean(snap), fh, separators=(",", ":"))
    ts.log(f"wrote {out_path} ({os.path.getsize(out_path) / 1024:.0f} KB)")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "screener.json")
