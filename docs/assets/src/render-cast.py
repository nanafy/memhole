"""Draw an asciinema v2 cast in xterm.js, frame by frame, and save a GIF or an MP4 plus chosen still frames.
usage: python render-cast.py <in.cast> <out.gif|out.mp4> [--max-gap S] [--fps N] [--stills t1,t2,...] [--speed X]
                             [--from S --to S] [--font PX] [--scale N]
Waits longer than --max-gap seconds are cut to it; --speed scales the rest. Stills are PNGs of the screen at those times.
--redact WORD blacks out a word, such as the user name in a path, at the same width.
--from and --to cut a clip out of the cast, in the cast's own seconds: what was drawn before --from is on the first frame.
--scale 2 draws every frame at twice the pixels, for a cut that zooms in (clip.py).
"""
import argparse, json, subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser()
ap.add_argument("cast"); ap.add_argument("gif")
ap.add_argument("--max-gap", type=float, default=1.0); ap.add_argument("--fps", type=int, default=10)
ap.add_argument("--speed", type=float, default=1.0); ap.add_argument("--stills", default="")
ap.add_argument("--hold", type=float, default=4.0); ap.add_argument("--width", type=int, default=860)
ap.add_argument("--from", dest="start", type=float, default=0.0); ap.add_argument("--to", dest="stop", type=float, default=1e9)
ap.add_argument("--font", type=int, default=14); ap.add_argument("--scale", type=float, default=1)
ap.add_argument("--redact", action="append", default=[], help="a word to black out wherever the screen draws it, kept the same width")
a = ap.parse_args()

lines = Path(a.cast).read_text(encoding="utf-8").splitlines()
head = json.loads(lines[0])
events, clock, prev = [], 0.0, 0.0
tail = ""
def blackout(data):
    # The screen arrives in pieces, so a word can start at the end of one piece and finish in the next. Each piece is
    # read joined to the end of the one before, and every letter of the word that lands in this piece is covered.
    global tail
    joined = (tail + data)
    cover = [False] * len(data)
    low = joined.lower()
    for word in a.redact:
        w = word.lower()
        start = low.find(w)
        while start != -1:
            for j in range(start, start + len(w)):
                if j >= len(tail):
                    cover[j - len(tail)] = True
            start = low.find(w, start + 1)
        # A piece that ends partway into the word, right after a slash or a space: cover that start too, in case the
        # next piece finishes it.
        for k in range(len(w) - 1, 1, -1):
            if low.endswith(w[:k]) and len(joined) - k >= len(tail) and joined[-k - 1:-k] in ("/", "\\", " "):
                for j in range(len(joined) - k, len(joined)):
                    cover[j - len(tail)] = True
                break
    tail = joined[-32:]
    return "".join("█" if c else ch for ch, c in zip(data, cover))
prev = a.start
for l in lines[1:]:
    t, kind, data = json.loads(l)
    data = blackout(data)
    if t > a.stop:
        break
    if t >= a.start:
        clock += min((t - prev) / a.speed, a.max_gap)
        prev = t
    events.append((clock, data))
end = clock + a.hold
stills = [float(s) for s in a.stills.split(",") if s]

PAGE = """<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css">
<script src="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js"></script>
<style>body{margin:0;background:#0B0C0F} #t{padding:16px 20px;display:inline-block}</style></head>
<body><div id="t"></div></body></html>"""

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    f = Path(tmp) / "t.html"; f.write_text(PAGE, encoding="utf-8")
    b = p.chromium.launch(); page = b.new_page(viewport={"width": 2400, "height": 1600}, device_scale_factor=a.scale)
    page.goto(f.as_uri(), wait_until="networkidle")
    page.evaluate(f"""() => {{
      window.term = new Terminal({{cols: {head['width']}, rows: {head['height']}, fontFamily: 'Consolas, "Cascadia Mono", monospace',
        fontSize: {a.font}, lineHeight: 1.1, allowProposedApi: true, theme: {{background: '#0B0C0F', foreground: '#EDE9E2'}}}});
      term.open(document.getElementById('t'));
      window.put = s => new Promise(r => term.write(s, r));
    }}""")
    el = page.query_selector("#t")
    i, n = 0, 0
    frames = int(end * a.fps)
    for k in range(frames + 1):
        now = k / a.fps
        chunk = ""
        while i < len(events) and events[i][0] <= now:
            chunk += events[i][1]; i += 1
        if chunk:
            page.evaluate("s => put(s)", chunk)
        page.wait_for_timeout(5)
        # A word the terminal broke across two lines escapes the black-out, so the drawn screen is read back and checked.
        if chunk and a.redact:
            found = page.evaluate("""ws => { const b = term.buffer.active; let s = '';
              for (let y = 0; y < b.length; y++) s += b.getLine(y).translateToString(true);
              return ws.filter(w => s.toLowerCase().includes(w.toLowerCase())); }""", a.redact)
            if found:
                raise SystemExit(f"{found} still shows at {now:.1f}s; not written")
        el.screenshot(path=f"{tmp}/f{n:05d}.png"); n += 1
        for s in stills:
            if abs(now - s) < 0.5 / a.fps:
                el.screenshot(path=str(Path(a.gif).with_name(Path(a.gif).stem + f"-{s:g}.png")))
    el.screenshot(path=str(Path(a.gif).with_name(Path(a.gif).stem + "-last.png")))
    b.close()
    if a.gif.endswith(".mp4"):
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(a.fps), "-i", f"{tmp}/f%05d.png",
                        "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", a.gif], check=True)
        print(Path(a.gif).name, Path(a.gif).stat().st_size // 1024, "KB", n, "frames", f"{end:.1f}s")
        raise SystemExit(0)
    flt = f"scale={a.width}:-1:flags=lanczos,split[x][y];[x]palettegen=max_colors=128:stats_mode=diff[p];[y][p]paletteuse=dither=none:diff_mode=rectangle"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(a.fps), "-i", f"{tmp}/f%05d.png", "-filter_complex", flt, a.gif], check=True)
    print(Path(a.gif).name, Path(a.gif).stat().st_size // 1024, "KB", n, "frames", f"{end:.1f}s")
