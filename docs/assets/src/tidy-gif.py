"""Tidy a terminal GIF: paint over text that should not show, and cut the empty rows under the drawn text.

usage: python tidy-gif.py <in.gif> <out.gif> --height H [--mask x0,y0,x1,y1 ...] [--pad 16]

The out frame is H pixels tall. While the text fits, the frame shows the top of the screen. Once the text reaches past
H, the frame moves down with it, the way a terminal scrolls, and it moves back to the top only when the text gets
shorter by more than a quarter of H (a new session). A mask box is filled with the background colour.
Pillow only measures each frame; ffmpeg does the cut from the GIF itself, because GIF frames re-read from PNG files
came out 80 times larger in ffmpeg 2024-04.
"""
import argparse, os, subprocess, tempfile
from PIL import Image, ImageDraw, ImageSequence

ap = argparse.ArgumentParser()
ap.add_argument("src"); ap.add_argument("out")
ap.add_argument("--height", type=int, required=True)
ap.add_argument("--mask", action="append", default=[])
ap.add_argument("--pad", type=int, default=16)
a = ap.parse_args()
boxes = [tuple(int(v) for v in m.split(",")) for m in a.mask]

def bottom(img, bg):
    px = img.load(); w, h = img.size
    for y in range(h - 1, -1, -1):
        if any(sum(abs(c - d) for c, d in zip(px[x, y], bg)) > 60 for x in range(0, w, 2)):
            return y
    return 0

src = Image.open(a.src); bg = None; off = 0; last = 0; t = 0.0; cmds = []; now = None
for fr in ImageSequence.Iterator(src):
    img = fr.convert("RGB"); w, h = img.size
    if bg is None: bg = img.getpixel((w - 5, h - 5))
    draw = ImageDraw.Draw(img)
    for b in boxes: draw.rectangle(b, fill=bg)
    low = bottom(img, bg)
    if low < last - a.height // 4: off = 0
    off = min(max(off, low + a.pad - a.height), h - a.height)
    last = low
    if off != now: cmds.append(f"{max(t - 0.005, 0):.3f} crop@c y {off};"); now = off
    t += fr.info.get("duration", 83) / 1000

work = tempfile.mkdtemp()
with open(os.path.join(work, "cmds.txt"), "w") as f: f.write("\n".join(cmds) + "\n")
color = "0x%02X%02X%02X" % bg[:3]
masks = "".join(f"drawbox=x={x0}:y={y0}:w={x1 - x0 + 1}:h={y1 - y0 + 1}:color={color}:t=fill," for x0, y0, x1, y1 in boxes)
flt = (f"{masks}sendcmd=f=cmds.txt,crop@c={w}:{a.height}:0:0,split[x][y];"
       "[x]palettegen=max_colors=128:stats_mode=diff[p];[y][p]paletteuse=dither=none:diff_mode=rectangle")
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", os.path.abspath(a.src), "-filter_complex", flt, os.path.abspath(a.out)],
               cwd=work, check=True)
print(a.out, os.path.getsize(a.out) // 1024, "KB", w, "x", a.height, len(cmds), "frame moves")
