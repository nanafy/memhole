"""Draw the big-archive film: every message of a real index as one dot, one real search, and a flight to the message it found.

usage: python archive.py <index.db>        reads archive.json beside this file for the question and the ids search returned,
                                           and [archive] in words.ini for what it says; needs numpy and pillow

It comes wide and as a card for a phone, which would show the wide one at under half its size.
Dots run outward along a spiral in date order, oldest inside. A dot is brighter when its message is longer, and warm when
the person wrote it. Nothing is placed by hand: the lit dots are the ids in archive.json, at the places their dates give."""
import base64, io, json, re, sqlite3, sys
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace as Look
import numpy as np
from PIL import Image
import svgkit as k

HOLE, AREA = 172, 4.4          # px: the empty middle, and the room each dot gets
NEAR, TOTAL = 15, 17.0         # how close the flight ends, and how long the loop is
FLY, LAND, WAVE, LIT = 7.4, 10.2, 4.3, 1.5
MONO = .5859                   # how wide a letter of Cascadia Mono is, against its size

# disc is how wide the whole disc shows, eye where its middle sits, start the half turns at which the found dot begins, and
# seat where it ends up. A text is (x, y, size, room as letters x lines x width, step between lines). bar and card are (x, y, width).
LOOKS = {
    "archive": Look(w=838, h=440, disc=418, eye=(606, 220), start=.86, seat=(98, 226), head=(28, 66, 37, "20x1x362", 0),
                    under=(30, 96, 15.5, "40x3x360", 23), results=(30, 350, 17, "30x1x340", 0), bar=(28, 370, 546), ask=(64, 396, 15.4, 60, 24),
                    card=(222, 124, 588), found=(252, 162, 14, "60x1x538", 0), quote=(252, 196, 16.4, 52, 27),
                    before=(222, 366, 25, "44x1x590", 0), now=(222, 398, 25, "44x1x590", 0), wire="M119 226H222"),
    "archive-phone": Look(w=400, h=560, disc=352, eye=(200, 292), start=-.8, seat=(48, 72), head=(24, 54, 34, "20x1x352", 0),
                          under=(25, 82, 15.5, "40x3x350", 22), results=(24, 462, 17, "30x1x350", 0), bar=(16, 478, 368), ask=(50, 505, 15, 36, 24),
                          card=(16, 124, 368), found=(36, 156, 14.5, "44x2x332", 21), quote=(36, 212, 15, 36, 25),
                          before=(20, 424, 22, "30x2x360", 28), now=(20, 488, 22, "30x2x360", 28), wire="M48 93V124"),
}


def place(rows):
    """Every dot's own pixel, in date order, from the middle outward."""
    n = np.arange(rows)
    r = np.sqrt(HOLE ** 2 + n * AREA / np.pi)
    turn = np.cumsum(np.sqrt(AREA) / r)
    rng = np.random.default_rng(3)
    at = np.stack([r * np.cos(turn), r * np.sin(turn)], 1) + rng.uniform(-1.1, 1.1, (rows, 2))
    # Two messages never share a pixel: whoever comes second takes the nearest free one.
    cell, near = np.floor(at).astype(int), sorted(((x, y) for x in range(-3, 4) for y in range(-3, 4)), key=lambda d: d[0] ** 2 + d[1] ** 2)
    taken = set()
    for i, (x, y) in enumerate(cell.tolist()):
        dx, dy = next(d for d in near if (x + d[0], y + d[1]) not in taken)
        taken.add((x + dx, y + dy))
        cell[i] = x + dx, y + dy
    return cell + 0.5, r[-1] + 4


# The person's messages are warm and the agent's are cool, each in three strengths.
TONES = [("#FFD6AA", (.36, .56, .92)), ("#B2BACC", (.18, .32, .56))]


