import { C_LIB, HITS, CENTER, RELATED, DECS, STAIR, STX, LIFE, COL, CO, AC, TESS, PRIV_CHAT, PILL_TEXT, NOTE_CHAT, FILE_TITLE, FILE_LINES, NOW_LINES } from "./copy";
export { CAPTIONS, Q1, Q2, Q3, UI, C_LIB, HITS, CENTER, RELATED, DECS, STAIR, STX, LIFE, COL, CO, AC, TESS } from "./copy";
export const EMBER = "#FF8F3F";
export const MON = ["OCT", "SEP", "AUG", "JUL", "JUN", "MAY", "APR", "MAR", "FEB", "JAN"];
export const MI = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
export const WDN = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
export const MONS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
export const wdOf = s => { const [d, m] = (s || "").split(" "); return MI[m] === undefined ? "" : WDN[new Date(2026, MI[m], +d).getDay()]; };

export const THEMES = {
  white: { bg: "#F4F2EE", fg: "#0E0D0C", mut: "#5F5B55", acc: "#B8480D", logo: "#FF8F3F", card: "#FFFFFF", cink: "#0E0D0C", cmut: "#6E6A63", cline: "rgba(14,13,12,0.12)", cacc: "#B8480D", inv: "#0E0D0C", iink: "#F4F2EE", imut: "#9C978F", iline: "rgba(244,242,238,0.14)", hot: "#FF8F3F", hink: "#0E0D0C", shc: "rgba(40,28,16,0.32)", a3: "#F07A2A", da: 0.3 },
  paper: { bg: "#EBE3D5", fg: "#141210", mut: "#5C564C", acc: "#A3420A", logo: "#FF8F3F", card: "#FBF8F2", cink: "#141210", cmut: "#6E675C", cline: "rgba(20,18,16,0.13)", cacc: "#A3420A", inv: "#141210", iink: "#EBE3D5", imut: "#A39C90", iline: "rgba(235,227,213,0.14)", hot: "#FF8F3F", hink: "#141210", shc: "rgba(60,40,20,0.34)", a3: "#D9621A", da: 0.28 },
  ember: { bg: "#FF8F3F", fg: "#0A0705", mut: "#3D1D08", acc: "#0A0705", logo: "#0A0705", card: "#FFF6EE", cink: "#141210", cmut: "#6E675C", cline: "rgba(20,18,16,0.12)", cacc: "#A3420A", inv: "#0A0705", iink: "#FFE9D8", imut: "#B39886", iline: "rgba(255,233,216,0.14)", hot: "#0A0705", hink: "#FFE9D8", shc: "rgba(110,40,0,0.45)", a3: "#0A0705", da: 0.32 },
  dusk: { bg: "#5B2113", fg: "#F6E8DC", mut: "#D4B5A3", acc: "#FF9A55", logo: "#FF8F3F", card: "#F6EDE4", cink: "#141210", cmut: "#6E675C", cline: "rgba(20,18,16,0.1)", cacc: "#A3420A", inv: "#160A07", iink: "#F6E8DC", imut: "#A8968A", iline: "rgba(246,232,220,0.14)", hot: "#FF8F3F", hink: "#160A07", shc: "rgba(0,0,0,0.5)", a3: "#FF9A55", da: 0.5 },
  night: { bg: "#0A1226", fg: "#E6E9F0", mut: "#9AA3B5", acc: "#FF8F3F", logo: "#FF8F3F", card: "#111B33", cink: "#E6E9F0", cmut: "#8A93A6", cline: "rgba(230,233,240,0.14)", cacc: "#FF8F3F", inv: "#E6E9F0", iink: "#0A1226", imut: "#5A6375", iline: "rgba(10,18,38,0.14)", hot: "#FF8F3F", hink: "#0A1226", shc: "rgba(0,0,0,0.55)", a3: "#FF8F3F", da: 0.6 },
  black: { bg: "#030304", fg: "#EDE9E2", mut: "#A8A49C", acc: "#FF8F3F", logo: "#FF8F3F", card: "#0E0F12", cink: "#EDE9E2", cmut: "#8E8A83", cline: "rgba(237,233,226,0.16)", cacc: "#FF8F3F", inv: "#EDE9E2", iink: "#030304", imut: "#6A665F", iline: "rgba(3,3,4,0.14)", hot: "#FF8F3F", hink: "#030304", shc: "rgba(0,0,0,0.6)", a3: "#FF8F3F", da: 0.55 },
  steel: { bg: "#1A1F27", fg: "#E8EBF0", mut: "#A3ABB8", acc: "#FF8F3F", logo: "#FF8F3F", card: "#222833", cink: "#E8EBF0", cmut: "#8F98A6", cline: "rgba(232,235,240,0.14)", cacc: "#FF8F3F", inv: "#E8EBF0", iink: "#1A1F27", imut: "#5E6673", iline: "rgba(26,31,39,0.14)", hot: "#FF8F3F", hink: "#1A1F27", shc: "rgba(0,0,0,0.5)", a3: "#FF8F3F", da: 0.42 },
  abyss: { bg: "#070504", fg: "#EDE4DA", mut: "#A89C90", acc: "#FF8F3F", logo: "#FF8F3F", card: "#120D0A", cink: "#EDE4DA", cmut: "#8E8378", cline: "rgba(237,228,218,0.16)", cacc: "#FF8F3F", inv: "#EDE4DA", iink: "#070504", imut: "#6A5F55", iline: "rgba(7,5,4,0.14)", hot: "#FF8F3F", hink: "#070504", shc: "rgba(0,0,0,0.6)", a3: "#FF8F3F", da: 0.5 },
};
export const TKEYS = ["bg", "fg", "mut", "acc", "logo", "card", "cink", "cmut", "cline", "cacc", "inv", "iink", "imut", "iline", "hot", "hink", "shc"];
export const pc = s => s[0] === "#" ? [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16), 1] : s.match(/[\d.]+/g).map(Number);
Object.values(THEMES).forEach(t => { t.n = {}; [...TKEYS, "a3"].forEach(k => (t.n[k] = pc(t[k]))); });
export const TTL = [[0, "white"], [0.248, "white"], [0.278, "paper"], [0.405, "paper"], [0.44, "ember"], [0.585, "ember"], [0.607, "dusk"], [0.703, "dusk"], [0.725, "night"], [0.805, "night"], [0.828, "black"], [1, "black"]];

