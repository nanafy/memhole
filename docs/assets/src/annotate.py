"""Edit a real terminal recording for the video: keep the rows that matter, blank private text, pause and speed up
where the plan says, and ring a part of the screen in orange with a short explanation beside it.

usage: python annotate.py <plan.json> <in.mp4> <out.mp4>

plan.json:
  keep    row bands of the source to keep, top to bottom, as [y0, y1] pairs; the empty rows between them are cut
  blank   boxes [x0, y0, x1, y1] of the source painted with the terminal's background (a plan name, a folder path)
  steps   the edit, in order. {"play": [a, b], "speed": 3} plays source seconds a to b, sped up when speed is over 1
          (a small "x3" shows). {"hold": t, "for": d} freezes the source frame at t for d seconds. A step with
          "note": {"box": [x0, y0, x1, y1], "title": ..., "body": ...} rings that source box and explains it from the
          step's start until a later step brings another note or "note": null. A step with only "note" changes
          the note and adds no frames.
Boxes are in source pixels, so a box is read off a frame of the input as it is. A box inside a cut band rings nothing.
Steps must go forward in source time, because the input is read once, front to back. A step that goes back, or past
the end of the input, stops the run with an error and leaves any earlier output as it was.
Needs ffmpeg, Pillow and numpy.
"""
import json, math, os, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

plan_path, src_path, out_path = sys.argv[1:4]
plan = json.load(open(plan_path, encoding="utf-8"))
W, H, FPS = 1920, 1080, 30
BG, INK, DIM, ORANGE = (11, 12, 15), (237, 233, 226), (185, 180, 171), (255, 143, 63)
FONTS = "C:/Windows/Fonts/"
title_font = ImageFont.truetype(FONTS + "Inter-SemiBold.otf", 42)
body_font = ImageFont.truetype(FONTS + "Inter-Regular.otf", 30)

probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                        "stream=width,height,r_frame_rate", "-of", "json", src_path], capture_output=True, text=True)
st = json.loads(probe.stdout)["streams"][0]
sw, sh = st["width"], st["height"]
num, den = map(int, st["r_frame_rate"].split("/"))
sfps = num / den
term_bg = tuple(int(v) for v in plan.get("term_bg", [9, 10, 13]))

GAP = 14
keep = plan["keep"]
comp_h = sum(b - a for a, b in keep) + GAP * (len(keep) - 1)
scale = min((W * 0.68) / sw, (H - 120) / comp_h)
tw, th = round(sw * scale), round(comp_h * scale)
tx, ty = 56, (H - th) // 2
panel_x = tx + tw + 70


def to_canvas(x, y):
    """A source point in canvas pixels, or None when its row was cut."""
    off = 0
    for a, b in keep:
        if a <= y <= b:
            return tx + x * scale, ty + (off + y - a) * scale
        off += b - a + GAP
    return None


def wrap(text, font, width):
    words, lines, cur = text.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if font.getlength(t) <= width or not cur:
            cur = t
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def compose(frame):
    """The kept bands of one source frame, private boxes blanked, scaled for the canvas."""
    im = Image.fromarray(frame)
    d = ImageDraw.Draw(im)
    for x0, y0, x1, y1 in plan.get("blank", []):
        d.rectangle([x0, y0, x1, y1], fill=term_bg)
    out = Image.new("RGB", (sw, comp_h), term_bg)
    off = 0
    for a, b in keep:
        out.paste(im.crop((0, a, sw, b)), (0, off))
        off += b - a + GAP
    return out.resize((tw, th), Image.LANCZOS)


def pill(x0, y0, x1, y1, step=6):
    """Points round a rounded box that hugs a line of text, clockwise from the top middle, closed."""
    r = (y1 - y0) / 2
    cx0, cx1, cy = x0 + r, x1 - r, (y0 + y1) / 2
    pts = [(x, y0) for x in np.arange((x0 + x1) / 2, cx1, step)]
    pts += [(cx1 + r * math.sin(t), cy - r * math.cos(t)) for t in np.linspace(0, math.pi, 24)]
    pts += [(x, y1) for x in np.arange(cx1, cx0, -step)]
    pts += [(cx0 - r * math.sin(t), cy + r * math.cos(t)) for t in np.linspace(0, math.pi, 24)]
    pts += [(x, y0) for x in np.arange(cx0, (x0 + x1) / 2 + step, step)]
    return [(float(x), float(y)) for x, y in pts]


