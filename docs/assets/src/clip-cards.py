"""Draw the headlines and the two full cards of clip-cards.html as PNG files at twice the size, for clip.py:
python clip-cards.py <work folder>"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

here, work = Path(__file__).parent, Path(sys.argv[1])
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1000, "height": 2400}, device_scale_factor=2)
    page.goto((here / "clip-cards.html").as_uri(), wait_until="networkidle")
    page.evaluate("() => document.fonts.ready")
    for name in ("h1", "h2", "h3", "h4", "x2", "x3", "turn", "end"):
        page.query_selector("#" + name).screenshot(path=str(work / f"card-{name}.png"), omit_background=True)
    widths = page.evaluate("() => [...document.querySelectorAll('.head h1')].map(h => Math.round(h.getBoundingClientRect().width))")
    b.close()
print("headline widths", widths)