export const HR = 0.802, HF = 0.884, LR = 0.12, LF = 0.72, T_F = HF + LR, TLEN = 1 + LR + LF;
export const toT = P => P + (P > HR ? LR : 0) + (P > HF ? LF : 0);
export const fromT = t => t < HR ? t : t < HR + LR ? HR : t < T_F ? t - LR : t < T_F + LF ? HF : Math.min(1, t - LR - LF);
export const cl = x => Math.max(0, Math.min(1, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const TTL_T = [...TTL.slice(0, -1).map(([p, k]) => [toT(p), k]), [T_F, "black"], [T_F + 0.025, "steel"], [T_F + 0.152, "steel"], [T_F + 0.19, "abyss"], [T_F + LF, "abyss"], [toT(0.92), "black"], [TLEN, "black"]];

export const DAYS = [3, 9, 14, 21, 27];
export const NOTES = [["24 JUL", 11], ["7 AUG", 9], ["21 AUG", 14], ["4 SEP", 8], ["18 SEP", 12]];
export const NOTE_DAY = { "6-24": 0, "7-7": 1, "7-21": 2, "8-4": 3, "8-18": 4 };
export const WALL = [6, 7, 8].map(m => {
  const off = (new Date(2026, m, 1).getDay() + 6) % 7, n = new Date(2026, m + 1, 0).getDate(), rows = Math.ceil((off + n) / 7), cells = [];
  for (let c = 0; c < rows * 7; c++) {
    const d = c - off + 1, inM = d >= 1 && d <= n, hot = inM ? NOTE_DAY[m + "-" + d] : undefined, isH = hot !== undefined, wk = c % 7 > 4;
    const rr = Math.abs((Math.sin((m * 37 + d) * 12.9898) * 43758.5453) % 1);
    const dots = !inM ? "" : isH ? "NOTES" : "•".repeat(wk ? (rr > 0.72 ? 1 : 0) : 1 + Math.floor(rr * 3.4));
    cells.push({ d: inM ? String(d) : "", hot: isH ? String(hot) : "", bg: isH ? "#FF8F3F" : "transparent", bd: isH ? "#FF8F3F" : inM ? "rgba(230,233,240,0.12)" : "transparent", col: isH ? "#0A1226" : "#AEB6C6", dc: isH ? "#0A1226" : "rgba(255,143,63,0.8)", dots });
  }
  return { name: ["JULY", "AUGUST", "SEPTEMBER"][m - 6], cells };
});

export const PRIV = { ...PRIV_CHAT, dc: EMBER, ch: "8", at: [0, 0, 0.79], hasTag: true };
export const FOLD = [
  { seg: "w", x: 0, d: 1350, px: 0, pd: 1350, priv: true },
  { seg: "w", x: -560, d: 1350, px: -40, pd: 1060, lib: 9, hit: true },
  { seg: "w", x: 560, d: 1350, px: 40, pd: 770, lib: 16, hit: true },
  { seg: "w", x: 600, d: 1000, px: 0, pd: 1700, lib: 8, hit: true },
  { seg: "w", x: -580, d: 980, px: -900, pd: 2300, lib: 13 },
  { seg: "w", x: -2150, d: 1350, lib: 2 },
  { seg: "w", x: 2150, d: 1350, lib: 10 },
  { seg: "f", x: -1000, d: 1500, lib: 0 },
  { seg: "f", x: 1050, d: 1900, lib: 7 },
  { seg: "c", x: 900, d: 1500, lib: 11 },
  { seg: "c", x: -950, d: 1350, lib: 15 },
  { seg: "c", x: 0, d: 2800, lib: 3 },
];

export const norm = (d, kind, extra) => {
  const date = extra.date ?? d.date ?? "", [day, mon] = date.split(" ");
  return { sk: "cli", p: "acme-api", ...d, ...extra, kind, date, wd: wdOf(date), day: day || "", mon: mon || "" };
};
export const WINDOWS = (() => {
  const out = [];
  for (let s = 0; s < 10; s++) for (let w = 0; w < 4; w++) {
    const hit = HITS[s + "," + w];
    out.push(norm(hit || C_LIB[(s * 4 + w) % C_LIB.length], "corr", { s, wall: w, date: hit ? hit.date : DAYS[(s + w) % 5] + " " + MON[s], hit: !!hit }));
  }
  out.push(norm({ lines: CENTER }, "center", { date: "4 MAR 14:02", hit: true }));
  [["13:58", 4], ["13:55", 3], ["13:51", 2], ["13:46", 1], ["13:40", 1]].forEach(([tm, n], k) => out.push(norm({ lines: CENTER.slice(0, n).map(l => (l[0] === "h" ? ["u", l[1]] : l)) }, "slice", { k: k + 1, date: "4 MAR " + tm })));
  RELATED.forEach((r, k) => out.push(norm(r, "rel", { k })));
  DECS.forEach((r, k) => out.push(norm({ sk: "dec", p: r[0], time: r[2], q: r[3], lines: [["h", r[3]], ["c", r[4]]] }, "dec", { k, date: r[1] })));
  STAIR.forEach((s, k) => out.push(norm(s, "stair", { k })));
  STX.forEach((s, k) => out.push(norm(s, "stx", { k })));
  LIFE.forEach((s, k) => out.push(norm(s, "life", { k })));
  out.push(norm({ sk: "wall", p: "ledger-web", lines: [] }, "wall", {}));
  NOTES.forEach(([d, n], k) => out.push(norm({ p: "ledger-web", lines: NOTE_CHAT(n) }, "note", { k, date: d })));
  out.push(norm({ title: FILE_TITLE, lines: FILE_LINES }, "file", { date: "", hit: true }));
  COL.forEach((c, k) => out.push(norm({ p: "ledger-web", ...c }, "col", { k })));
  out.push(norm({ p: "ledger-web", ch: "R", at: [0.2, 0.3, 0.56, 0.62, 0.72], lines: NOW_LINES }, "now", { date: "TODAY", hit: true }));
  FOLD.forEach((f, k) => out.push(norm({ ...(f.priv ? PRIV : C_LIB[f.lib]), seg: f.seg, fx: f.x, fd: f.d, fpx: f.px, fpd: f.pd }, f.priv ? "priv" : "fold", { k, date: f.priv ? "PRIVATE" : DAYS[k % 5] + " " + MON[(k % 8) + 1], hit: !!f.hit })));
  TESS.forEach(t => out.push(norm(t, "tess", { date: t.date, hit: !!t.hit })));
  CO.forEach(c => out.push(norm(c, "co", { date: c.date, hit: !!c.hit })));
  AC.forEach(c => out.push(norm(c, "ac", { date: c.date || "", hit: !!c.hit })));
  out.push(norm({ sk: "pill", t: PILL_TEXT, lines: [] }, "pill", { date: "" }));
  return out;
})();
export const SYN = { database: ["sqlite", "postgres", "db"], db: ["sqlite", "database"], package: ["pnpm", "npm", "lockfile"], manager: ["pnpm", "npm"], error: ["econnreset", "429"], reset: ["econnreset"], connection: ["econnreset", "socket"], flaky: ["flaky", "test"], release: ["release"], secret: ["secrets", "env"] };
export const STOP = new Set(["the", "and", "for", "what", "did", "we", "our", "about", "which", "that", "this", "with", "agreed", "decide", "decided", "was", "use", "how"]);
export const KF = [
  [0, [-800, 260, 8600], [-800, 0, 6000]], [0.07, [-400, 190, 7900], [-200, 0, 6000]], [0.17, [0, 0, 5300], [0, 0, 0]], [0.245, [0, 0, 2100], [0, 0, -2000]], [0.48, [0, 0, -2400], [0, 0, -6000]],
];
export const CORN = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
export const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const band = (p, a, b, f = 0.02) => sm(a - f, a + f, p) * (1 - sm(b - f, b + f, p));
export const tokens = q => { const out = new Set(); q.toLowerCase().split(/[^a-z0-9:.]+/).filter(t => t.length >= 3 && !STOP.has(t)).forEach(t => { out.add(t); (SYN[t] || []).forEach(s => out.add(s)); }); return [...out]; };
export const toLine = l => {
  const k = l[0];
  return { sym: k === "u" || k === "h" ? ">" : k === "c" || k === "m" ? "●" : k === "t" ? "⎿" : k === "e" ? "✕" : " ", t: l[1],
    color: k === "c" || k === "k" || k === "kh" ? "#C9C5BD" : k === "t" ? "#8E8A83" : k === "e" ? EMBER : "#EDE9E2",
    symColor: k === "m" || k === "h" || k === "e" ? EMBER : "#8E8A83",
    bg: k === "h" || k === "kh" ? "rgba(255,143,63,0.18)" : "transparent", typed: k === "u" || k === "h", ty: k === "u" || k === "h" ? "1" : "0" };
};

export const DISK_V = `attribute float aR; attribute float aA; attribute float aY; attribute float aS; attribute float aK;
uniform float uTime; uniform float uPixel; uniform float uFade; uniform float uMode; uniform float uSide; uniform float uBoost;
varying vec3 vCol; varying float vA;
void main(){
  float sp = 0.22 * pow(560.0 / aR, 1.5);
  float ang = aA + uTime * sp;
  vec3 p = aK < 0.5 ? vec3(cos(ang) * aR, aY, sin(ang) * aR) : vec3(cos(ang) * aR, sin(ang) * aR * 0.94, aY);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float t = clamp((aR - 560.0) / 1300.0, 0.0, 1.0);
  float dop = 0.55 + 0.75 * max(0.0, cos(ang + 0.4));
  vec3 glow = mix(vec3(1.0, 0.95, 0.86), vec3(1.0, 0.5, 0.2), smoothstep(0.0, 0.75, t)) * dop;
  vec3 ink = mix(vec3(1.0, 0.5, 0.16), vec3(0.08, 0.07, 0.06), smoothstep(0.04, 0.5, t));
  vCol = mix(ink, glow, uMode);
  vA = mix((1.0 - t * 0.8) * (0.25 + 0.4 * dop) * (aK > 0.5 ? 0.9 : 0.75), (1.0 - t * 0.85) * (aK > 0.5 ? 0.8 : 1.0), uMode) * uFade;
  gl_PointSize = min(aS * uPixel * (900.0 / max(1.0, -mv.z)), 40.0 * uPixel);
  // The disk draws in two passes: the far half under the lens, the near half over it.
  float cz = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).z, sd = aK > 0.5 ? 1.0 : (mv.z > cz ? 1.0 : -1.0);
  if (uSide * sd < 0.0) { vA = 0.0; gl_PointSize = 0.0; } vA *= uBoost;
  gl_Position = projectionMatrix * mv;
}`;
export const DISK_F = `uniform float uMode; varying vec3 vCol; varying float vA;
void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; float a = 1.0 - smoothstep(0.0, 0.5, d); gl_FragColor = uMode > 0.5 ? vec4(vCol * a, a * vA) : vec4(vCol, a * vA); }`;
export const DUST_V = `attribute float aS; attribute float aSeed; uniform float uTime; uniform float uPixel; uniform vec3 uCol; uniform vec3 uAcc; uniform float uA; varying vec3 vCol; varying float vA;
void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); float tw = 0.6 + 0.4 * sin(uTime * 1.3 + aSeed * 40.0);
  vCol = mix(uCol, uAcc, step(0.9, aSeed)); vA = uA * tw * (1.0 - smoothstep(2500.0, 5200.0, -mv.z));
  gl_PointSize = min(aS * uPixel * (700.0 / max(1.0, -mv.z)), 40.0 * uPixel); gl_Position = projectionMatrix * mv; }`;
export const DUST_F = `varying vec3 vCol; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(vCol, (1.0 - smoothstep(0.1, 0.5, d)) * vA); }`;
export const GLOW_V = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
export const GLOW_F = `varying vec2 vUv; uniform float uFade; uniform float uMode; void main(){ float d = length(vUv - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - d), 2.2) * uFade; gl_FragColor = uMode > 0.5 ? vec4(vec3(1.0, 0.55, 0.22) * a * 0.55, a * 0.55) : vec4(1.0, 0.58, 0.28, a * 0.38); }`;
export const LENS_V = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
export const LENS_F = `uniform sampler2D tScene; uniform vec2 uRes; uniform vec4 uL0; uniform vec4 uL1; varying vec2 vUv;
vec2 lens(vec2 p, vec4 L){ if (L.z <= 0.0) return p; vec2 d = p - L.xy; float r2 = max(dot(d, d), 1.0); if (r2 < L.w * L.w) return p; return p - d * (L.z * L.z / r2); }
void main(){ vec2 p = lens(lens(vUv * uRes, uL0), uL1); gl_FragColor = texture2D(tScene, clamp(p / uRes, 0.0, 1.0)); }`;
export const CITY_V = `attribute vec3 aOff; attribute float aC; uniform float uCr; uniform float uA; uniform vec3 uCol; uniform vec3 uAcc; varying vec3 vCol; varying float vA;
void main(){ vec4 mv = modelViewMatrix * vec4(position + aOff * uCr, 1.0); vCol = mix(uCol, uAcc, aC); vA = uA * (1.0 - smoothstep(5200.0, 10500.0, -mv.z)); gl_Position = projectionMatrix * mv; }`;
export const CITY_F = `varying vec3 vCol; varying float vA; void main(){ gl_FragColor = vec4(vCol, vA); }`;
export const TESS_V = `attribute float aB; varying float vB; varying float vD; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vB = aB; vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
export const TESS_F = `uniform vec3 uCol; uniform float uA; varying float vB; varying float vD; void main(){ float f = smoothstep(150.0, 1100.0, vD) * (1.0 - smoothstep(2600.0, 15000.0, vD)); gl_FragColor = vec4(uCol, clamp(vB * f * uA, 0.0, 1.0)); }`;
export const PULSE_V = `attribute float aSpd; attribute float aS; uniform float uTime; uniform float uZ0; uniform float uLen; uniform float uPixel; varying float vA;
void main(){ float z = uZ0 + mod(position.z + uTime * aSpd, uLen); vec4 mv = modelViewMatrix * vec4(position.x, position.y, z, 1.0); float d = -mv.z;
  vA = smoothstep(150.0, 900.0, d) * (1.0 - smoothstep(3000.0, 13000.0, d)); gl_PointSize = min(aS * uPixel * (900.0 / max(1.0, d)), 40.0 * uPixel); gl_Position = projectionMatrix * mv; }`;
export const PULSE_F = `uniform float uA; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; float a = (1.0 - smoothstep(0.0, 0.5, d)) * vA * uA; gl_FragColor = vec4(mix(vec3(1.0, 0.56, 0.25), vec3(1.0, 0.93, 0.82), 1.0 - d * 2.0), a); }`;
export const SPARK_V = `attribute vec3 aR; attribute vec3 aDir; uniform vec3 uO; uniform vec3 uAx; uniform vec3 uAy; uniform float uW; uniform float uH; uniform float uT; uniform float uPixel; varying float vA; varying float vE;
void main(){ float t = clamp(uT * 1.6 - aR.x * 0.6, 0.0, 1.0);
  vec3 p = uO + uAx * (aR.x - 0.5) * uW + uAy * (0.5 - aR.y) * uH + aDir * t * 480.0 + uAy * t * t * 220.0;
  vec4 mv = modelViewMatrix * vec4(p, 1.0); vA = sin(t * 3.14159); vE = aR.z;
  gl_PointSize = min((1.4 + aR.z * 2.6) * uPixel * (900.0 / max(1.0, -mv.z)), 40.0 * uPixel); gl_Position = projectionMatrix * mv; }`;
export const SPARK_F = `varying float vA; varying float vE; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(mix(vec3(0.93, 0.91, 0.89), vec3(1.0, 0.56, 0.25), step(0.55, vE)), (1.0 - smoothstep(0.1, 0.5, d)) * vA); }`;

export const along = (pts, t) => {
  const L = []; let tot = 0;
  for (let i = 1; i < pts.length; i++) { const l = pts[i].distanceTo(pts[i - 1]); L.push(l); tot += l; }
  let s = t * tot;
  for (let i = 0; i < L.length; i++) { if (s <= L[i] || i === L.length - 1) { const f = L[i] ? Math.min(1, s / L[i]) : 1; return { p: pts[i].clone().lerp(pts[i + 1], f), i }; } s -= L[i]; }
  return { p: pts[pts.length - 1].clone(), i: L.length - 1 };
};