def overlay(note, age, badge):
    """The ring, the line and the words of one note, `age` seconds after it appeared, at twice the size for smooth edges."""
    k = 2
    lay = Image.new("RGBA", (W * k, H * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    if badge:
        d.text((k * (tx + tw - 70), k * (ty - 46)), badge, font=ImageFont.truetype(FONTS + "Inter-SemiBold.otf", 28 * k), fill=ORANGE)
    if not note:
        return lay.resize((W, H), Image.LANCZOS)
    x0, y0, x1, y1 = note["box"]
    a, b = to_canvas(x0, y0), to_canvas(x1, y1)
    p = min(1.0, age / 0.4)
    fade = min(1.0, max(0.0, (age - 0.25) / 0.35))
    if a and b:
        pts = pill(k * (a[0] - 18), k * (a[1] - 12), k * (b[0] + 18), k * (b[1] + 12))
        n = max(2, round(len(pts) * p))
        d.line(pts[:n], fill=ORANGE, width=5 * k, joint="curve")
        cy = (a[1] + b[1]) / 2
    else:
        cy = H / 2
    tl = wrap(note["title"], title_font, W - panel_x - 60)
    bl = wrap(note.get("body", ""), body_font, W - panel_x - 60)
    block = len(tl) * 54 + (16 + len(bl) * 42 if bl else 0)
    top = max(60, min(H - 60 - block, cy - 27))
    alpha = int(255 * fade)
    if a and b and fade > 0:
        d.line([k * (b[0] + 30), k * cy, k * (panel_x - 18), k * (top + 27)], fill=ORANGE + (alpha,), width=3 * k)
    tf = ImageFont.truetype(FONTS + "Inter-SemiBold.otf", 42 * k)
    bf = ImageFont.truetype(FONTS + "Inter-Regular.otf", 30 * k)
    y = top
    for line in tl:
        d.text((k * panel_x, k * y), line, font=tf, fill=INK + (alpha,))
        y += 54
    y += 16
    for line in bl:
        d.text((k * panel_x, k * y), line, font=bf, fill=DIM + (alpha,))
        y += 42
    return lay.resize((W, H), Image.LANCZOS)


# Every step and note is checked before ffmpeg starts, so a bad plan writes nothing.
for i, s in enumerate(plan["steps"], 1):
    if not ("play" in s or ("hold" in s and "for" in s) or set(s) == {"note"}):
        sys.exit(f"step {i}: needs \"play\", \"hold\" with \"for\", or only \"note\"")
    n = s.get("note")
    if n is not None and not ("box" in n and "title" in n):
        sys.exit(f"step {i}: a note needs \"box\" and \"title\"")

# The output, one entry per output frame: (source time, note, seconds since the note appeared, badge, step number).
frames, note, since = [], None, 0.0
for k, s in enumerate(plan["steps"], 1):
    if "note" in s:
        note, since = s["note"], 0.0
    if "play" in s:
        a, b = s["play"]
        sp = s.get("speed", 1)
        n = max(1, round((b - a) / sp * FPS))
        for i in range(n):
            frames.append((a + (b - a) * i / n, note, since, f"x{sp:g}" if sp > 1 else None, k))
            since += 1 / FPS
    elif "hold" in s:
        for i in range(max(1, round(s["for"] * FPS))):
            frames.append((s["hold"], note, since, None, k))
            since += 1 / FPS

# The encoder writes beside the output, which is replaced only when the whole run succeeds.
part = out_path + ".part"
dec = subprocess.Popen(["ffmpeg", "-v", "error", "-i", src_path, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
                        "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-movflags", "+faststart",
                        "-f", "mp4", part], stdin=subprocess.PIPE)


def fail(msg):
    enc.kill()
    dec.kill()
    enc.wait()
    if os.path.exists(part):
        os.remove(part)
    sys.exit(msg)


idx, cur, comp = -1, None, None
cache = {}
for t, nt, age, badge, k in frames:
    want = min(int(t * sfps + 1e-6), 10 ** 9)
    if want < idx:
        fail(f"step {k} goes back to {t:.2f}s, before {idx / sfps:.2f}s, which was already read")
    while idx < want:
        buf = dec.stdout.read(sw * sh * 3)
        if len(buf) < sw * sh * 3:
            fail(f"step {k} asks for {t:.2f}s, past the end of the input at {(idx + 1) / sfps:.2f}s")
        cur = np.frombuffer(buf, np.uint8).reshape(sh, sw, 3)
        idx += 1
        comp = None
    if comp is None:
        comp = compose(cur)
    key = (id(nt), round(min(age, 0.7) * FPS), badge)
    if key not in cache:
        cache.clear()
        cache[key] = overlay(nt, age, badge)
    canvas = Image.new("RGB", (W, H), BG)
    canvas.paste(comp, (tx, ty))
    canvas.paste(cache[key], (0, 0), cache[key])
    enc.stdin.write(canvas.tobytes())
enc.stdin.close()
code = enc.wait()
dec.kill()
if code != 0:
    fail(f"the encoder failed with exit code {code}")
os.replace(part, out_path)
print(out_path, len(frames), "frames", f"{len(frames) / FPS:.1f}s")
