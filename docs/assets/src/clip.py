"""Cut a film from real terminal recordings, as MP4 and GIF: a headline on top, the real screen under it, a camera that
moves in on the proof, and a ring round it.  python clip.py <work folder> <out.mp4> <out.gif>
The work folder holds, for each take the edit below names (the casts stay out of git):
  fr-<take>/%05d.png   render-cast.py <take>.cast <take>.mp4 --fps 12 --max-gap 100 --hold 1 --font 26 --scale 2,
                       then ffmpeg -i <take>.mp4 fr-<take>/%05d.png. No wait is cut, so a frame's time is the cast's.
  <take>.json          cast-text.py <take>.cast <take>.json, the text on screen, which places every ring
  card-*.png           clip-cards.py <work folder>, the headlines and the two full cards
A take's header rows show the plan name and the folder, so no camera below starts above row 5."""
import json, math, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw

work = Path(sys.argv[1])
out_mp4, out_gif = sys.argv[2], sys.argv[3]
W, H, FPS = 1760, 1200, 12
BG, HOT, TEXT = (11, 12, 15), (255, 143, 63), (237, 233, 226)
# The 2x render of a 60 by 40 screen at 26 px: cell size, and where the first cell starts.
CW, CH, X0, Y0, SW, SH = 28.6, 68, 40, 32, 1796, 2784
VX, VY, VW, VH = 0, 164, 1760, 940
ASPECT = VW / VH
STRIP_Y = 1114
SCREENS = {k: json.load(open(work / f"{k}.json", encoding="utf-8"))["samples"][-1][1] for k in ("f3d", "p4", "a1")}
COUNT = {k: len(list((work / f"fr-{k}").glob("*.png"))) for k in SCREENS}
CARDS = {p.stem[5:]: Image.open(p).convert("RGBA") for p in work.glob("card-*.png")}
# Seconds of a take that must never show. f3d prints a shell command with a real path while it works.
BANNED = {"f3d": (10.40, 13.65)}


def Y(row): return Y0 + CH * row
def X(col): return X0 + CW * col


def cam(x, y, w):
    h = w / ASPECT
    x = min(max(0, x), SW - w); y = min(max(0, y), SH - h)
    return (x, y, w, h)


FULL = cam(0, Y(5.7), SW)


def box(take, text, pad=12):
    """The source box round a piece of text on the take's last screen."""
    for r, line in enumerate(SCREENS[take]):
        c = line.find(text)
        if c >= 0:
            return (X(c) - pad, Y(r) + 1, X(c + len(text)) + pad, Y(r + 1) - 1)
    raise SystemExit(f"{take}: '{text}' is not on the last screen")


def rows(take, first, last, c0, c1, pad=12):
    """A source box over whole rows, from the row that holds `first` to the row that holds `last`."""
    a = next(r for r, l in enumerate(SCREENS[take]) if first in l)
    b = next(r for r, l in enumerate(SCREENS[take]) if last in l)
    return (X(c0) - pad, Y(a) + 1, X(c1) + pad, Y(b + 1) - 1)


class Ring:
    def __init__(self, src_box, color=HOT):
        self.box, self.color, self.t0 = src_box, color, None


frames = []


def shot(take, a, b=None, dur=None, speed=1, cams=(FULL, FULL), move=None, head=None, rings=(), badge=None, fade=True):
    """Play source seconds a to b at `speed`, or hold the frame at `a` for `dur` seconds. The camera goes from the
    first rect to the second in `move` seconds (the whole shot when not given). rings is (Ring, delay) pairs."""
    start = len(frames) / FPS
    n = max(1, round(((b - a) / speed if b is not None else dur) * FPS))
    for ring, delay in rings:
        if ring.t0 is None:
            ring.t0 = start + delay
    for i in range(n):
        t = a + (b - a) * i / n if b is not None else a
        u = min(1.0, (i / FPS) / move) if move else (i / (n - 1) if n > 1 else 1.0)
        u = u * u * (3 - 2 * u)
        c = tuple(p + (q - p) * u for p, q in zip(*cams))
        frames.append(dict(take=take, t=t, cam=c, head=head, rings=[r for r, _ in rings], badge=badge, fade=fade))


def card(name, dur):
    for i in range(round(dur * FPS)):
        frames.append(dict(card=name, age=i / FPS))


