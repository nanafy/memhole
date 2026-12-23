"""Draw the README banner, light, dark and as a dark card for a phone: the name, the promise, and a black hole of moving dots.

usage: python banner.py        its promise and the list of agents are [banner] in words.ini; needs numpy and scipy

The hole is worked out, not sketched. Every ring of the disc is a circle of matter around a hole that does not spin, and
its curve is where the light from that circle reaches an eye 12 degrees above the disc: the far side bends up over the
shadow and the near side passes in front. Dots run along the curves as one dashed line a ring, so the motion is a dash
offset and the file stays small. Inner rings go round faster, as Kepler has it, and the side that comes at you is brighter.
Each ring starts part of the way round, or the first dot of every ring would stand in one line."""
import random
import numpy as np
from scipy.integrate import solve_ivp
import svgkit as k

TILT = np.radians(78)
RINGS = np.concatenate([np.linspace(6, 11, 24), np.linspace(11.3, 19, 20)])


def bent():
    """1/r along light rays that end at the eye, by impact parameter b: u(psi) for psi from the eye's direction."""
    psi = np.linspace(0, 2 * np.pi, 1500)
    bs = np.concatenate([np.linspace(0.05, 5.19, 260), np.linspace(5.2, 26, 700)])
    rays = []
    for b in bs:
        fall = lambda _, y: y[0] - 0.5
        fall.terminal = True
        s = solve_ivp(lambda _, y: (y[1], 3 * y[0] ** 2 - y[0]), (0, psi[-1]), (0, 1 / b), t_eval=psi, rtol=1e-7, atol=1e-9, events=fall)
        u = np.full(psi.size, np.nan)
        u[: s.y.shape[1]] = s.y[0]
        gone = np.argmax(u[1:] <= 0) + 1 if (u[1:] <= 0).any() else psi.size
        u[gone:] = np.nan
        rays.append(u)
    return psi, bs, np.array(rays)


def ring(r, rays, over=False, n=72):
    """The curve on the sky of a circle of radius r around 0,0. `over` is its second image, from light that goes round the back."""
    psi, bs, u = rays
    out = []
    for phi in np.linspace(0, 2 * np.pi, n, endpoint=False):
        angle = np.arccos(np.sin(TILT) * np.cos(phi))
        x, y = np.sin(phi), -np.cos(TILT) * np.cos(phi)
        size = np.hypot(x, y)
        col = np.searchsorted(psi, 2 * np.pi - angle if over else angle)
        vals = u[:, min(col, psi.size - 1)]
        ok = np.isfinite(vals)
        gap = vals[ok] - 1 / r
        turn = np.nonzero(np.diff(np.sign(gap)))[0]
        if not turn.size:
            return None
        i = turn[0] if over else turn[-1]
        b0, b1 = bs[ok][i], bs[ok][i + 1]
        b = b0 + (b1 - b0) * gap[i] / (gap[i] - gap[i + 1])
        s = -1 if over else 1
        out.append((b * s * x / size, -b * s * y / size))
    return out


def smooth(pts):
    """A closed curve through the points, as cubic Beziers."""
    n, d = len(pts), f"M{k.num(pts[0][0])} {k.num(pts[0][1])}"
    for i in range(n):
        p0, p1, p2, p3 = (np.array(pts[(i + j) % n]) for j in (-1, 0, 1, 2))
        a, b = p1 + (p2 - p0) / 6, p2 - (p3 - p1) / 6
        d += "C" + " ".join(f"{v:.1f}" for v in (*a, *b, *p2))
    return d + "z"


def dots(rng, count):
    """Gaps between `count` dots on a line of length 1000. A dot is a dash of no length with a round cap."""
    gaps = [rng.random() ** 1.6 + 0.12 for _ in range(count)]
    total = sum(gaps)
    return " ".join(f"0 {1000 * g / total:.1f}" for g in gaps)


def mix(a, b, t):
    pa, pb = (tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in (a, b))
    return "#" + "".join(f"{round(x + (y - x) * t):02x}" for x, y in zip(pa, pb))


