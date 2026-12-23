"""Put the words of words.ini into the README's pictures. This is all it takes to change a word.

usage: python words.py"""
import svgkit as k

files = {path: path.read_text(encoding="utf-8") for path in sorted([*k.OUT.glob("*.svg"), *k.OUT.glob("clips/*.svg")])}
new = {path: svg for path, svg in files.items() if k.fill(svg) != svg}
if new:
    k.save(new)
else:
    print("Every picture already has these words.")