def picture(at, size, shade):
    side = int(size) * 2
    img = np.zeros((side, side), np.uint8)
    x, y = (np.floor(at).astype(int) + side // 2).T
    img[y, x] = shade + 1
    pal, alpha = [0, 0, 0], [0]
    for tone, steps in TONES:
        for a in steps:
            pal += [int(tone[i:i + 2], 16) for i in (1, 3, 5)]
            alpha.append(round(a * 255))
    out = Image.fromarray(img, "P")
    out.putpalette(pal)
    f = io.BytesIO()
    out.save(f, "PNG", optimize=True, transparency=bytes(alpha), bits=4)
    return base64.b64encode(f.getvalue()).decode(), side


def wrap(text, width, whole=""):
    """Lines of at most `width` letters. `whole` is never split over two."""
    lines = [""]
    for word in (text.replace(whole, whole.replace(" ", "_")) if whole else text).split(" "):
        if len(lines[-1]) + len(word) + 1 > width:
            lines.append("")
        lines[-1] = (lines[-1] + " " + word).strip()
    return [l.replace(whole.replace(" ", "_"), whole) if whole else l for l in lines]


def read(index):
    """The dots, the search and the message it found."""
    d = Look(**json.loads((Path(__file__).parent / "archive.json").read_text(encoding="utf-8")))
    db = sqlite3.connect(f"file:{index}?mode=ro", uri=True)
    rows = "FROM docs WHERE source='transcript' AND kind='conversation'"
    docs = db.execute(f"SELECT id, role, length(text) {rows} ORDER BY ts, id").fetchall()
    chats = db.execute(f"SELECT count(DISTINCT session_id) {rows}").fetchone()[0]
    rank = {row[0]: i for i, row in enumerate(docs)}
    if odd := [i for i in (d.found, *d.ids) if i not in rank]:
        raise SystemExit(f"archive.json: this index has no chat message with the id {odd}")
    when, text = db.execute("SELECT ts, text FROM docs WHERE id=?", (d.found,)).fetchone()
    begin = text.index(d.start)
    d.said = text[begin:text.index(d.end, begin) + len(d.end)]
    if d.mark not in d.said:
        raise SystemExit(f"archive.json: '{d.mark}' is not in the quote '{d.said}'")
    at, d.size = place(len(docs))
    long, warm = np.log(np.array([max(1, row[2]) for row in docs])), np.array([row[1] == "user" for row in docs])
    light = np.zeros(len(docs))
    for who in (warm, ~warm):
        light[who] = np.argsort(np.argsort(long[who])) / who.sum()
    shade = np.digitize(light, [0.4, 0.8]) + np.where(warm, 0, 3)
    d.png, d.side = picture(at, d.size, shade)
    d.target, d.hits = at[rank[d.found]], [at[rank[i]] for i in d.ids]
    # Close up, the dots around the found one are drawn as circles, since the picture has no more detail to give.
    close = np.nonzero(np.hypot(*(at - d.target).T) < 78)[0]
    d.round = ""
    for n in range(6):
        tone, steps = TONES[n // 3]
        spots = "".join(f"M{at[i][0]:g} {at[i][1]:g}h0" for i in close if shade[i] == n and i != rank[d.found])
        d.round += f'<path d="{spots}" stroke="{tone}" opacity="{steps[n % 3]}"/>'
    day = datetime.fromisoformat(when.replace("Z", "+00:00")).strftime("%d %B %Y").lstrip("0")
    true = f"{len(docs):,} messages, {chats:,} chats, found on {day}, number {d.ids.index(d.found) + 1} of {len(d.ids)}"
    # Every number a line says has to be one of these. One with a point in it is a version, and a date counts whole.
    for entry, said in k.WORDS["archive"].items():
        for fact in re.findall(r"\d+ [A-Z][a-z]+ \d{4}|\d+(?:[.,]\d+)*", said):
            if "." not in fact and not re.search(rf"(?<![\d,]){fact}(?![\d,]*\d)", true):
                raise SystemExit(f"words.ini, [archive] {entry}: '{fact}' is not so. This index has {true}")
    print(f"  {true}")
    return d


def flight(look, d):
    """The camera: the disc turns about its own middle, and from FLY to LAND every frame hangs on the found dot."""
    far, eye, seat = look.disc / d.side, np.array(look.eye), np.array(look.seat)
    base = np.degrees(np.pi * look.start - np.arctan2(d.target[1], d.target[0]))

    def camera(zoom, angle, at):
        return f"transform:translate({k.num(at[0])}px,{k.num(at[1])}px) scale({zoom:.4f}) rotate({angle:.2f}deg) translate({k.num(-d.target[0])}px,{k.num(-d.target[1])}px)"

    def spot(angle):
        a = np.radians(angle)
        return eye + far * np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]]) @ d.target
    cam = [(t, camera(far, base + (t - FLY) * 1.1, spot(base + (t - FLY) * 1.1))) for t in np.linspace(0, FLY, 6)]
    for u in np.linspace(0, 1, 15)[1:]:
        e = u * u * (3 - 2 * u)
        cam.append((FLY + u * (LAND - FLY), camera(far * (NEAR / far) ** e, base + 14 * e, spot(base) + (seat - spot(base)) * min(1, 1.6 * e) ** 0.9)))
    return cam + [(TOTAL, cam[-1][1])]


