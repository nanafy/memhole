"""What every README picture shares: the site's colours, its fonts inside the file, motion written as CSS, the words of
words.ini, and the checks before a file is written: no private word in it, every line in its room, every letter in its fonts.
GitHub plays CSS motion inside an SVG and loads nothing from outside it, so fonts and pictures travel in the file.
needs: pip install playwright, then playwright install chromium"""
import base64, configparser, os, re, urllib.parse, urllib.request
from pathlib import Path
from xml.etree import ElementTree
from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent.parent
NIGHT, TEXT, DIM, HOT, INK = "#0B0C0F", "#EDE9E2", "#8E8A83", "#FF8F3F", "#0E0D0C"
GREEN, LINE = "#55D990", "#2A2A2D"
EASE = "cubic-bezier(.5,0,.15,1)"
# Google Fonts answers with a woff2 of exactly the letters in text= when the browser it sees can read one.
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
# A face that shows words from words.ini holds all of these, so a new word never needs a new font.
LETTERS = "".join(map(chr, range(32, 127))) + "·’‘“”…–→×✓"
WORDS = configparser.ConfigParser(interpolation=None, delimiters="=", comment_prefixes="#")
WORDS.optionxform = str
WORDS.read(Path(__file__).parent / "words.ini", encoding="utf-8")
# A folder on somebody's disk: a drive, or a home folder as Unix, Git Bash and a terminal's header write it.
FOLDER = re.compile(r"(?<!\w)(?:[a-z]:|~)[\\/]|/(?:users|home)/", re.I)
# The person's name, their plan, and how much of it is used up. Whole words, or a user called "me" could never write "memory".
NAMES = re.compile("|".join(rf"(?<!\w){n}(?!\w)" for n in [*map(re.escape, filter(None, map(os.environ.get, ("USERNAME", "USER")))),
                                                          "Claude (?:Max|Pro)", "Ultra", "(?:weekly|session|usage) limit"]), re.I)
_fonts = {}


def _get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30).read()


def font(name, family, weights, text):
    """@font-face rules for `family` that hold only the letters of `text`, under the short name `name`."""
    letters = "".join(sorted(set(text) - {"\n"}))
    key = (family, weights, letters)
    if key not in _fonts:
        css = _get(f"https://fonts.googleapis.com/css2?family={family.replace(' ', '+')}{':wght@' + weights if weights else ''}"
                   f"&text={urllib.parse.quote(letters)}").decode()
        faces = {}
        for block in re.findall(r"@font-face \{(.*?)\}", css, re.S):
            url = re.search(r"url\((https:[^)]+)\)", block).group(1)
            faces.setdefault(url, []).append(int(re.search(r"font-weight: (\d+)", block).group(1)))
        # A variable font answers with one address for every weight, so it goes in once, over the range it covers.
        _fonts[key] = [(f"{min(w)} {max(w)}" if len(w) > 1 else str(w[0]), base64.b64encode(_get(u)).decode()) for u, w in faces.items()]
    return "".join(f'@font-face{{font-family:{name};font-weight:{w};src:url(data:font/woff2;base64,{d}) format("woff2")}}' for w, d in _fonts[key])


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def num(v):
    return f"{v:.2f}".rstrip("0").rstrip(".") or "0"


def frames(name, total, stops):
    """@keyframes from [(second, css)] over a loop of `total` seconds. Each stop is eased into with EASE."""
    body = "".join(f"{num(100 * t / total)}%{{{css}}}" for t, css in stops)
    return f"@keyframes {name}{{{body}}}"


def fold(text, letters, room, where):
    """The text on as few lines of at most `letters` letters as it takes, and those as even as they come."""
    def lay(width):
        lines = []
        for part in text.split("\n"):
            lines.append("")
            for word in part.split():
                if lines[-1] and len(lines[-1]) + 1 + len(word) > width:
                    lines.append("")
                lines[-1] = f"{lines[-1]} {word}".strip()
        return lines
    # A forced break only counts where there is room for a second line.
    text = text if room > 1 else " ".join(text.split())
    best = lay(letters)
    if len(best) > room or max(map(len, best)) > letters:
        raise SystemExit(f"words.ini, {where}: '{text}' is too long. There is room for {room} line{'s' * (room > 1)} of {letters} letters.")
    while letters > 1 and len(lay(letters - 1)) == len(best) and max(map(len, lay(letters - 1))) < letters:
        letters -= 1
    # A dot between two names has no work at the start or the end of a line.
    return [line.strip(" ·") for line in lay(letters)]


