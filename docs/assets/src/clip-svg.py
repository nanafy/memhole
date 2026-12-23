"""Turn real terminal recordings into the README's clips: an SVG that replays the screen as text, sharp at any size.

usage: python clip-svg.py <folder of .cast files> [clip name ...]      every clip in clips.json when none is named

Each clip in clips.json is one or more parts. A part is a cast from record-claude.mjs with its .marks.json beside it, and:
  window   what the window bar says, as an entry under [window] in words.ini
  ring     the phrases to circle, one after another, as they read on the last screen, where each has to stand once
  zoom     how far the camera goes in on a ring at most, when it goes in at all; the other lines lose their ends meanwhile
  type, wait, mark   the seconds a stretch lasts in the clip: typing, thinking, and from the answer to memhole's tick
  watch    true to bring the camera to the last ring's place before its words appear, so the change happens in view
  foot     false to leave out the rows under the input box
Clip-wide: rows (how many the window shows, as many as it needs when left out), and from (the second of the loop it opens
on, so that of two clips side by side one already shows its answer).
A clip with a section of its own in words.ini gets that caption above the window. The caption is part of the picture, so
clips stand in pairs on a desktop and one under another on a phone, which a table on GitHub does not do.
Nothing on the screen is reworded. Three things are left out: everything above the first question, since the start-up header
names the plan and the folder, everything before the first typed letter, and the lines Claude Code adds about itself (ADS)."""
import itertools, json, re, sys, tempfile
from math import cos, pi, sin
from pathlib import Path
from playwright.sync_api import sync_playwright
import svgkit as k

CW, CH, SIZE, PAD, BAR = 10, 22, 17.07, 22, 40
# Frames a second, the height of a caption, the seconds between two rings, and how long the last screen stays after them.
FPS, CAP, EACH, HOLD = 24, 122, 2.4, 3
# The ANSI colours an agent asks for by number, as Windows Terminal draws them.
ANSI = ["#0C0C0C", "#E7766B", "#55D990", "#E5C07B", "#6CA8F0", "#C58AF9", "#61C7D6", "#CCCCCC",
        "#767676", "#FF8F85", "#7DE8AE", "#F2D08B", "#8FC1FF", "#D9A8FF", "#86DCE8", "#F2F2F2"]
PAGE = '<!doctype html><meta charset="utf-8"><script src="https://cdn.jsdelivr.net/combine/npm/@xterm/xterm@5.5.0/lib/xterm.js,npm/@xterm/addon-unicode11@0.8.0/lib/addon-unicode11.js"></script><div id="t"></div>'
REPLAY = """async ([cols, rows, events]) => {
  const term = new Terminal({cols, rows, allowProposedApi: true});
  term.open(document.getElementById('t'));
  term.loadAddon(new Unicode11Addon.Unicode11Addon());
  term.unicode.activeVersion = '11';
  const table = [], index = new Map(), screens = [];
  let last = '';
  for (const [t, , data] of events) {
    await new Promise(r => term.write(data, r));
    const b = term.buffer.active, now = [];
    for (let y = 0; y < rows; y++) {
      const line = b.getLine(b.viewportY + y), runs = [];
      let plain = false;
      for (let x = 0; x < cols; x++) {
        const c = line.getCell(x);
        if (!c) continue;
        const colour = (rgb, pal, v) => rgb ? '#' + v.toString(16).padStart(6, '0') : pal ? v : null;
        const st = [colour(c.isFgRGB(), c.isFgPalette(), c.getFgColor()), colour(c.isBgRGB(), c.isBgPalette(), c.getBgColor()),
          +!!c.isBold(), +!!c.isDim(), +!!c.isItalic(), +!!c.isUnderline(), +!!c.isStrikethrough(), +!!c.isInverse()].join('|');
        // A wide sign or an emoji ends its run, so what follows stands at its own column. Its second half is a blank cell.
        const p = runs[runs.length - 1], sign = c.getChars() || ' ';
        if (plain && p[2] === st) p[1] += sign;
        else runs.push([x, sign, st]);
        plain = c.getWidth() === 1 && sign.length === 1;
      }
      const key = JSON.stringify(runs);
      if (!index.has(key)) { index.set(key, table.length); table.push(runs); }
      now.push(index.get(key));
    }
    if (now.join() !== last) { screens.push([t, now]); last = now.join(); }
  }
  return {table, screens};
}"""