DARK = dict(fg=k.TEXT, mut="#A8A49C", near="#FFE0B8", mid=k.HOT, far="#8A3A0E", glow=.2, rim="#FFD7A3")
LIGHT = dict(fg=k.INK, mut="#5F5B55", near="#F07A22", mid="#C2540F", far="#D98B55", glow=.34, rim="#FF8F3F")
# hole: its middle and the pixels of its unit. name: where the top left corner of "memhole" and its pill goes.
# A line of text: x, y, size, room as letters x lines x width, step from line to line.
WIDE = dict(w=838, h=344, card=False, hole=(634, 168, 12.2), name=(0, 0),
            promise=(0, 172, 54, "16x2x440", 57), proof=(5, 290, 54, "16x1x440", 0), agents=(3, 336, 11.5, "62x1x500", 0))
PHONE = dict(w=400, h=440, card=True, hole=(262, 138, 9.4), name=(22, 20),
             promise=(22, 262, 46, "16x2x356", 49), proof=(27, 363, 46, "16x1x346", 0), agents=(24, 401, 12.5, "40x2x352", 19))
LOOKS = {"dark": DARK | WIDE, "light": LIGHT | WIDE, "phone": DARK | PHONE}


def draw(look, rays):
    c, rng = LOOKS[look], random.Random(7)
    cx, cy, unit = c["hole"]
    curve = lambda pts: smooth([(cx + unit * x, cy + unit * y) for x, y in pts])
    body, slopes = [], []
    for n, r in enumerate(RINGS):
        t = (r - RINGS[0]) / (RINGS[-1] - RINGS[0])
        tone = mix(c["near"], c["mid"], min(1, t * 2.6)) if t < 0.385 else mix(c["mid"], c["far"], (t - 0.385) / 0.615)
        # A ring that is wider than a picture with no frame fades out before the edge, or the disc would end on a straight line.
        right, room = cx + r * unit, c["w"] - (0 if c["card"] else 14)
        cut = not c["card"] and right > room
        slopes.append(f'<linearGradient id="g{n}" gradientUnits="userSpaceOnUse" x1="{cx - r * unit:.0f}" x2="{room if cut else right:.0f}" y1="0" y2="0"><stop stop-color="{tone}"/><stop offset=".55" stop-color="{tone}" stop-opacity=".78"/><stop offset="1" stop-color="{tone}" stop-opacity="{0 if cut else .3}"/></linearGradient>')
        count = round(70 + 92 * (1 - t) + rng.random() * 14)
        width = 1.6 - 0.55 * t + rng.random() * 0.45
        body.append(f'<path d="{curve(ring(r, rays))}" pathLength="1000" stroke="url(#g{n})" stroke-width="{width:.2f}" stroke-dasharray="{dots(rng, count)}" opacity="{1 - 0.55 * t ** 1.4:.2f}" style="animation-duration:{(lap := 9 * (r / 6) ** 1.5):.1f}s;animation-delay:-{rng.random() * lap:.1f}s"/>')
    # Light spilling off the hot inner edge, as wide faint strokes: a blur filter would be worked out again for every frame.
    edge = curve(ring(6.4, rays))
    bloom = "".join(f'<path d="{edge}" fill="none" stroke="{k.HOT}" stroke-width="{k.num(6 * i * unit / 12.2)}" opacity=".03"/>' for i in range(1, 9))
    second = [ring(r, rays, True, 60) for r in (6.5, 8, 11, 16)]
    under = "".join(f'<path d="{curve(p)}" pathLength="1000" stroke="{c["rim"]}" stroke-width="{w}" stroke-dasharray="{dots(rng, 150)}" opacity="{o}" style="animation-duration:{d}s"/>' for p, w, o, d in zip(second, (1.3, 1.1, 1, .9), (.95, .8, .6, .5), (10, 13, 17, 23)) if p)
    # The outline goes on last, over the dots that run off the card.
    card, outline = (f'<rect x=".5" y=".5" width="{c["w"] - 1}" height="{c["h"] - 1}" rx="14" {paint}/>' if c["card"] else "" for paint in (f'fill="{k.NIGHT}"', f'fill="none" stroke="{k.LINE}"'))

    def line(entry):
        x, y, size, room, step = c[entry]
        return f'data-w="banner/{entry}" x="{x}" y="{y}" font-size="{size}" data-fit="{room}" data-lead="{step}"'
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {c['w']} {c['h']}" width="{c['w']}" height="{c['h']}">
<style>{k.font('S', 'Sora', '600', k.LETTERS)}{k.font('N', 'Sora', '700', 'memhole')}{k.font('M', 'Fragment Mono', '', k.LETTERS)}
.r path{{fill:none;stroke-linecap:round;animation:go linear infinite}}@keyframes go{{from{{stroke-dashoffset:1000}}to{{stroke-dashoffset:0}}}}
.h{{font-family:S,Sora,system-ui,sans-serif;font-weight:600;letter-spacing:-.05em;fill:{c['fg']}}}.m{{font-family:M,ui-monospace,Consolas,monospace}}
.i{{animation:i 14s step-end infinite}}.t{{animation:t 14s {k.EASE} infinite;transform-origin:178px 19px}}
{k.frames('i', 14, [(0, 'visibility:visible'), (3, 'visibility:hidden')])}{k.frames('t', 14, [(0, 'opacity:0;transform:scale(.7)'), (3, 'opacity:0;transform:scale(.7)'), (3.25, 'opacity:1;transform:scale(1.08)'), (3.5, 'opacity:1;transform:none'), (14, 'opacity:1;transform:none')])}
@media (prefers-reduced-motion:reduce){{.r path,.t{{animation:none}}.i{{display:none}}}}</style>
<defs><radialGradient id="glow"><stop offset="0" stop-color="{k.HOT}" stop-opacity="{c['glow']}"/><stop offset=".45" stop-color="{k.HOT}" stop-opacity="{c['glow'] * .45:.2f}"/><stop offset="1" stop-color="{k.HOT}" stop-opacity="0"/></radialGradient><filter id="mark" x="-.015" y=".08" width="1.03" height=".91"><feFlood flood-color="{k.HOT}"/></filter>{''.join(slopes)}</defs>
{card}<ellipse cx="{cx}" cy="{cy}" rx="{17.62 * unit:.0f}" ry="{12.3 * unit:.0f}" fill="url(#glow)"/>{bloom}
<circle cx="{cx}" cy="{cy}" r="{5.196 * unit + 1:.1f}"/>
<g class="r">{under}{''.join(body)}</g>{outline}
<g transform="translate{c['name']}"><text x="2" y="28" style="font-family:N,Sora,system-ui,sans-serif;font-weight:700;font-size:25px;letter-spacing:-.04em" fill="{c['fg']}">memhole</text><rect x="117" y="7" width="11" height="24" fill="{k.HOT}"/>
<rect x="142.5" y="5.5" width="136" height="27" rx="13.5" fill="{k.NIGHT}" stroke="{k.HOT}" stroke-opacity=".5" class="i"/><text class="m i" x="210.500" y="23.500" font-size="14" text-anchor="middle" fill="{k.HOT}">mem: indexing</text>
<g class="t"><rect x="142.5" y="5.5" width="72" height="27" rx="13.5" fill="{k.NIGHT}" stroke="{k.GREEN}" stroke-opacity=".5"/><text class="m" x="178.500" y="23.500" font-size="14" text-anchor="middle" fill="{k.GREEN}">mem ✓</text></g></g>
<text class="h" {line('promise')}></text>
<text class="h" {line('proof')} filter="url(#mark)"></text><text class="h" {line('proof')} style="fill:{k.INK}"></text>
<text class="m" {line('agents')} letter-spacing="1" fill="{c['mut']}"></text>
</svg>
"""


if __name__ == "__main__":
    light = bent()
    k.save({f"banner-{look}.svg": draw(look, light) for look in LOOKS})
