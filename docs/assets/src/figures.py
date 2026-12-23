"""Draw the README's three still figures: what 1.23 gained, how the score moves as a history grows, and how a search works.

usage: python figures.py [gains] [growth] [how]        what they say is in words.ini, under the same names

Each comes light, dark, and as a dark card for a phone. The phone one serves both themes, because GitHub rewrites the media
rule of every <source> that names a theme, so a rule on theme and width together would put it on some desktops.
The numbers are in docs/BENCHMARKS.md: "Sentence search on one large index" for gains, and "One search per tool on short
and long histories" for growth."""
import sys
import svgkit as k

THEMES = {
    "dark": dict(fg=k.TEXT, mut="#A8A49C", hot=k.HOT, rest="#7D7972", line="#2F2E2D", box="#141519"),
    "light": dict(fg=k.INK, mut="#5F5B55", hot="#C2540F", rest="#8A857D", line="#DAD6CF", box="#FFFFFF"),
    "phone": dict(fg=k.TEXT, mut="#A8A49C", hot=k.HOT, rest="#7D7972", line="#2F2E2D", box="#17181C"),
}
END, MIDDLE, WIDE = ' text-anchor="end"', ' text-anchor="middle"', ' style="letter-spacing:0"'


def page(name, theme, w, h, body):
    c = THEMES[theme]
    if theme == "phone":
        body = [f'<rect x=".75" y=".75" width="{w - 1.5}" height="{h - 1.5}" rx="14" fill="{k.NIGHT}" stroke="{k.LINE}" stroke-width="1.5"/>', *body]
    body = "\n".join(body)
    faces = [k.font("S", "Sora", "600", k.LETTERS), k.font("R", "Sora", "400", k.LETTERS)] + [k.font("M", "Fragment Mono", "", k.LETTERS)] * ('class="m"' in body)
    return f"{name}-{theme}.svg", f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">