def colour(v, fallback):
    if v in ("", "null"):
        return fallback
    if v.startswith("#"):
        return v
    n = int(v)
    if n < 16:
        return ANSI[n]
    if n > 231:
        return "#" + f"{8 + 10 * (n - 232):02x}" * 3
    return "#" + "".join(f"{0 if c == 0 else 55 + 40 * c:02x}" for c in ((n - 16) // 36, (n - 16) // 6 % 6, (n - 16) % 6))


# Signs no open terminal font draws, as strokes in a cell of 10 by 22. "f" fills the shape.
def _star(spokes, width, reach=3.9):
    at = [(cos(pi / 2 + 2 * pi * i / spokes), sin(pi / 2 + 2 * pi * i / spokes)) for i in range(spokes)]
    return "".join(f"M{k.num(5 + 1.1 * x)} {k.num(11 - 1.1 * y)}L{k.num(5 + reach * x)} {k.num(11 - reach * y)}" for x, y in at), width


SIGNS = {"✻": _star(6, 1.7), "✢": _star(4, 1.6), "✶": _star(6, 1.2), "✽": _star(6, 2.3), "✳": _star(8, 1.3),
         "⏵": ("M2.4 6.5L8.6 11L2.4 15.5z", "f"), "⎿": ("M3 4V14H9", 1.3), "↳": ("M3 5V13H8M6 10.6L8.6 13L6 15.4", 1.3),
         "∷": ("M2.6 8h.01M7.4 8h.01M2.6 14h.01M7.4 14h.01", 2.1), "⚠": ("M5 4.6L9.6 14.6H.4zM5 8.4V11.4M5 13h.01", 1.2),
         "╭": ("M5 22V15Q5 11 9 11H10", 1.2), "╮": ("M5 22V15Q5 11 1 11H0", 1.2), "╰": ("M5 0V7Q5 11 9 11H10", 1.2), "╯": ("M5 0V7Q5 11 1 11H0", 1.2),
         "│": ("M5 0V22", 1.2), "└": ("M5 4V12H9.4", 1.2), "▎": ("M0 0H2.5V22H0z", "f"), "█": ("M0 0H10V22H0z", "f"),
         "⏺": ("M5 7.4a3.6 3.6 0 1 1-.01 0z", "f"), "☐": ("M1 7H9V15H1z", 1.1), "☒": ("M1 7H9V15H1zM3 9L7 13M7 9L3 13", 1.1), "✔": ("M1.4 11.4L4 14.2L8.8 7.4", 1.8)}


class Screen:
    """The styles and letters one clip uses, and how a row of runs becomes SVG."""
    def __init__(self):
        self.styles, self.letters = {}, set()

    def css(self, name):
        fg, bg, bold, dim, italic, under, strike, inverse = name.split("|")
        ink = colour(bg, k.NIGHT) if inverse == "1" else colour(fg, k.TEXT)
        return f"fill:{ink};color:{ink}" + "".join(rule for on, rule in (
            (bold, ";font-weight:700"), (dim, ";opacity:.6"), (italic, ";font-style:italic"),
            (under, ";text-decoration:underline"), (strike, ";text-decoration:line-through")) if on == "1")

    def row(self, runs, cols):
        out, bands = [], []
        for x, text, style in runs:
            fg, bg, *_, inverse = style.split("|")
            back = colour(fg, k.TEXT) if inverse == "1" else colour(bg, None)
            if back and x < cols:
                end = min(cols, x + len(text))
                if bands and bands[-1][1] == x and bands[-1][2] == back:
                    bands[-1][1] = end
                else:
                    bands.append([x, end, back])
        # A band is a little taller than its row, or a hairline shows between two rows of one colour when the picture is scaled.
        out += [f'<rect x="{a * CW}" y="-.4" width="{(b - a) * CW}" height="{CH + .8}" fill="{back}"/>' for a, b, back in bands]
        for x, text, style in runs:
            text = text[:max(0, cols - x)]
            if not text.strip():
                continue
            cls = self.styles.setdefault(self.css(style), f"c{len(self.styles)}")
            for m in re.finditer(r"─+", text):
                out.append(f'<path class="{cls} s" stroke-width="1.2" d="M{(x + m.start()) * CW} 11h{len(m.group()) * CW}"/>')
            for i, ch in enumerate(text):
                if ch in SIGNS:
                    d, w = SIGNS[ch]
                    out.append(f'<path class="{cls}{"" if w == "f" else " s"}"{"" if w == "f" else f" stroke-width={chr(34)}{w}{chr(34)}"} transform="translate({(x + i) * CW})" d="{d}"/>')
            # Words that stand more than one space apart start at their own column, so no space adds up to a drift.
            for m in re.finditer(r"[^\s─" + re.escape("".join(SIGNS)) + r"]+(?: [^\s─" + re.escape("".join(SIGNS)) + r"]+)*", text):
                self.letters.update(m.group())
                out.append(f'<text class="{cls}" x="{(x + m.start()) * CW}" y="16.4">{k.esc(m.group())}</text>')
        return "".join(out)


def replay(casts):
    done = {}
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
        page_file = Path(tmp) / "t.html"
        page_file.write_text(PAGE, encoding="utf-8")
        browser = p.chromium.launch()
        for cast in casts:
            lines = cast.read_text(encoding="utf-8").splitlines()
            head, events = json.loads(lines[0]), [json.loads(l) for l in lines[1:]]
            page = browser.new_page()
            page.goto(page_file.as_uri(), wait_until="networkidle")
            r = page.evaluate(REPLAY, [head["width"], head["height"], events])
            page.close()
            r.update(cols=head["width"], rows=head["height"], marks=json.loads(cast.with_suffix(".marks.json").read_text(encoding="utf-8")))
            done[cast.stem] = r
    return done


def words(take, row):
    """A row as text with one letter a column, so a place in it is a column on the screen."""
    line = ""
    for x, text, _ in take["table"][row]:
        line = line[:x] + text
    return line


def squash(s):
    return re.sub(r"\s+", "", s)


# What Claude Code says for itself while an answer is on its way: its extras, and how much of the plan is used up.
ADS = re.compile(r"/buddy|You've used \d+% of your .*")


def shows(take, row):
    """Whether a row has anything to see: a letter, or a band of colour behind a blank."""
    return any(text.strip() or style.split("|")[1] not in ("null", "") or style[-1] == "1" for _, text, style in take["table"][row])


def only_chat(take, shots, foot):
    """The shots with only the chat on them, from its first written row to its last, so it starts at the top of the window. The
    rows above the first question go, since the start-up header names the plan and the folder, and ADS go blank. Without `foot`,
    the rows under the input box go too: Codex names the folder there. A screen without that box or the question shows less."""
    if [] not in take["table"]:
        take["table"].append([])
    blank, ask = take["table"].index([]), squash(take["marks"][0]["question"])[:16]
    # With several questions in a cast the clip shows the last one, so the first was sent long ago.
    asked, out = len(take["marks"]) > 1, []
    for t, screen in shots:
        lines = [words(take, r).strip() for r in screen]
        end = len(screen) if foot else max((i for i, l in enumerate(lines) if l.startswith("──")), default=-1) + 1
        # The header stands above all talk. A folder named further down is part of the chat, and save refuses to write that.
        talk = next((i for i, l in enumerate(lines[:end]) if re.match("[❯›●•⏺]", l)), end)
        header = max((i for i, l in enumerate(lines[:talk]) if k.private(l) and not ADS.fullmatch(l)), default=-1) + 1
        prompts = [(i, squash(l)[1:]) for i, l in enumerate(lines) if re.match("[❯›]", l)]
        first = next((i for i, l in prompts if l and (l.startswith(ask) or ask.startswith(l))), None)
        # A question that is sent stands above the input box. One that is gone after that has scrolled off, and the header with it.
        asked = asked or first is not None and prompts[-1][0] > first
        if first is None:
            first = header if asked else prompts[-1][0] if prompts else len(screen)
        # The rule over Claude Code's input box, or the empty row of grey that Codex draws over a question.
        if 0 < first < len(screen) and (lines[first - 1].startswith("──") or not lines[first - 1] and shows(take, screen[first - 1])):
            first -= 1
        kept = [i for i in range(first, end) if shows(take, screen[i]) and not ADS.fullmatch(lines[i])]
        out.append((t, [blank if ADS.fullmatch(lines[i]) else screen[i] for i in range(kept[0], kept[-1] + 1)] if kept else []))
    return out


def find(take, screen, phrase, must=True):
    """Where a phrase stands on a screen, joined over line breaks: (row, first column, end column) for each of its rows."""
    cells = [(ch, y, x) for y, r in enumerate(screen) for x, ch in enumerate(words(take, r)) if not ch.isspace()]
    want, said = squash(phrase), "".join(c[0] for c in cells)
    if must and said.count(want) != 1:
        raise SystemExit(f"'{phrase}' has to be on the last screen once, and is there {said.count(want)} times:\n" + "\n".join(words(take, r).rstrip() for r in screen))
    if want not in said:
        return None
    hit = cells[said.index(want):][:len(want)]
    return [(row, *(f(x for _, y, x in hit if y == row) + n for f, n in ((min, 0), (max, 1)))) for row in sorted({y for _, y, _ in hit})]


def outline(rows):
    """A line with round corners around the words of a phrase, from (top, bottom, left, right) for each of its rows. Rows that do
    not meet, because one ends before the other starts or an empty line stands between, get a line each."""
    for n, (a, b) in enumerate(zip(rows, rows[1:]), 1):
        if b[0] > a[1] or b[2] > a[3] or a[2] > b[3]:
            return outline(rows[:n]) + outline(rows[n:])
    # Rows meet halfway, the first and the last have 2 to spare, and every side stands 7 off the words.
    rows = [(top - 2 * (n == 0), foot + 2 * (n == len(rows) - 1), a - 7, b + 7) for n, (top, foot, a, b) in enumerate(rows)]
    corners = [(x, y) for top, foot, _, x in rows for y in (top, foot)] + [(x, y) for top, foot, x, _ in rows[::-1] for y in (foot, top)]
    d = ""
    for (px, py), (x, y), (nx, ny) in zip(corners[-1:] + corners, corners, corners[1:] + corners[:1]):
        (ax, ay), (bx, by) = (px - x, py - y), (nx - x, ny - y)
        a, b = abs(ax + ay), abs(bx + by)
        # A corner is 7 round, or half of the shorter side beside it. A side has no length where two rows end alike.
        r = min(7, a / 2, b / 2)
        if r:
            d += f"{'L' if d else 'M'}{k.num(x + ax / a * r)} {k.num(y + ay / a * r)}Q{k.num(x)} {k.num(y)} {k.num(x + bx / b * r)} {k.num(y + by / b * r)}"
    return d + "z"


def timeline(take, part):
    """[(clip second, chat)], when the answer is whole and when all is done. Each stretch of the cast is squeezed into its length."""
    mark = take["marks"][-1]
    start, sent, done = mark["typed"] + 0.06, mark["sent"], mark["done"]
    tick = max(done, mark.get("until") or done)
    # The answer is done when nothing but memhole's own mark still changes. The recorder's "done" is the last change of all.
    still = lambda s: [l for l in (words(take, r).rstrip() for r in s) if l and not re.search(r"mem(:| ✓)", l)]
    screens = [(t, s) for t, s in take["screens"] if t <= tick + 0.4]
    end = still(screens[-1][1])
    done = min(done, next(t for t, s in screens if t > sent and still(s) == end))
    # A turn ends with its answer, so that is the last bullet. It starts where the bullet's first line, or the beginning of it, comes to
    # stay: an earlier bullet may open with the same words and go on with others, and a line gone for under .3 s is being redrawn.
    head = next((squash(l) for l in reversed(end) if re.match(r"\s*[●•⏺] ", l)), "")
    opened = lambda s: head != "" and any(l == head or len(l) > 4 and head.startswith(l) for l in (squash(words(take, r)) for r in s))
    runs = [(ok, next(g)[0]) for ok, g in itertools.groupby(((t, opened(s)) for t, s in screens if sent < t <= done), lambda x: x[1])]
    answer = max((t for (ok, t), (_, gone) in zip(runs, [(0, 0)] + runs) if ok and t - gone > 0.3), default=done - 1)
    clock, spans = 0.0, []
    for a, b, length in [(start, sent, part.get("type", 1.8)), (sent, answer, part.get("wait", 2.2)), (answer, done, 1.4), (done, tick, part.get("mark", 1.6))]:
        length = length if b > a + 0.05 else 0
        spans.append((a, b, clock, length))
        clock += length

    def when(t):
        for a, b, c, length in spans:
            if t <= b:
                return c + (length * max(0, t - a) / (b - a) if length else 0)
        return clock
    # Of several screens that fall in one frame, the last one is shown.
    shots = {round(when(max(t, start)) * FPS) / FPS: s for t, s in screens}
    return only_chat(take, shots.items(), part.get("foot", True)), when(done), clock


def build(name, spec, takes):
    ink = Screen()
    clock, spans, cams, rings, titles, css = 0.0, {}, [], [], [], []
    cols = max(takes[p["cast"]]["cols"] for p in spec["parts"])
    parts = [(p, takes[p["cast"]], *timeline(takes[p["cast"]], p)) for p in spec["parts"]]
    rows = spec.get("rows") or max(len(s) for _, _, shown, _, _ in parts for _, s in shown)
    W, H = cols * CW + 2 * PAD, rows * CH + 2 * 12
    top = CAP if k.WORDS.has_section(name) else 0
    for part, take, shown, settled, end in parts:
        last, shift = shown[-1][1], lambda s: max(0, len(s) - rows)
        wide, turn = (0, 0, 1), clock + settled + 0.25
        cams.append((clock, wide))
        phrases = [said] if isinstance(said := part.get("ring", []), str) else said
        for phrase in phrases:
            at, off = find(take, last, phrase), shift(last)
            if at[0][0] < off:
                raise SystemExit(f"{name}: '{phrase}' is above the window; give the clip more rows")
            lines = [((y - off) * CH, (y - off + 1) * CH, a * CW, b * CW) for y, a, b in at]
            left, right = min(l[2] for l in lines) - 7, max(l[3] for l in lines) + 7
            # A ring waits until its words are on the screen. With watch, the camera is already there when the last ones appear.
            seen = clock + next(t for t, s in shown if find(take, s, phrase, must=False)) + 0.15
            if not (part.get("watch") and phrase is phrases[-1]):
                turn = max(turn, seen)
            cams.append((turn, cams[-1][1]))
            # The phrase stays whole, so a wide one gets less zoom, and none when that would show little more.
            zoom = min(part.get("zoom", 1), W / (right - left + 2 * PAD))
            zoom = zoom if zoom >= 1.3 else 1
            vw, vh = W / zoom, H / zoom
            cx, cy = PAD + (left + right) / 2, 12 + (lines[0][0] + lines[-1][1]) / 2
            # The view keeps the left edge of the text when the ring allows it, so lines read from their start.
            x = 0 if PAD + right + 16 <= vw else min(max(0, cx - vw / 2), W - vw)
            y = min(max(0, cy - vh / 2), H - vh)
            cams.append((turn + 0.75, (x, y, zoom)))
            rings.append((outline(lines), max(turn + 0.45, seen)))
            turn = rings[-1][1] - 0.45 + EACH
        stop = max(clock + end, turn - EACH) + HOLD
        rings = [(r[0], r[1], stop) if len(r) == 2 else r for r in rings]
        cams += [(stop - 0.7, cams[-1][1]), (stop, wide)]
        for i, (t, s) in enumerate(shown):
            until = clock + shown[i + 1][0] if i + 1 < len(shown) else stop
            for y, r in enumerate(s[shift(s):]):
                if shows(take, r):
                    runs = spans.setdefault((part["cast"], y, r), [])
                    if runs and abs(runs[-1][1] - (clock + t)) < 1e-6:
                        runs[-1][1] = until
                    else:
                        runs.append([clock + t, until])
        titles.append((part["window"], clock, stop))
        clock = stop
    total = clock
    # Rows that come and go together share one group and one animation.
    groups = {}
    for (cast, y, r), runs in spans.items():
        groups.setdefault(tuple((round(a, 3), round(b, 3)) for a, b in runs), []).append((y, takes[cast]["table"][r]))
    body = []
    # Group times are rounded, so the end is met to within a hundredth of a second. A frame is four times that.
    for n, (runs, items) in enumerate(sorted(groups.items())):
        stops = [] if runs[0][0] <= 0 else [(0, "visibility:hidden")]
        for a, b in runs:
            stops.append((a, "visibility:visible"))
            if b < total - .01:
                stops.append((b, "visibility:hidden"))
        drawn = "".join(f'<g transform="translate(0 {y * CH})">{ink.row(r, (W - 2 * PAD) // CW)}</g>' for y, r in sorted(items, key=lambda i: i[0]))
        if stops == [(0, "visibility:visible")]:
            body.append(f"<g>{drawn}</g>")
            continue
        css.append(k.frames(f"k{n}", total, stops) + f".k{n}{{animation-name:k{n}}}")
        body.append(f'<g class="v k{n}{" z" if runs[-1][1] >= total - .01 else ""}">{drawn}</g>')
    css.append(k.frames("cam", total, [(t, f"transform:scale({z}) translate({k.num(-x)}px,{k.num(-y)}px)") for t, (x, y, z) in cams]))
    marks, bar = [], []
    # The dash is a little longer than the line, or it ends in a notch. The gap is longer still, or a dot shows before it starts.
    for n, (d, a, b) in enumerate(rings):
        css.append(k.frames(f"r{n}", total, [(0, "stroke-dashoffset:1.02;fill-opacity:0"), (a, "stroke-dashoffset:1.02;fill-opacity:0"), (a + 0.5, "stroke-dashoffset:0;fill-opacity:.13"), (b - 0.5, "stroke-dashoffset:0;fill-opacity:.13;opacity:1"), (b - 0.2, "stroke-dashoffset:0;opacity:0"), (total, "stroke-dashoffset:1.02;opacity:0")])
                   + f".r{n}{{animation-name:r{n}}}")
        marks.append(f'<path class="ring r{n}{" z" if b == total else ""}" d="{d}" pathLength="1"/>')
    for n, (entry, a, b) in enumerate(titles):
        if len(titles) > 1:
            css.append(k.frames(f"t{n}", total, ([(0, "visibility:hidden")] if a > 0 else []) + [(a, "visibility:visible")] + ([(b, "visibility:hidden")] if b < total - 1e-6 else [])) + f".t{n}{{animation-name:t{n}}}")
        bar.append(f'<text class="{f"v t{n}" if len(titles) > 1 else ""}{" z" if b == total else ""} name" x="{W / 2}" y="27" text-anchor="middle" data-w="window/{entry}" data-fit="40x1x{W - 160}"></text>')
    caption = f'<text class="hd" x="24" y="41" data-w="{name}/head" data-fit="42x1x{W - 48}"></text><text class="sb" x="24" y="71" data-w="{name}/says" data-fit="50x2x{W - 48}" data-lead="25"></text>' if top else ""
    fade = k.frames("dip", total, [(0, "opacity:1"), (0.3, "opacity:0"), (total - 0.25, "opacity:0"), (total, "opacity:1")])
    styles = "".join(f".{c}{{{css_}}}" for css_, c in ink.styles.items())
    T = f"{total:.2f}s"
    # The window's own shape, from a height down to its rounded bottom.
    well = lambda y: f"M1.5 {y}H{W - 1.5}V{BAR + H - 14}a12.5 12.5 0 0 1-12.5 12.5H14a12.5 12.5 0 0 1-12.5-12.5z"
    print(f"  {name}: {total:.1f}s, {len(groups)} groups, {W}x{top + BAR + H}, {rows} rows")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {top + BAR + H}" width="{W}" height="{top + BAR + H}">
<style>{k.font('T', 'Cascadia Mono', '400;700', ''.join(ink.letters))}{k.font('S', 'Sora', '400;600' if top else '400', k.LETTERS)}
text{{font:400 {SIZE}px T,ui-monospace,Consolas,Menlo,monospace}}{styles}.s{{fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round}}
.hd{{font:600 24px S,system-ui,sans-serif;letter-spacing:-.6px;fill:{k.TEXT}}}.sb{{font:400 17.5px S,system-ui,sans-serif;letter-spacing:-.2px;fill:#A8A49C}}
.name{{font:400 17px S,system-ui,sans-serif;fill:{k.DIM}}}.v{{animation:{T} step-end infinite}}.cam{{animation:cam {T} {k.EASE} infinite;transform-origin:0 0}}
.ring{{fill:{k.HOT};fill-opacity:0;stroke:{k.HOT};stroke-width:2.4;stroke-dasharray:1.01 2;animation:{T} ease-out infinite}}.dip{{animation:dip {T} linear infinite;opacity:0}}
{''.join(css)}{fade}{f".v,.cam,.ring,.dip{{animation-delay:-{spec['from']}s}}" if spec.get("from") else ""}
@media (prefers-reduced-motion:reduce){{.v,.cam,.ring,.dip{{animation:none}}.v,.ring{{visibility:hidden}}.z{{visibility:visible}}}}</style>
<rect x=".75" y=".75" width="{W - 1.5}" height="{top + BAR + H - 1.5}" rx="{14 if top else 11}" fill="{'#17181C' if top else k.NIGHT}" stroke="{k.LINE}" stroke-width="1.5"/>{caption}
<g transform="translate(0 {top})">{f'<path d="{well(0)}" fill="{k.NIGHT}"/><path d="M1.5 0H{W - 1.5}" stroke="{k.LINE}"/>' if top else ''}
<path d="M1 {BAR}H{W - 1}" stroke="{k.LINE}" stroke-width="1"/><g fill="#3A3835"><circle cx="24" cy="21" r="5.5"/><circle cx="42" cy="21" r="5.5"/><circle cx="60" cy="21" r="5.5"/></g>
{''.join(bar)}
<svg x="1.5" y="{BAR + 1}" width="{W - 3}" height="{H - 3}" viewBox="0 0 {W - 3} {H - 3}"><g class="cam"><g transform="translate({PAD} 12)">{''.join(body)}{''.join(marks)}</g></g></svg><path class="dip" d="{well(BAR + 1)}" fill="{k.NIGHT}"/></g>
</svg>
"""


if __name__ == "__main__":
    clips = json.loads(Path(__file__).with_name("clips.json").read_text(encoding="utf-8"))
    folder, *names = sys.argv[1:] or [""]
    if not folder or set(names) - set(clips):
        raise SystemExit(f"usage: python clip-svg.py <folder of .cast files> [{' | '.join(clips)}]")
    chosen = {n: clips[n] for n in names or clips}
    takes = replay([Path(folder) / f"{c}.cast" for c in dict.fromkeys(p["cast"] for s in chosen.values() for p in s["parts"])])
    k.save({f"clips/{name}.svg": build(name, spec, takes) for name, spec in chosen.items()})