# ---- the edit ----
# 1. Without memhole: the question, the wait, the real "I can't see past sessions".
shot("f3d", 7.8, dur=0.9, head="h1")
shot("f3d", 7.8, 10.3, speed=2, head="h1", badge="x2")
r1 = Ring(box("f3d", "I couldn't find a database decision"), TEXT)
r2 = Ring(box("f3d", "I can't see past sessions."), TEXT)
push = cam(0, Y(9.0), 1500)
shot("f3d", 13.9, dur=2.4, head="h1", rings=[(r1, 0.5)])
shot("f3d", 13.9, dur=2.8, cams=(FULL, push), move=0.7, head="h1", rings=[(r1, 0), (r2, 0.8)])
card("turn", 1.3)
# 2. With memhole: the same question, the search, the dated answer and the rule in the person's words.
shot("p4", 7.8, dur=0.7, head="h2")
shot("p4", 7.8, 15.3, speed=3, head="h2", badge="x3")
d1 = Ring(box("p4", "SQLite in WAL mode on 2026-09-04"))
d2 = Ring(rows("p4", "Your rule:", "first.\"", 4, 60))
zoom = cam(0, Y(9.0), 1340)
shot("p4", 15.75, dur=0.6, head="h2")
shot("p4", 15.75, dur=2.6, cams=(FULL, zoom), move=0.7, head="h2", rings=[(d1, 0.7)])
shot("p4", 15.75, dur=2.9, cams=(zoom, FULL), move=0.6, head="h2", rings=[(d1, 0), (d2, 0.7)])
# 3. The reply is saved by itself: the footer goes from "mem: indexing" to the mark.
foot = cam(SW - 860, SH, 860)
m = Ring(box("p4", "mem ✓ 20:32", pad=14))
shot("p4", 15.75, dur=0.7, cams=(FULL, foot), head="h3", fade=False)
shot("p4", 15.75, 18.9, speed=1.5, cams=(foot, foot), head="h3", fade=False)
shot("p4", 19.2, dur=2.6, cams=(foot, foot), head="h3", rings=[(m, 0.3)], fade=False)
# 4. Decided in Codex, asked in Claude Code.
shot("a1", 7.4, dur=0.7, head="h4")
shot("a1", 7.4, 14.7, speed=3, head="h4", badge="x3")
c1 = Ring(box("a1", "In a Codex session earlier today (Dec 7)"))
c2 = Ring(box("a1", "30 days"))
c3 = Ring(box("a1", "every refund needs a reason code."))
zoom_a = cam(0, Y(10.0), 1340)
zoom_b = cam(0, Y(10.0), 1500)
shot("a1", 15.0, dur=0.5, head="h4")
shot("a1", 15.0, dur=3.0, cams=(FULL, zoom_a), move=0.7, head="h4", rings=[(c1, 0.7)])
shot("a1", 15.0, dur=2.8, cams=(zoom_a, zoom_b), move=0.5, head="h4", rings=[(c1, 0), (c2, 0.3), (c3, 1.0)])
card("end", 4.5)


# ---- drawing ----
def rounded(x0, y0, x1, y1, r, step=5):
    """Points round a rounded box, clockwise from the middle of the top edge, closed."""
    r = min(r, (x1 - x0) / 2, (y1 - y0) / 2)
    pts, mid = [], (x0 + x1) / 2
    def line(ax, ay, bx, by):
        n = max(1, int(math.hypot(bx - ax, by - ay) / step))
        pts.extend((ax + (bx - ax) * k / n, ay + (by - ay) * k / n) for k in range(n))
    def arc(cx, cy, a0):
        pts.extend((cx + r * math.cos(math.radians(a0 + 90 * k / 8)), cy + r * math.sin(math.radians(a0 + 90 * k / 8))) for k in range(8))
    line(mid, y0, x1 - r, y0); arc(x1 - r, y0 + r, -90)
    line(x1, y0 + r, x1, y1 - r); arc(x1 - r, y1 - r, 0)
    line(x1 - r, y1, x0 + r, y1); arc(x0 + r, y1 - r, 90)
    line(x0, y1 - r, x0, y0 + r); arc(x0 + r, y0 + r, 180)
    line(x0 + r, y0, mid, y0); pts.append((mid, y0))
    return pts


