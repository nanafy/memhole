const CJK = /[　-〿぀-ヿ㐀-鿿豈-﫿＀-￯]/u;

export function joinItems(items) {
  const its = items.filter((it) => it.str != null).map((it) => {
    const [a, b, c, d, x, y] = it.transform;
    const len = Math.hypot(a, b) || 1;
    return { str: it.str, eol: it.hasEOL, rtl: it.dir === "rtl", x, y, w: it.width, size: Math.hypot(c, d) || len, ux: a / len, uy: b / len };
  });
  for (let i = 0; i < its.length; i++) {
    if (!its[i].rtl) continue;
    let j = i;
    while (j + 1 < its.length && (its[j + 1].rtl || (!its[j + 1].str.trim() && its[j + 2]?.rtl)) && Math.abs(its[j + 1].y - its[i].y) < 0.5 * its[i].size && !its[j].eol) j++;
    if (j > i && its[j].x > its[i].x) {
      const eol = its[j].eol;
      its[j].eol = false;
      its.splice(i, j - i + 1, ...its.slice(i, j + 1).reverse());
      its[j].eol = eol;
    }
    i = j;
  }
  let out = "", last = "", prev = null;
  const put = (s) => { if (s) { out += s; last = s.at(-1); } };
  for (const it of its) {
    if (!it.str) { if (it.eol && last !== "\n") put("\n"); prev = null; continue; }
    if (prev && it.str === prev.str && Math.hypot(it.x - prev.x, it.y - prev.y) < 0.2 * it.size) continue;
    const endsInSpace = /\s/.test(last);
    if (prev && !endsInSpace && !/^\s/.test(it.str)) {
      let sep = "\n";
      const big = Math.max(it.size, prev.size), dx = it.x - prev.x, dy = it.y - prev.y;
      if (CJK.test(last) && CJK.test(it.str[0]) && Math.hypot(dx, dy) < 2.5 * big) sep = "";
      else if (prev.eol) sep = "\n";
      else if (Math.abs(it.ux - prev.ux) < 0.01 && Math.abs(it.uy - prev.uy) < 0.01) {
        const along = dx * it.ux + dy * it.uy;
        const gap = it.rtl && prev.rtl ? -along - it.w : along - prev.w;
        const across = Math.abs(dy * it.ux - dx * it.uy);
        if (gap > -0.5 * big && gap < 0.15 * big && across < big) sep = "";
        else if (across < 0.5 * big) sep = " ";
      }
      put(sep);
    } else if (prev?.eol && !endsInSpace) put("\n");
    put(it.str);
    prev = it;
  }
  if (prev?.eol) put("\n");
  return foldCompat(out.replace(/(?<=\p{L}\p{Ll})-\n(?=\p{Ll})/gu, ""));
}

export function foldCompat(s) {
  return s.replace(/[⺀-⿟豈-﫿＀-￯ﬀ-ﬆ]+/gu, (run) => run.normalize("NFKC")).normalize("NFC");
}

export function usefulTitle(title, stem) {
  const t = foldCompat(String(title ?? "").replace(/\s+/g, " ").trim());
  if (t.length < 2 || !/\p{L}/u.test(t) || t.toLowerCase() === stem.toLowerCase()) return null;
  if (/^(microsoft (word|excel|powerpoint) - |untitled(\s*\d*)$|document\d*$)|\.(docx?|xlsx?|pptx?|indd|pdf|tex|dvi)$/i.test(t)) return null;
  return t;
}
