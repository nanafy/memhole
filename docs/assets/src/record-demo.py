"""Record a GIF of the landing page: the search bar types a question and the old chat comes back.

Run: python docs/assets/src/record-demo.py <out.gif> [url]    (needs playwright, and ffmpeg on the PATH)
The page's scene follows the scroll position, so each frame is one scroll step and the clip is the same on every run.
"""
import subprocess
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

if len(sys.argv) < 2:
    raise SystemExit("usage: python record-demo.py <out.gif> [url]")
OUT = Path(sys.argv[1])
URL = sys.argv[2] if len(sys.argv) > 2 else "https://memhole.dev/"
VIEW = {"width": 1200, "height": 620}
# Where the clip starts and ends, as a share of the page's scroll length, and how the frames are spread.
START, END, FRAMES, FPS, HOLD = 0.094, 0.218, 100, 12, 26

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    browser = p.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport=VIEW)
    page.goto(URL, wait_until="networkidle")
    page.wait_for_timeout(2500)
    span = page.evaluate("document.documentElement.scrollHeight - innerHeight")
    page.evaluate("y => scrollTo(0, y)", span * START)
    page.wait_for_timeout(1500)
    n = 0
    for k in range(FRAMES):
        page.evaluate("y => scrollTo(0, y)", span * (START + (END - START) * k / (FRAMES - 1)))
        page.wait_for_timeout(90)
        # The last frame stays on screen for a moment so the answer can be read.
        for _ in range(HOLD if k == FRAMES - 1 else 1):
            page.screenshot(path=f"{tmp}/f{n:04d}.png")
            n += 1
    browser.close()
    flt = "scale=760:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", f"{tmp}/f%04d.png", "-filter_complex", flt, str(OUT)], check=True)
    print(OUT.name, OUT.stat().st_size // 1024, "KB", n, "frames")