_src = {}
def source(take, t):
    k = int(t * FPS + 1e-6)
    lo, hi = BANNED.get(take, (1e9, 1e9))
    assert not (lo <= k / FPS < hi), f"{take} frame at {k / FPS:.2f}s is banned"
    k = min(COUNT[take], k + 1)
    if _src.get("key") != (take, k):
        _src["key"], _src["im"] = (take, k), Image.open(work / f"fr-{take}" / f"{k:05d}.png").convert("RGB")
    return _src["im"]


fade_img = Image.new("RGBA", (VW, 64))
for y in range(64):
    ImageDraw.Draw(fade_img).line([(0, y), (VW, y)], fill=BG + (int(255 * (y / 63) ** 1.5),))

state = {"head": None, "t0": 0.0}
def draw(i, f):
    now = i / FPS
    if "card" in f:
        im = CARDS[f["card"]].convert("RGB")
        a = min(1.0, (f["age"] + 1 / FPS) / 0.25)
        state["head"] = None
        return Image.blend(Image.new("RGB", (W, H), BG), im, a) if a < 1 else im
    im = Image.new("RGB", (W, H), BG)
    src = source(f["take"], f["t"])
    x, y, w, h = f["cam"]
    view = src.resize((VW, VH), Image.LANCZOS, box=(x, y, x + w, y + h))
    lay = Image.new("RGBA", (VW, VH), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    k = VW / w
    for ring in f["rings"]:
        age = now - ring.t0
        if age < 0:
            continue
        bx0, by0, bx1, by1 = ((ring.box[0] - x) * k, (ring.box[1] - y) * k, (ring.box[2] - x) * k, (ring.box[3] - y) * k)
        glow = int(34 * min(1.0, max(0.0, (age - 0.3) / 0.3)))
        if glow:
            d.rounded_rectangle([bx0, by0, bx1, by1], radius=16, fill=ring.color + (glow,))
        pts = rounded(bx0, by0, bx1, by1, 16)
        n = max(2, round(len(pts) * min(1.0, age / 0.4)))
        d.line(pts[:n], fill=ring.color + (255,), width=7, joint="curve")
    view.paste(lay, (0, 0), lay)
    if f["fade"]:
        view.paste(fade_img, (0, VH - 64), fade_img)
    im.paste(view, (VX, VY))
    d = ImageDraw.Draw(im)
    d.line([(0, VY - 4), (W, VY - 4)], fill=(38, 39, 42), width=2)
    # The real footer row, always on screen: it is where "mem ✓" shows.
    sy0, sy1 = Y(39) - 8, Y(40) + 4
    strip = src.resize((W, round((sy1 - sy0) * W / SW)), Image.LANCZOS, box=(0, sy0, SW, sy1))
    d.line([(0, STRIP_Y - 5), (W, STRIP_Y - 5)], fill=(38, 39, 42), width=2)
    im.paste(strip, (0, STRIP_Y))
    if f["badge"]:
        b = CARDS[f["badge"]]
        im.paste(b, (W - b.width - 28, VY + 22), b)
    if f["head"] != state["head"]:
        state["head"], state["t0"] = f["head"], now
    hd = CARDS[f["head"]]
    age = now - state["t0"]
    a = min(1.0, (age + 1 / FPS) / 0.3)
    if a < 1:
        hd = hd.copy(); hd.putalpha(hd.getchannel("A").point(lambda v: int(v * a)))
    im.paste(hd, (0, 2 + round(16 * (1 - a))), hd)
    return im


enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                        "-c:v", "libx264", "-pix_fmt", "yuv444p", "-crf", "10", out_mp4], stdin=subprocess.PIPE)
for i, f in enumerate(frames):
    enc.stdin.write(draw(i, f).tobytes())
enc.stdin.close(); enc.wait()
flt = "scale=880:600:flags=lanczos,split[x][y];[x]palettegen=max_colors=96:stats_mode=diff[p];[y][p]paletteuse=dither=none:diff_mode=rectangle"
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", out_mp4, "-filter_complex", flt, "-loop", "0", out_gif], check=True)
print(len(frames), "frames", f"{len(frames) / FPS:.1f}s", Path(out_gif).stat().st_size // 1024, "KB gif")