def fill(svg):
    """Put words.ini into every <text> that names an entry with data-w: "section/entry", or "section/entry/2" for the second
    part of a row cut by |. data-fit is the room it has, as letters x lines x width, and data-lead the step from line to line.
    The letters say where a line breaks. The width, in the picture's units, is what `drawn` holds every line to."""
    def put(m):
        tag, (section, entry, *part) = m[1], m[2].split("/")
        text = WORDS[section][entry].strip()
        text = text.split("|")[int(part[0]) - 1].strip() if part else text
        if "data-fit" not in tag:
            return f"{tag}{esc(text)}</text>"
        if not (room := re.search(r'data-fit="(\d+)x(\d+)x\d', tag)):
            raise SystemExit(f"[{section}] {entry}: data-fit has to be letters x lines x width, in {tag}")
        lines = fold(text, int(room[1]), int(room[2]), f"[{section}] {entry}")
        x, lead = re.search(r' x="([^"]+)"', tag)[1], re.search(r'data-lead="([^"]+)"|$', tag)[1] or 0
        return tag + "".join(f'<tspan x="{x}" dy="{lead if n else 0}">{esc(l)}</tspan>' for n, l in enumerate(lines)) + "</text>"
    return re.sub(r'(<text\b[^>]*\bdata-w="([^"]+)"[^>]*>).*?</text>', put, svg, flags=re.S)


def private(text):
    """The first thing in a text that names the person, their account or a folder on a disk, if there is one."""
    return FOLDER.search(text) or NAMES.search(text)


MEASURE = """async () => {
  await Promise.all([...document.fonts].map(f => f.load()));
  return [[...document.querySelectorAll('text')].map(t => t.textContent), [...document.querySelectorAll('[data-fit] tspan')].map(l =>
    [l.parentNode.dataset.w, l.textContent, Math.ceil(l.getComputedTextLength()), +l.parentNode.dataset.fit.split('x')[2]])];
}"""


def drawn(files):
    """Draw every file in a browser, and stop where a line is wider than its room, or the fonts in the file lack a letter."""
    with sync_playwright() as p:
        page = p.chromium.launch().new_page()
        ask = page.context.new_cdp_session(page).send
        for path, svg in files.items():
            page.set_content(svg)
            texts, lines = page.evaluate(MEASURE)
            for entry, line, wide, room in lines:
                if wide > room:
                    raise SystemExit(f"{path.name}, {entry}: '{line}' is {wide} wide, and there is room for {room}. Nothing is written.")
            ask("DOM.enable"), ask("CSS.enable")
            top = ask("DOM.getDocument", {"depth": 0})["root"]["nodeId"]
            for text, node in zip(texts, ask("DOM.querySelectorAll", {"nodeId": top, "selector": "text"})["nodeIds"]):
                if not all(f["isCustomFont"] for f in ask("CSS.getPlatformFontsForNode", {"nodeId": node})["fonts"]):
                    raise SystemExit(f"{path.name}: '{text}' has a letter that the fonts in the file do not. Nothing is written.")


def save(files):
    """Put the words into every file of {path: svg} and write them all, or none of them when one has a fault."""
    files = {OUT / path: fill(svg) for path, svg in files.items()}
    for path, svg in files.items():
        plain = re.sub(r"base64,[A-Za-z0-9+/=]+", "", svg)
        if found := FOLDER.search(plain) or NAMES.search(" ".join(re.findall(r">([^<]+)<", plain))):
            raise SystemExit(f"{path.name}: '{found[0]}' is in the file. Nothing is written.")
        # A page reads its pictures as strict XML, and the browser check below forgives what that does not.
        try:
            ElementTree.fromstring(svg)
        except ElementTree.ParseError as fault:
            raise SystemExit(f"{path.name} is not whole: {fault}. Nothing is written.")
    drawn(files)
    for path, svg in files.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(svg, encoding="utf-8", newline="\n")
        print(f"{path.relative_to(OUT).as_posix()}  {len(svg.encode()) // 1024} KB")
