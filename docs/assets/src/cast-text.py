"""Replay a cast in xterm.js and write what the screen says over time: python cast-text.py <in.cast> <out.json> [--font PX]
The JSON holds the cell size in pixels and, each time the text changes, the cast time and the 40 screen lines."""
import json, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

cast, out = sys.argv[1], sys.argv[2]
font = int(sys.argv[sys.argv.index("--font") + 1]) if "--font" in sys.argv else 26
lines = Path(cast).read_text(encoding="utf-8").splitlines()
head = json.loads(lines[0])
events = [json.loads(l) for l in lines[1:]]
PAGE = """<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css">
<script src="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js"></script>
<style>body{margin:0;background:#0B0C0F} #t{padding:16px 20px;display:inline-block}</style></head>
<body><div id="t"></div></body></html>"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    f = Path(tmp) / "t.html"; f.write_text(PAGE, encoding="utf-8")
    b = p.chromium.launch(); page = b.new_page(viewport={"width": 2400, "height": 1600})
    page.goto(f.as_uri(), wait_until="networkidle")
    page.evaluate(f"""() => {{
      window.term = new Terminal({{cols: {head['width']}, rows: {head['height']}, fontFamily: 'Consolas, "Cascadia Mono", monospace',
        fontSize: {font}, lineHeight: 1.1, allowProposedApi: true}});
      term.open(document.getElementById('t'));
      window.put = s => new Promise(r => term.write(s, r));
      window.read = () => {{ const b = term.buffer.active; const o = [];
        for (let y = 0; y < term.rows; y++) o.push(b.getLine(b.viewportY + y).translateToString(true)); return o; }};
    }}""")
    cell = page.evaluate("() => { const r = document.querySelector('.xterm-screen').getBoundingClientRect(); return [r.width / term.cols, r.height / term.rows, r.left, r.top]; }")
    samples, last = [], None
    for t, kind, data in events:
        page.evaluate("s => put(s)", data)
        now = page.evaluate("() => read()")
        if now != last:
            samples.append([t, now]); last = now
    b.close()
Path(out).write_text(json.dumps({"cell": cell, "end": events[-1][0], "samples": samples}), encoding="utf-8")
print(out, len(samples), "screens", "cell", [round(c, 2) for c in cell], "end", events[-1][0])