<style>{''.join(faces)}
.s{{font-family:S,Sora,system-ui,sans-serif;font-weight:600;letter-spacing:-.035em;fill:{c['fg']}}}.r{{font-family:R,Sora,system-ui,sans-serif;fill:{c['mut']}}}.m{{font-family:M,ui-monospace,Consolas,monospace;fill:{c['mut']}}}</style>
{body}
</svg>
"""


def text(cls, x, y, size, said, extra=""):
    return f'<text class="{cls}" x="{x}" y="{y}" font-size="{size}"{extra}>{said}</text>'


def word(cls, x, y, size, entry, fit, extra="", lead=22):
    """Text from words.ini: which entry, and the room it has, as letters x lines x width."""
    return text(cls, x, y, size, "", f'{extra} data-w="{entry}" data-fit="{fit}" data-lead="{lead}"')


def hot(theme):
    return f' style="fill:{THEMES[theme]["hot"]}"'


# How long each version's bar is. A row has its own scale, from zero.
GAINS = [(313597 / 2582881, 1), (.492, .61), (177 / 825, 1), (1, 268 / 972), (1, 14449 / 20325)]


def gains(theme):
    """What the sentence search of 1.23 changed, against 1.22."""
    c, phone, out = THEMES[theme], theme == "phone", []
    w, h, left, bars, wide, pitch, top = (400, 610, 24, 24, 192, 106, 76) if phone else (838, 346, 0, 336, 330, 61, 54)
    # What a row says ends before its bars, or on a phone before the edge, since its bars are below.
    right = w - left
    room = (right if phone else bars - 10) - left - 98
    for i, name in enumerate(("old", "new")):
        x = bars + i * 146
        out.append(f'<rect x="{x}" y="{top - 47}" width="13" height="13" rx="3" fill="{c["hot"] if i else c["rest"]}"/>' + word("s" if i else "r", x + 20, top - 35.5, 14.5, f"gains/{name}", "15x1x118", WIDE))
    for n, both in enumerate(GAINS):
        y, row = top + n * pitch, f"gains/row {n + 1}"
        out += [word("s", left, y + 29, 30 if phone else 33, f"{row}/1", "5x1x90", hot(theme)), word("s", left + 98, y + 15, 17, f"{row}/2", f"25x1x{room}"), word("r", left + 98, y + 34, 14.5, f"{row}/3", f"31x1x{room}")]
        for i, share in enumerate(both):
            b, at = wide * share, y + i * 19 + (48 if phone else 0)
            x = bars + round(b) + 10
            out.append(f'<path d="M{bars} {at}h{b - 4:.1f}a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-{b - 4:.1f}z" fill="{c["hot"] if i else c["rest"]}"/>')
            out.append(word("s" if i else "r", x, at + 12.5, 14.5, f"{row}/{i + 4}", f"20x1x{right - x}", WIDE))
    return page("gains", theme, w, h, out)


def growth(theme):
    """Right answers out of 60, on the same questions, with about 50 chats and with about 475."""
    c = THEMES[theme]
    if theme == "phone":
        w, h, x0, x1, top, step = 400, 446, 104, 272, 170, 9.6
        out = [word("s", 23, 50, 29, "growth/head", "23x1x353"), word("r", 24, 78, 15.4, "growth/under", "44x1x352"),
               word("s", 24, 396, 20, "growth/memhole", "32x1x352", hot(theme)), word("s", 24, 422, 20, "growth/mempalace", "32x1x352")]
    else:
        w, h, x0, x1, top, step = 838, 318, 398, 688, 82, 11.4
        out = [word("s", 0, 62, 34, "growth/head", "13x2x310", lead=40), word("r", 1, 140, 17.5, "growth/under", "26x2x310", lead=25),
               word("s", 1, 232, 21, "growth/memhole", "27x1x310", hot(theme)), word("s", 1, 262, 21, "growth/mempalace", "27x1x310")]
    at = lambda right: top + (60 - right) * step
    for x, label in ((x0, "left"), (x1, "right")):
        out.append(f'<path d="M{x} {top - 36}V{at(43) + 22:.1f}" stroke="{c["line"]}" stroke-width="1.5"/>' + word("r", x, top - 48, 15 if theme == "phone" else 16, f"growth/{label}", f"20x1x{x1 - x0 - 10}", MIDDLE))
    for name, a, b, colour, wide, big in (("MemPalace", 55, 43, c["rest"], 3, 24), ("memhole", 59, 58, c["hot"], 5, 32)):
        out.append(f'<path d="M{x0} {at(a):.1f}L{x1} {at(b):.1f}" stroke="{colour}" stroke-width="{wide}" stroke-linecap="round"/>')
        out += [f'<circle cx="{x}" cy="{at(v):.1f}" r="{wide + 3}" fill="{colour}"/>' for x, v in ((x0, a), (x1, b))]
        ours = name == "memhole"
        out.append(text("s", x0 - 18, at(a) + (-9 if ours else 17), big * .72, f"{100 * a / 60:.1f}%", END + hot(theme) * ours))
        out.append(text("s", x1 + 18, at(b) + 7, big, f"{100 * b / 60:.1f}%", hot(theme) * ours) + text("r", x1 + 19, at(b) + 31, 16, name))
    return page("growth", theme, w, h, out)


def how(theme):
    """One search, from the question to the messages: core/search.ts, the default depth."""
    c, w, h = THEMES[theme], 838, 236
    out = [f'<defs><marker id="a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.500" markerHeight="5.500" orient="auto"><path d="M0 0L10 5L0 10z" fill="{c["hot"]}"/></marker></defs>']

    def box(x, y, bw, bh, name, fit, last=False):
        out.append(f'<rect x="{x}" y="{y}" width="{bw}" height="{bh}" rx="10" fill="{c["box"]}" stroke="{c["hot"] if last else c["line"]}" stroke-width="{2 if last else 1.5}"/>')
        out.append(word("s", x + 16, y + 34, 19, f"how/{name}", f"{(bw - 32) // 10}x1x{bw - 26}") + word("r", x + 16, y + 60, 15.2, f"how/{name} under", f"{fit}x{bw - 26}"))

    def arrow(d, head=' marker-end="url(#a)"'):
        out.append(f'<path d="{d}" fill="none" stroke="{c["hot"]}" stroke-width="2.2"{head}/>')
    if theme == "phone":
        w, h = 400, 572
        box(20, 20, 360, 98, "ask", "38x2")
        out.append(word("m", 201, 144, 13, "how/label", "20x1x180", ' letter-spacing="1.500"' + MIDDLE))
        box(20, 166, 172, 98, "meaning", "17x2")
        box(208, 166, 172, 98, "exact", "17x2")
        box(20, 306, 360, 98, "second", "38x2")
        box(20, 446, 360, 106, "found", "38x2", True)
        for x, y in ((98, 119), (302, 119), (98, 265), (302, 265), (200, 405)):
            arrow(f"M{x} {y}V{y + (41 if y < 200 else 35)}")
    else:
        out.append(word("m", 207, 14, 13, "how/label", "20x1x180", ' letter-spacing="1.500"') + f'<path d="M392 9.500H837" stroke="{c["line"]}" stroke-width="1.5"/>')
        box(1, 34, 172, 200, "ask", "16x6")
        box(207, 34, 204, 92, "meaning", "22x2")
        box(207, 142, 204, 92, "exact", "22x2")
        box(445, 34, 176, 200, "second", "17x6")
        box(655, 34, 182, 200, "found", "18x6", True)
        for d in ("M174 134C188 134 180 80 194 80H203", "M174 134C188 134 180 188 194 188H203", "M412 80C426 80 418 134 432 134H441", "M622 134H651"):
            arrow(d)
        arrow("M412 188C426 188 418 134 432 134", "")
    return page("how", theme, w, h, out)


if __name__ == "__main__":
    k.save(dict(globals()[name](theme) for name in sys.argv[1:] or ["gains", "growth", "how"] for theme in THEMES))
