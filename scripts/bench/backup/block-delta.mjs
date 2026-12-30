import { openSync, readSync, fstatSync, closeSync } from "node:fs";
import { inputs } from "./input.mjs";

const USAGE = "usage: node block-delta.mjs <older snapshot> <newer snapshot>";
if (process.argv.length !== 4) {
  console.error(USAGE);
  process.exit(2);
}
const [a, b] = inputs(process.argv.slice(2), USAGE);
const UNIT = 64 * 1024;
const SIZES = [64 * 1024, 256 * 1024, 1024 * 1024, 4 * 1024 * 1024, 16 * 1024 * 1024];
const fa = openSync(a, "r"), fb = openSync(b, "r");
const sa = fstatSync(fa).size, sb = fstatSync(fb).size;
const common = Math.min(sa, sb);
const units = Math.ceil(common / UNIT);
const same = new Uint8Array(units);
const CHUNK = 64 * UNIT;
const ba = Buffer.allocUnsafe(CHUNK), bb = Buffer.allocUnsafe(CHUNK);
function fill(fd, buf, want, off) {
  let got = 0;
  for (let n; got < want && (n = readSync(fd, buf, got, want - got, off + got)) > 0;) got += n;
  return got;
}
for (let off = 0; off < common; off += CHUNK) {
  const want = Math.min(CHUNK, common - off);
  const got = Math.min(fill(fa, ba, want, off), fill(fb, bb, want, off));
  for (let u = 0; u * UNIT < got; u++) {
    const s = u * UNIT, e = Math.min(s + UNIT, want);
    if (e > got) break;
    same[off / UNIT + u] = ba.subarray(s, e).equals(bb.subarray(s, e)) ? 1 : 0;
  }
}
closeSync(fa); closeSync(fb);
const out = { a, b, sizeA: sa, sizeB: sb, grewBytes: sb - sa, blocks: {} };
for (const size of SIZES) {
  const per = size / UNIT;
  let changed = 0, total = 0, bytes = 0;
  for (let i = 0; i < units; i += per) {
    total++;
    let eq = true;
    for (let j = i; j < Math.min(i + per, units); j++) if (!same[j]) { eq = false; break; }
    if (eq) continue;
    changed++;
    bytes += Math.min(size, common - i * UNIT);
  }
  const rewrite = bytes + Math.max(0, sb - sa);
  out.blocks[`${size / 1024}K`] = { changed, total, changedPct: +(100 * changed / total).toFixed(2), rewriteMB: +(rewrite / 1048576).toFixed(1), rewritePctOfNew: +(100 * rewrite / sb).toFixed(2) };
}
console.log(JSON.stringify(out, null, 1));
