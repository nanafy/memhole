"""Save every .shot in readme-art.html as a PNG in docs/assets, at twice its size, and share.html as site/public/og.png.

Run: python docs/assets/src/render.py    (needs `pip install playwright` and its Chromium)
A shot with data-themes="light dark" gives name-light.png and name-dark.png. The others give name.png.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright

SRC = Path(__file__).parent / "readme-art.html"
OUT = SRC.parent.parent

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1000, "height": 900}, device_scale_factor=2)
    page.goto(SRC.as_uri(), wait_until="networkidle")
    # The page's two fonts come from Google Fonts. A shot taken before they load is in the wrong type.
    page.evaluate("document.fonts.ready")
    loaded = page.evaluate("[...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/['\"]/g, ''))")
    for name in ("Sora", "Fragment Mono"):
        if name not in loaded:
            raise SystemExit(f"font not loaded: {name}")
    for shot in page.query_selector_all(".shot"):
        name = shot.get_attribute("data-shot")
        themes = (shot.get_attribute("data-themes") or "").split()
        for theme in themes or [""]:
            page.evaluate("t => document.documentElement.dataset.theme = t || 'light'", theme)
            target = OUT / (f"{name}-{theme}.png" if theme else f"{name}.png")
            shot.screenshot(path=str(target), omit_background=True)
            print(target.name)
    # A link preview is 1200 by 630 real pixels, so this one is not doubled.
    card = browser.new_page(viewport={"width": 1200, "height": 630})
    card.goto(SRC.with_name("share.html").as_uri(), wait_until="networkidle")
    card.evaluate("document.fonts.ready")
    card.screenshot(path=str(OUT.parent.parent / "site/public/og.png"))
    print("og.png")
    browser.close()