def typing(look, query):
    """The question, letter by letter: a cover slides off each line, and one cursor walks along all of them."""
    x, y, size, room, step = look.ask
    lines, wide, clock = wrap(query, room), size * MONO, 1.0
    out, css, walk = "", "", [(0, "transform:none;animation-timing-function:step-end")]
    for n, line in enumerate(lines):
        end = clock + 2.5 * len(line) / len(query)
        pace, far, top = f"animation-timing-function:steps({len(line)},end)", k.num(len(line) * wide), n * step
        css += k.frames(f"q{n}", TOTAL, [(0, "transform:none;animation-timing-function:step-end"), (clock, f"transform:none;{pace}"), (end, f"transform:translateX({far}px)"), (TOTAL, f"transform:translateX({far}px)")])
        walk += [(clock + .01, f"transform:translate(0,{top}px);{pace}"), (end, f"transform:translate({far}px,{top}px);animation-timing-function:step-end")]
        out += f'<text class="c" x="{x}" y="{y + top}" style="font-size:{size}px">{k.esc(line)}</text><rect x="{x}" y="{y + top - 18}" width="{look.bar[2]}" height="{step}" fill="{k.NIGHT}" style="animation-name:q{n}"/>'
        clock = end
    out += f'<rect x="{x + 1}" y="{y - 15}" width="9" height="19" fill="{k.HOT}" style="animation-name:walk"/>'
    return out, css + k.frames("walk", TOTAL, walk + [(TOTAL, walk[-1][1])]), len(lines)


