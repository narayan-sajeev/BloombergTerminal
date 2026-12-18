#!/usr/bin/env python3
"""
Screenshots and a short demo GIF for the README, taken from a running terminal with live data.

Once, set up a virtual environment with Playwright and Pillow:

    python3 -m venv .venv
    source .venv/bin/activate
    python3 -m pip install playwright pillow
    python3 -m playwright install chromium

Then start the server in one window (python3 terminal_server.py) and, in another with the
virtual environment active (source .venv/bin/activate), run:

    python3 scripts/capture_screenshots.py

Writes docs/screenshots/*.png and docs/demo.gif. Pass another address as the first argument to
capture a different server (e.g. the hosted version). Each screen is opened through its shareable
link (#AAPL/GP, #MACRO/BTMM, …), the same way a visitor would.
"""
import sys
import time
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

_arg = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765"
BASE = _arg if _arg.endswith(".html") else _arg.rstrip("/") + "/"
OUT = Path(__file__).resolve().parent.parent / "docs"
SHOTS = OUT / "screenshots"
DESKTOP = {"width": 1600, "height": 900}

SCREENS = [  # (file name, link, extra wait in seconds, caption for the GIF order)
    ("security-chart", "#AAPL/GP", 4),
    ("security-overview", "#MSFT/DES", 5),
    ("markets-movers", "#MKTS/MOST", 5),
    ("markets-earnings", "#MKTS/ERN", 4),
    ("macro-overview", "#MACRO/BTMM", 5),
    ("macro-economy", "#MACRO/ECO", 5),
    ("etf-themes", "#ETF/ALL", 8),
    ("compare-growth", "#COMP/VOO,QQQ,SCHD", 8),
]


def settle(page, extra):
    page.wait_for_selector(".grid, .offline", timeout=120000)
    page.wait_for_timeout(1500)
    # wait until nothing in the workspace says it's loading
    end = time.time() + 60
    while time.time() < end and page.locator(".p-work .empty .blink").count():
        page.wait_for_timeout(500)
    page.wait_for_timeout(extra * 1000)


def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    frames = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport=DESKTOP, device_scale_factor=1)
        page = ctx.new_page()
        page.goto(BASE)
        settle(page, 3)
        if page.locator("text=NO LIVE DATA").count():
            sys.exit("The terminal has no live data (is terminal_server.py running?). Start it and try again.")
        for name, link, extra in SCREENS:
            page.goto(BASE + link)
            settle(page, extra)
            path = SHOTS / f"{name}.png"
            page.screenshot(path=str(path))
            frames.append(Image.open(path).convert("RGB").resize((1200, 675), Image.LANCZOS))
            print("saved", path.relative_to(OUT.parent))
        phone = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        pp = phone.new_page()
        for name, link in [("phone-watchlist", ""), ("phone-chart", "#NVDA/GP")]:
            pp.goto(BASE + link)
            settle(pp, 4)
            if name == "phone-watchlist":
                pp.locator(".mtab").first.click()
                pp.wait_for_timeout(500)
            path = SHOTS / f"{name}.png"
            pp.screenshot(path=str(path))
            print("saved", path.relative_to(OUT.parent))
        browser.close()
    gif = OUT / "demo.gif"
    pal = [f.quantize(colors=128, method=Image.Quantize.MEDIANCUT) for f in frames]
    pal[0].save(gif, save_all=True, append_images=pal[1:], duration=2200, loop=0, optimize=True)
    print("saved", gif.relative_to(OUT.parent), f"({gif.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