def film(look, d):
    W, H, css, dots = look.w, look.h, "", ""
    cam = flight(look, d)
    for n, p in enumerate(d.hits):
        t = WAVE + LIT * np.hypot(*p) / d.size
        css += k.frames(f"h{n}", TOTAL, [(0, "opacity:0"), (t, "opacity:0"), (t + 0.12, "opacity:1"), (FLY + 1.2, "opacity:1"), (FLY + 1.7, "opacity:0"), (TOTAL, "opacity:0")])
        dots += f'<path d="M{k.num(p[0])} {k.num(p[1])}h.01" style="animation-name:h{n}"/>'
    asked, typed, rows = typing(look, d.query)
    x, y, size, room, step = look.quote
    quote, said, marks = wrap(d.said, room, d.mark), "", ""
    for n, line in enumerate(quote):
        shown = k.esc(line)
        if d.mark in line:
            marks += f'<rect x="{x + line.index(d.mark) * size * MONO - 5:.1f}" y="{y + n * step - 18}" width="{len(d.mark) * size * MONO + 10:.1f}" height="26" rx="3" fill="{k.HOT}"/>'
            shown = shown.replace(d.mark, f'<tspan fill="{k.INK}" font-weight="700">{d.mark}</tspan>')
        said += f'<text x="{x}" y="{y + n * step}" style="font-size:{size}px">{shown}</text>'

    def word(entry, cls, colour=""):
        x, y, size, fit, lead = getattr(look, entry)
        return f'<text class="{cls}" x="{x}" y="{y}" font-size="{size}"{f""" style="fill:{colour}" """ if colour else ""} data-w="archive/{entry}" data-fit="{fit}" data-lead="{lead}"></text>'
    show = lambda name, a, b: k.frames(name, TOTAL, ([(0, "opacity:0"), (a - 0.35, "opacity:0"), (a, "opacity:1")] if a else [(0, "opacity:1")]) + ([(b, "opacity:1"), (b + 0.35, "opacity:0"), (TOTAL, "opacity:0")] if b else [(TOTAL, "opacity:1")]))
    (bx, by, bw), (cx, cy, cw), seat, rim = look.bar, look.card, look.seat, HOLE / d.size / 1.24
    bh, foot = rows * look.ask[4] + 18, y + (len(quote) - 1) * step + 23
    # The bar grows down with the question and the card with the quote, until they meet the edge and the lines below.
    if by + bh > H - 4 or foot > look.before[1] - look.before[2]:
        raise SystemExit("archive.json: the question or the quote is too long for the picture")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">
<style>{k.font('S', 'Sora', '600', k.LETTERS)}{k.font('R', 'Sora', '400', k.LETTERS)}{k.font('T', 'Cascadia Mono', '400;700', d.query + d.said + '❯')}
.s{{font-family:S,Sora,system-ui,sans-serif;font-weight:600;letter-spacing:-.035em;fill:{k.TEXT}}}.d{{font-family:R,Sora,system-ui,sans-serif;fill:{k.DIM}}}.c{{font-family:T,ui-monospace,Consolas,monospace;font-size:16.4px;fill:{k.TEXT}}}
.a,.a *{{animation-duration:{k.num(TOTAL)}s;animation-iteration-count:infinite;animation-timing-function:linear}}.k{{animation-name:cam}}
.hits path{{stroke:{k.HOT};stroke-width:7;stroke-linecap:round;vector-effect:non-scaling-stroke;opacity:0}}
.w{{animation-name:wave;fill:none;stroke:{k.HOT};vector-effect:non-scaling-stroke;stroke-width:2;transform-box:fill-box;transform-origin:center}}
.i{{animation-name:intro}}.o{{animation-name:card}}.r{{animation-name:round}}.p{{animation-name:pic}}.b{{animation-name:twice}}.g{{animation-name:ring}}.n{{animation-name:got}}.x{{animation-name:dim}}.r path{{fill:none;stroke-width:1.16;stroke-linecap:round}}.e{{animation-name:dip}}
{k.frames('cam', TOTAL, cam)}{typed}{k.frames('wave', TOTAL, [(0, 'transform:scale(0);opacity:0'), (WAVE, 'transform:scale(0);opacity:.9'), (WAVE + LIT, 'transform:scale(1);opacity:.15'), (WAVE + LIT + .1, 'transform:scale(1);opacity:0'), (TOTAL, 'transform:scale(1);opacity:0')])}
{show('intro', 0, FLY)}{show('got', WAVE + LIT + .2, FLY)}{show('card', LAND + .3, 0)}{k.frames('dim', TOTAL, [(0, 'opacity:0'), (LAND - .3, 'opacity:0'), (LAND + .3, 'opacity:.72'), (TOTAL, 'opacity:.72')])}
{show('twice', 0, FLY + .9)}{k.frames('round', TOTAL, [(0, 'opacity:0'), (FLY + 2.1, 'opacity:0'), (FLY + 2.25, 'opacity:1'), (TOTAL, 'opacity:1')])}{k.frames('pic', TOTAL, [(0, 'opacity:1'), (FLY + 2.2, 'opacity:1'), (FLY + 2.5, 'opacity:0'), (TOTAL, 'opacity:0')])}
{k.frames('ring', TOTAL, [(0, 'opacity:0;transform:scale(2.4)'), (LAND - .5, 'opacity:0;transform:scale(2.4)'), (LAND, 'opacity:1;transform:none'), (TOTAL, 'opacity:1;transform:none')])}{k.frames('dip', TOTAL, [(0, 'opacity:1'), (.4, 'opacity:0'), (TOTAL - .4, 'opacity:0'), (TOTAL, 'opacity:1')])}{css}
@media (prefers-reduced-motion:reduce){{.a,.a *{{animation-play-state:paused;animation-delay:-{k.num(TOTAL - 1)}s}}}}</style>
<defs><clipPath id="box"><rect width="{W}" height="{H}" rx="12"/></clipPath><clipPath id="bar"><rect x="{bx + 2}" y="{by + 3}" width="{bw - 4}" height="{bh - 6}"/></clipPath><radialGradient id="mid"><stop offset="{rim - .035:.3f}" stop-color="{k.HOT}" stop-opacity="0"/><stop offset="{rim:.3f}" stop-color="{k.HOT}" stop-opacity=".5"/><stop offset="{rim + .12:.3f}" stop-color="{k.HOT}" stop-opacity=".17"/><stop offset="1" stop-color="{k.HOT}" stop-opacity="0"/></radialGradient></defs>
<g class="a" clip-path="url(#box)"><rect width="{W}" height="{H}" fill="{k.NIGHT}"/>
<g class="k"><circle class="p" r="{d.size * 1.24:.0f}" fill="url(#mid)"/><image id="all" class="p" x="{-d.side // 2}" y="{-d.side // 2}" width="{d.side}" height="{d.side}" href="data:image/png;base64,{d.png}"/><use class="b" href="#all"/><g class="r">{d.round}</g>
<circle class="w" r="{d.size:.0f}"/><g class="hits">{dots}</g></g>
<g class="i">{word('head', 's')}{word('under', 'd')}
<rect x="{bx}" y="{by}" width="{bw}" height="{bh}" rx="6" fill="{k.NIGHT}" fill-opacity=".92" stroke="{k.LINE}" stroke-width="1.5"/><text class="c" x="{look.ask[0] - 20}" y="{look.ask[1]}" style="fill:{k.HOT}">❯</text><g class="q" clip-path="url(#bar)">{asked}</g></g>
{word('results', 's n', k.HOT)}<rect class="x" width="{W}" height="{H}" fill="{k.NIGHT}" opacity=".72"/>
<g class="g" style="transform-origin:{seat[0]}px {seat[1]}px"><circle cx="{seat[0]}" cy="{seat[1]}" r="10.500" fill="{k.HOT}"/><circle cx="{seat[0]}" cy="{seat[1]}" r="21" fill="none" stroke="{k.HOT}" stroke-width="2.500"/></g>
<g class="o"><path d="{look.wire}" stroke="{k.HOT}" stroke-width="2"/><rect x="{cx}" y="{cy}" width="{cw}" height="{foot - cy}" rx="8" fill="#141519" stroke="{k.LINE}" stroke-width="1.5"/>
{word('found', 'd')}{marks}<g class="c">{said}</g>
<g stroke="{k.NIGHT}" stroke-width="12" stroke-linejoin="round" paint-order="stroke">{word('before', 's', k.DIM)}{word('now', 's', k.HOT)}</g></g>
<rect class="e" width="{W}" height="{H}" fill="{k.NIGHT}"/></g>
<rect x=".75" y=".75" width="{W - 1.5}" height="{H - 1.5}" rx="11.500" fill="none" stroke="{k.LINE}" stroke-width="1.5"/>
</svg>
"""


if __name__ == "__main__":
    data = read(sys.argv[1])
    k.save({f"{name}.svg": film(look, data) for name, look in LOOKS.items()})
