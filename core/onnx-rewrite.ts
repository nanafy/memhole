import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renameRetrying } from "./rename.mjs";

type Field = { no: number; wire: number; start: number; end: number; body: number; value: number };

function varint(buf: Uint8Array, p: number): [number, number] {
  let v = 0, mul = 1, b: number;
  do { b = buf[p++]; v += (b & 127) * mul; mul *= 128; } while (b & 128);
  return [v, p];
}

function fields(buf: Uint8Array, start = 0, end = buf.length): Field[] {
  const out: Field[] = [];
  let p = start;
  while (p < end) {
    const s = p;
    let key: number, value = 0;
    [key, p] = varint(buf, p);
    const no = Math.floor(key / 8), wire = key % 8;
    let body = p;
    if (wire === 0) [value, p] = varint(buf, p);
    else if (wire === 1) p += 8;
    else if (wire === 5) p += 4;
    else if (wire === 2) { [value, body] = varint(buf, p); p = body + value; }
    else throw new Error(`onnx-rewrite: unsupported wire type ${wire}`);
    out.push({ no, wire, start: s, end: p, body, value });
  }
  return out;
}

const text = (buf: Uint8Array, f: Field) => Buffer.from(buf.subarray(f.body, f.end)).toString("utf8");
const raw = (buf: Uint8Array, f: Field) => buf.subarray(f.start, f.end);

function encVarint(n: number): number[] {
  const out: number[] = [];
  do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; out.push(b); } while (n);
  return out;
}
const lenField = (no: number, body: Uint8Array) =>
  Buffer.concat([Buffer.from(encVarint(no * 8 + 2)), Buffer.from(encVarint(body.length)), body]);
const strField = (no: number, s: string) => lenField(no, Buffer.from(s, "utf8"));

type Node = { f: Field; parts: Field[]; inputs: string[]; outputs: string[]; name: string; op: string; domain: string };

function readNode(buf: Uint8Array, f: Field): Node {
  const parts = fields(buf, f.body, f.end);
  const pick = (no: number) => parts.filter((x) => x.no === no).map((x) => text(buf, x));
  return { f, parts, inputs: pick(1), outputs: pick(2), name: pick(3)[0] ?? "", op: pick(4)[0] ?? "", domain: pick(7)[0] ?? "" };
}

function rewriteNode(buf: Uint8Array, n: Node, inputs: string[], outputs: string[], name: string): Buffer {
  const out: Uint8Array[] = [];
  const emitted = new Set<number>();
  const emit = (no: number, list: string[]) => { if (!emitted.has(no)) { emitted.add(no); list.forEach((s) => out.push(strField(no, s))); } };
  for (const p of n.parts) {
    if (p.no === 1) emit(1, inputs);
    else if (p.no === 2) emit(2, outputs);
    else if (p.no === 3) emit(3, [name]);
    else out.push(raw(buf, p));
  }
  emit(1, inputs); emit(2, outputs); emit(3, [name]);
  return lenField(1, Buffer.concat(out));
}

function mentions(buf: Uint8Array, name: string): number {
  const needle = Buffer.from(name, "utf8"), hay = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let n = 0;
  for (let p = hay.indexOf(needle); p !== -1; p = hay.indexOf(needle, p + 1)) {
    if (needle.length > 127 || hay[p - 1] === needle.length) n++;
  }
  return n;
}

type Graph = {
  buf: Uint8Array; top: Field[]; g: Field; gf: Field[]; nodes: Node[];
  inits: Map<string, Field>; outputs: Set<string>; producer: Map<string, Node>; subgraphs: boolean;
};

function parse(buf: Uint8Array): Graph | null {
  const top = fields(buf);
  const g = top.find((f) => f.no === 7 && f.wire === 2);
  if (!g) return null;
  const gf = fields(buf, g.body, g.end);
  const nodes = gf.filter((f) => f.no === 1).map((f) => readNode(buf, f));
  const named = (no: number, nameNo: number) => gf.filter((f) => f.no === no).map((f) => {
    const name = fields(buf, f.body, f.end).find((x) => x.no === nameNo);
    return [name ? text(buf, name) : "", f] as const;
  });
  const producer = new Map<string, Node>();
  for (const n of nodes) for (const o of n.outputs) producer.set(o, n);
  const subgraphs = nodes.some((n) => n.parts.some((p) => p.no === 5 && fields(buf, p.body, p.end).some((a) => a.no === 6 || a.no === 11)));
  return { buf, top, g, gf, nodes, inits: new Map(named(5, 8)), outputs: new Set(named(12, 1).map(([name]) => name)), producer, subgraphs };
}

function emit(gr: Graph, drop: Set<Field>, replace: Map<Field, Buffer>, gone: Set<string>): Uint8Array {
  const { buf } = gr;
  const graph: Uint8Array[] = [];
  for (const f of gr.gf) {
    if (drop.has(f)) continue;
    if (replace.has(f)) { graph.push(replace.get(f)!); continue; }
    if (f.no === 13) {
      const name = fields(buf, f.body, f.end).find((x) => x.no === 1);
      if (name && gone.has(text(buf, name))) continue;
    }
    graph.push(raw(buf, f));
  }
  return Buffer.concat(gr.top.map((f) => (f === gr.g ? lenField(7, Buffer.concat(graph)) : raw(buf, f))));
}

function tensorDims(buf: Uint8Array, t: Field): number[] {
  const dims: number[] = [];
  for (const d of fields(buf, t.body, t.end).filter((x) => x.no === 1)) {
    if (d.wire === 0) dims.push(d.value);
    else for (let p = d.body; p < d.end;) { let v: number; [v, p] = varint(buf, p); dims.push(v); }
  }
  return dims;
}

function tensorInts(buf: Uint8Array, t: Field): number[] | null {
  const tf = fields(buf, t.body, t.end);
  const n = tensorDims(buf, t).reduce((a, b) => a * b, 1);
  if (tf.find((x) => x.no === 2)?.value !== 7 || n > 64) return null;
  const rawData = tf.find((x) => x.no === 9);
  if (rawData) {
    const r = Buffer.from(buf.subarray(rawData.body, rawData.end));
    return r.length === n * 8 ? Array.from({ length: n }, (_, i) => Number(r.readBigInt64LE(i * 8))) : null;
  }
  const out = int64s(buf, tf.filter((x) => x.no === 7));
  return out.length === n ? out : null;
}

function int64s(buf: Uint8Array, fs: Field[]): number[] {
  const out: number[] = [];
  const one = (p: number): number => {
    let v = 0n, shift = 0n, b: number;
    do { b = buf[p++]; v |= BigInt(b & 127) << shift; shift += 7n; } while (b & 128);
    out.push(Number(BigInt.asIntN(64, v)));
    return p;
  };
  for (const f of fs) {
    if (f.wire === 0) one(f.body);
    else for (let p = f.body; p < f.end;) p = one(p);
  }
  return out;
}

function attribute(gr: Graph, n: Node, name: string): Field[] | null {
  for (const p of n.parts.filter((x) => x.no === 5)) {
    const af = fields(gr.buf, p.body, p.end);
    const nf = af.find((x) => x.no === 1);
    if (nf && text(gr.buf, nf) === name) return af;
  }
  return null;
}

function attrInts(gr: Graph, n: Node, name: string): number[] | null {
  const af = attribute(gr, n, name);
  return af ? int64s(gr.buf, af.filter((x) => x.no === 8)) : null;
}

function constTensor(gr: Graph, v: string): Field | null {
  const init = gr.inits.get(v);
  if (init) return init;
  const p = gr.producer.get(v);
  return p?.op === "Constant" ? attribute(gr, p, "value")?.find((x) => x.no === 5) ?? null : null;
}

const zip = (x: number[], y: number[], f: (a: number, b: number) => number) =>
  x.length === y.length ? x.map((a, i) => f(a, y[i])) : x.length === 1 ? y.map((b) => f(x[0], b)) : y.length === 1 ? x.map((a) => f(a, y[0])) : null;

function ints(gr: Graph, v: string, depth = 0): number[] | null {
  const t = constTensor(gr, v);
  if (t) return tensorInts(gr.buf, t);
  const p = gr.producer.get(v);
  if (!p || depth > 8) return null;
  const arg = (i: number) => (p.inputs[i] ? ints(gr, p.inputs[i], depth + 1) : null);
  if (p.op === "ConstantOfShape") {
    const shape = arg(0), fill = attribute(gr, p, "value")?.find((x) => x.no === 5);
    const val = fill ? tensorInts(gr.buf, fill) : null;
    return shape?.length === 1 && val?.length === 1 ? new Array(shape[0]).fill(val[0]) : null;
  }
  const a = arg(0), b = arg(1);
  if (!a || !b) return null;
  if (p.op === "Mul") return zip(a, b, (x, y) => x * y);
  if (p.op === "Equal") return zip(a, b, (x, y) => (x === y ? 1 : 0));
  if (p.op === "Where") {
    const c = arg(2);
    return c && a.length === b.length && b.length === c.length ? a.map((x, i) => (x ? b[i] : c[i])) : null;
  }
  return null;
}

const same = (a: number[] | null, b: number[]) => !!a && a.length === b.length && a.every((x, i) => x === b[i]);

function unsqueezeAxes(gr: Graph, n: Node): number[] | null {
  return attrInts(gr, n, "axes") ?? (n.inputs[1] ? ints(gr, n.inputs[1]) : null);
}

type Square = { t: string; rank: number; lead1: boolean };

function square(gr: Graph, v: string, depth = 0): Square | null {
  const n = gr.producer.get(v);
  if (!n || depth > 16) return null;
  const up = () => square(gr, n.inputs[0], depth + 1);
  switch (n.op) {
    case "Sub": {
      const [a, b] = n.inputs.map((x) => gr.producer.get(x));
      if (a?.op !== "Unsqueeze" || b?.op !== "Unsqueeze" || a.inputs[0] !== b.inputs[0]) return null;
      const axes = [unsqueezeAxes(gr, a), unsqueezeAxes(gr, b)];
      if (!(same(axes[0], [0]) && same(axes[1], [1])) && !(same(axes[0], [1]) && same(axes[1], [0]))) return null;
      const r = gr.producer.get(a.inputs[0]);
      if (r?.op !== "Range" || !same(ints(gr, r.inputs[0]), [0]) || !same(ints(gr, r.inputs[2]), [1])) return null;
      const limit = gr.producer.get(r.inputs[1]);
      return { t: limit?.op === "Cast" ? limit.inputs[0] : r.inputs[1], rank: 2, lead1: true };
    }
    case "Abs": case "Neg": case "Cast": return up();
    case "Unsqueeze": {
      const s = up();
      return s && same(unsqueezeAxes(gr, n), [0]) ? { ...s, rank: s.rank + 1 } : null;
    }
    case "Expand": {
      const s = up(), shape = ints(gr, n.inputs[1]);
      if (!s || !shape || shape.length !== s.rank || shape.at(-1) !== 1 || shape.at(-2) !== 1) return null;
      return { ...s, lead1: s.lead1 && shape.slice(0, -2).every((d) => d === 1) };
    }
    case "Mul": case "Add": case "Div": {
      const i = n.inputs.findIndex((x) => !constTensor(gr, x));
      const k = constTensor(gr, n.inputs[1 - i]);
      const s = i >= 0 && k ? square(gr, n.inputs[i], depth + 1) : null;
      const dims = k ? tensorDims(gr.buf, k) : null;
      if (!s || !dims || dims.length > s.rank) return null;
      if (dims.length >= 1 && dims.at(-1) !== 1) return null;
      if (dims.length >= 2 && dims.at(-2) !== 1) return null;
      return { ...s, rank: Math.max(s.rank, dims.length), lead1: s.lead1 && dims.slice(0, -2).every((d) => d === 1) };
    }
    case "Slice": return identitySlice(gr, n) ? up() : null;
  }
  return null;
}

function identitySlice(gr: Graph, n: Node): boolean {
  if (n.op !== "Slice" || n.inputs.length < 4) return false;
  const s = square(gr, n.inputs[0]);
  const axes = ints(gr, n.inputs[3]);
  if (!s || axes?.length !== 1 || !same(ints(gr, n.inputs[1]), [0])) return false;
  if (n.inputs[4] && !same(ints(gr, n.inputs[4]), [1])) return false;
  const axis = axes[0] < 0 ? axes[0] + s.rank : axes[0];
  if (axis !== s.rank - 1 && axis !== s.rank - 2) return false;
  const end = gr.producer.get(n.inputs[2]);
  return end?.op === "Unsqueeze" && same(unsqueezeAxes(gr, end), [0]) && end.inputs[0] === s.t;
}

function redundantExpand(gr: Graph, n: Node): boolean {
  if (n.op !== "Expand") return false;
  const s = square(gr, n.inputs[0]), shape = ints(gr, n.inputs[1]);
  if (!s?.lead1 || !shape || shape.length !== s.rank || shape.at(-1) !== 1 || shape.at(-2) !== 1) return false;
  let v = n.outputs[0];
  for (let hop = 0; hop < 4; hop++) {
    const users = gr.nodes.filter((u) => u.inputs.includes(v));
    if (users.length !== 1 || gr.outputs.has(v)) return false;
    const u = users[0];
    if (u.op === "Cast" || u.op === "Abs" || u.op === "Neg") { v = u.outputs[0]; continue; }
    if (!["Mul", "Add", "Sub", "Div"].includes(u.op) || u.inputs.length !== 2 || u.inputs[0] === u.inputs[1]) return false;
    const k = constTensor(gr, u.inputs[0] === v ? u.inputs[1] : u.inputs[0]);
    return !!k && same(tensorDims(gr.buf, k), shape);
  }
  return false;
}

export function gatherFirst(model: Uint8Array): Uint8Array | null {
  const gr = parse(model);
  if (!gr) return null;
  const elementCount = (t: Field) => tensorDims(model, t).reduce((a, b) => a * b, 1);
  const drop = new Set<Field>();
  const replace = new Map<Field, Buffer>();
  const gone = new Set<string>();
  for (const dq of gr.nodes) {
    if (dq.op !== "DequantizeLinear" || dq.domain !== "" || dq.outputs.length !== 1) continue;
    const [w, ...params] = dq.inputs;
    if (!gr.inits.has(w) || params.some((p) => p && (!gr.inits.has(p) || elementCount(gr.inits.get(p)!) !== 1))) continue;
    const out = dq.outputs[0];
    const users = gr.nodes.filter((n) => n.inputs.includes(out));
    if (gr.outputs.has(out) || users.length !== 1) continue;
    const ga = users[0];
    if (ga.op !== "Gather" || ga.domain !== "" || ga.inputs[0] !== out || ga.inputs.slice(1).includes(out)) continue;
    if (mentions(model, out) > 3) continue;
    const rows = `${ga.outputs[0]}_int8`;
    if (mentions(model, rows) > 0) continue;
    drop.add(dq.f);
    replace.set(ga.f, Buffer.concat([
      rewriteNode(model, ga, [w, ...ga.inputs.slice(1)], [rows], `${ga.name}_int8`),
      rewriteNode(model, dq, [rows, ...params], ga.outputs, dq.name),
    ]));
    gone.add(out);
  }
  return replace.size ? emit(gr, drop, replace, gone) : null;
}

export function alibiShortcut(model: Uint8Array): Uint8Array | null {
  const gr = parse(model);
  if (!gr || gr.subgraphs) return null;
  const alias = new Map<string, string>();
  for (const n of gr.nodes) {
    if (n.domain !== "" || n.outputs.length !== 1 || gr.outputs.has(n.outputs[0])) continue;
    if (redundantExpand(gr, n) || identitySlice(gr, n)) alias.set(n.outputs[0], n.inputs[0]);
  }
  if (alias.size === 0) return null;
  const resolve = (v: string) => { while (alias.has(v)) v = alias.get(v)!; return v; };

  const live = new Set(gr.nodes.filter((n) => !alias.has(n.outputs[0]) || n.outputs.length !== 1));
  for (;;) {
    const read = new Set(gr.outputs);
    for (const n of live) for (const v of n.inputs) read.add(resolve(v));
    const dead = [...live].filter((n) => n.outputs.every((o) => !read.has(o)));
    if (dead.length === 0) break;
    dead.forEach((n) => live.delete(n));
  }
  const drop = new Set<Field>(), gone = new Set<string>();
  for (const n of gr.nodes.filter((x) => !live.has(x))) { drop.add(n.f); n.outputs.forEach((o) => gone.add(o)); }
  const replace = new Map<Field, Buffer>();
  for (const n of live) {
    const inputs = n.inputs.map((v) => (v ? resolve(v) : v));
    if (inputs.some((v, i) => v !== n.inputs[i])) replace.set(n.f, rewriteNode(model, n, inputs, n.outputs, n.name));
  }
  return emit(gr, drop, replace, gone);
}

function tensorBytes(buf: Uint8Array, t: Field): { type: number; dims: number[]; bytes: Buffer; size: number } | null {
  const tf = fields(buf, t.body, t.end);
  const type = tf.find((x) => x.no === 2)?.value ?? 0, dims = tensorDims(buf, t);
  const size = type === 1 ? 4 : type === 2 || type === 3 ? 1 : 0;
  const n = dims.reduce((a, b) => a * b, 1);
  if (!size || tf.some((x) => x.no === 14 && x.value === 1)) return null;
  const rawData = tf.find((x) => x.no === 9);
  let bytes: Buffer | null = null;
  if (rawData) bytes = Buffer.from(buf.subarray(rawData.body, rawData.end));
  else if (type === 1) bytes = Buffer.concat(tf.filter((x) => x.no === 4).map((x) => Buffer.from(buf.subarray(x.wire === 5 ? x.start + 1 : x.body, x.end))));
  else {
    const vals = int64s(buf, tf.filter((x) => x.no === 5));
    bytes = Buffer.from(vals.map((v) => v & 255));
  }
  return bytes.length === n * size ? { type, dims, bytes, size } : null;
}

function columns(src: NonNullable<ReturnType<typeof tensorBytes>>, lo: number, hi: number, name: string): Buffer {
  const cols = src.dims.at(-1) ?? 1, rows = src.dims.length ? src.bytes.length / src.size / cols : 1;
  const w = (hi - lo) * src.size, out = Buffer.alloc(rows * w);
  for (let r = 0; r < rows; r++) src.bytes.copy(out, r * w, (r * cols + lo) * src.size, (r * cols + hi) * src.size);
  const dims = src.dims.length ? [...src.dims.slice(0, -1), hi - lo] : [];
  return lenField(5, Buffer.concat([...dims.map((d) => Buffer.from([8, ...encVarint(d)])), Buffer.from([16, src.type]), strField(8, name), lenField(9, out)]));
}

function rank(gr: Graph, v: string, memo = new Map<string, number | null>(), depth = 0): number | null {
  if (memo.has(v)) return memo.get(v)!;
  memo.set(v, null);
  const t = constTensor(gr, v);
  let out: number | null = t ? tensorDims(gr.buf, t).length : null;
  for (const f of gr.gf.filter((x) => (x.no === 11 || x.no === 13) && out === null)) {
    const vf = fields(gr.buf, f.body, f.end), name = vf.find((x) => x.no === 1);
    if (!name || text(gr.buf, name) !== v) continue;
    const type = vf.find((x) => x.no === 2), tensor = type && fields(gr.buf, type.body, type.end).find((x) => x.no === 1);
    const shape = tensor && fields(gr.buf, tensor.body, tensor.end).find((x) => x.no === 2);
    if (shape) out = fields(gr.buf, shape.body, shape.end).filter((x) => x.no === 1).length;
  }
  const n = gr.producer.get(v);
  if (out === null && n && n.domain === "" && depth < 400) {
    const r = (i: number) => (n.inputs[i] ? rank(gr, n.inputs[i], memo, depth + 1) : null);
    const all = () => { const rs = n.inputs.filter(Boolean).map((_, i) => r(i)); return rs.every((x) => x !== null) ? Math.max(...(rs as number[])) : null; };
    const first = n.outputs[0] === v;
    if (["Add", "Sub", "Mul", "Div", "Pow", "Where", "Equal"].includes(n.op)) out = all();
    else if (["Cast", "Sqrt", "Erf", "Relu", "Tanh", "Neg", "Abs", "Softmax", "Transpose", "Identity", "Slice"].includes(n.op)) out = r(0);
    else if (n.op === "DynamicQuantizeLinear") out = first ? r(0) : 0;
    else if (n.op === "LayerNormalization" && first) out = r(0);
    else if (n.op === "ReduceMean" && attribute(gr, n, "keepdims")?.find((x) => x.no === 3)?.value !== 0) out = r(0);
    else if (n.op === "Reshape") out = length(gr, n.inputs[1], memo, depth + 1);
    else if (n.op === "Shape") out = 1;
    else if (n.op === "Unsqueeze") { const a = unsqueezeAxes(gr, n), i = r(0); out = a && i !== null ? i + a.length : null; }
    else if (n.op === "Gather") { const [d, i] = [r(0), r(1)]; out = d !== null && i !== null ? d + i - 1 : null; }
    else if (n.op === "MatMul" || n.op === "MatMulInteger") { const [a, b] = [r(0), r(1)]; out = a !== null && b !== null && a >= 2 && b >= 2 ? Math.max(a, b) : null; }
  }
  memo.set(v, out);
  return out;
}

function length(gr: Graph, v: string, memo: Map<string, number | null>, depth: number): number | null {
  const t = constTensor(gr, v), n = gr.producer.get(v);
  if (t) { const d = tensorDims(gr.buf, t); return d.length === 1 ? d[0] : null; }
  if (!n || n.domain !== "" || depth > 400) return null;
  if (n.op === "Shape") return rank(gr, n.inputs[0], memo, depth + 1);
  if (n.op === "Cast") return length(gr, n.inputs[0], memo, depth + 1);
  if (n.op === "Unsqueeze") return rank(gr, n.inputs[0], memo, depth + 1) === 0 && unsqueezeAxes(gr, n)?.length === 1 ? 1 : null;
  if (n.op === "Concat") {
    const ls = n.inputs.map((i) => length(gr, i, memo, depth + 1));
    return ls.every((x) => x !== null) ? (ls as number[]).reduce((a, b) => a + b, 0) : null;
  }
  return null;
}

export function splitSlices(model: Uint8Array): Uint8Array | null {
  const gr = parse(model);
  if (!gr || gr.subgraphs) return null;
  const readers = (v: string) => gr.nodes.filter((n) => n.inputs.includes(v));
  const only = (v: string, op: string) => {
    const r = readers(v);
    return r.length === 1 && r[0].op === op && r[0].domain === "" && !gr.outputs.has(v) ? r[0] : null;
  };
  const drop = new Set<Field>(), replace = new Map<Field, Buffer>(), gone = new Set<string>();
  const inits: Buffer[] = [];
  const graphInputs = new Set(gr.gf.filter((f) => f.no === 11).map((f) => {
    const name = fields(gr.buf, f.body, f.end).find((x) => x.no === 1);
    return name ? text(gr.buf, name) : "";
  }));
  const ranks = new Map<string, number | null>();
  for (const mm of gr.nodes) {
    if (mm.op !== "MatMulInteger" || mm.domain !== "" || mm.inputs.length !== 4) continue;
    const [x, w, xz, wz] = mm.inputs;
    const cast = only(mm.outputs[0], "Cast");
    if (!cast || attribute(gr, cast, "to")?.find((a) => a.no === 3)?.value !== 1) continue;
    const mul = only(cast.outputs[0], "Mul");
    const scaleMul = mul && gr.producer.get(mul.inputs[1 - mul.inputs.indexOf(cast.outputs[0])]);
    if (!mul || !scaleMul || mul.inputs[0] === mul.inputs[1] || scaleMul.op !== "Mul" || !only(scaleMul.outputs[0], "Mul")) continue;
    const ws = scaleMul.inputs.find((v) => gr.inits.has(v)), xs = scaleMul.inputs.find((v) => v !== ws);
    if (!ws || !xs || gr.producer.get(xs)?.op !== "DynamicQuantizeLinear" || gr.producer.get(xs)?.outputs[1] !== xs) continue;
    const W = gr.inits.has(w) ? tensorBytes(model, gr.inits.get(w)!) : null;
    const Z = gr.inits.has(wz) ? tensorBytes(model, gr.inits.get(wz)!) : null;
    const S = tensorBytes(model, gr.inits.get(ws)!);
    const N = W?.dims.length === 2 ? W.dims[1] : 0;
    const perColumn = (t: typeof Z) => !!t && (t.dims.length === 0 || (t.dims.length === 1 && (t.dims[0] === N || t.dims[0] === 1)));
    if (!W || !N || !perColumn(Z) || !perColumn(S)) continue;

    const y = mul.outputs[0], slices = readers(y), r = rank(gr, y, ranks);
    if (gr.outputs.has(y) || slices.length === 0) continue;
    const spans = slices.map((s) => {
      if (s.op !== "Slice" || s.domain !== "" || s.inputs[0] !== y || s.inputs.length < 4 || s.outputs.length !== 1) return null;
      const [lo, hi, axes, steps] = [1, 2, 3, 4].map((i) => (s.inputs[i] ? ints(gr, s.inputs[i]) : null));
      const axis = axes?.length === 1 ? axes[0] : null;
      if (axis === null || !(axis === -1 || (r !== null && axis === r - 1))) return null;
      if (s.inputs[4] && !same(steps, [1])) return null;
      if (lo?.length !== 1 || hi?.length !== 1 || lo[0] < 0 || lo[0] >= Math.min(hi[0], N)) return null;
      return [lo[0], Math.min(hi[0], N)] as const;
    });
    if (spans.some((s) => !s)) continue;
    const sfx = (lo: number, hi: number) => `_cols${lo}_${hi}`;
    const names = [w, wz, ws, mm.outputs[0], cast.outputs[0], scaleMul.outputs[0]];
    if (spans.some((s) => { const [lo, hi] = s!; return names.some((v) => mentions(model, v + sfx(lo, hi)) > 0); })) continue;

    const out: Buffer[] = [];
    const made = new Set<string>();
    slices.forEach((s, i) => {
      const [lo, hi] = spans[i]!, k = sfx(lo, hi);
      const cut = (v: string, t: NonNullable<typeof W>) => (t.dims.length && t.dims.at(-1) === N ? v + k : v);
      if (!made.has(k)) {
        made.add(k);
        inits.push(columns(W, lo, hi, w + k));
        if (cut(wz, Z!) !== wz) inits.push(columns(Z!, lo, hi, wz + k));
        if (cut(ws, S!) !== ws) inits.push(columns(S!, lo, hi, ws + k));
        out.push(rewriteNode(model, scaleMul, scaleMul.inputs.map((v) => (v === ws ? cut(ws, S!) : v)), [scaleMul.outputs[0] + k], scaleMul.name + k));
        out.push(rewriteNode(model, mm, [x, w + k, xz, cut(wz, Z!)], [mm.outputs[0] + k], mm.name + k));
        out.push(rewriteNode(model, cast, [mm.outputs[0] + k], [cast.outputs[0] + k], cast.name + k));
      }
      out.push(rewriteNode(model, mul, mul.inputs.map((v) => (v === cast.outputs[0] ? cast.outputs[0] + k : scaleMul.outputs[0] + k)), s.outputs, `${s.name}_matmul`));
    });
    for (const n of [mm, cast, scaleMul]) { drop.add(n.f); n.outputs.forEach((o) => gone.add(o)); }
    slices.forEach((s) => drop.add(s.f));
    for (const v of new Set(slices.flatMap((s) => s.inputs.slice(1)))) {
      const c = gr.producer.get(v);
      if (c?.op === "Constant" && readers(v).every((n) => slices.includes(n)) && !gr.outputs.has(v)) { drop.add(c.f); gone.add(v); }
    }
    gone.add(y);
    replace.set(mul.f, Buffer.concat(out));
    for (const v of [w, wz, ws]) if (readers(v).length === 1 && !graphInputs.has(v)) drop.add(gr.inits.get(v)!);
  }
  if (replace.size === 0) return null;
  const first = gr.gf.find((f) => f.no === 5)!;
  replace.set(first, Buffer.concat([...(drop.has(first) ? [] : [raw(model, first)]), ...inits]));
  drop.delete(first);
  return emit(gr, drop, replace, gone);
}

export function rewrite(model: Uint8Array): Uint8Array | null {
  let out: Uint8Array | null = null;
  for (const pass of [gatherFirst, alibiShortcut, splitSlices]) out = pass(out ?? model) ?? out;
  return out;
}

export const REWRITTEN_FILE_NAME = "model_rewritten";

let codeHash: string | undefined;
const code = () => (codeHash ??= createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).digest("hex").slice(0, 16));

export function ensureRewritten(quantizedPath: string): boolean {
  const dst = join(dirname(quantizedPath), `${REWRITTEN_FILE_NAME}_quantized.onnx`);
  if (!existsSync(quantizedPath)) return false;
  const st = statSync(quantizedPath);
  const key = `${code()}:${st.size}:${st.mtimeMs}`;
  const stamp = () => { const d = statSync(dst, { throwIfNoEntry: false }); return d ? `${d.size}:${d.mtimeMs}` : "none"; };
  let saved = "";
  let external: string[] = [];
  try {
    const [stamp, data = "[]"] = readFileSync(`${dst}.key`, "utf8").split("\n");
    const files: unknown = JSON.parse(data);
    if (Array.isArray(files) && files.every((p) => typeof p === "string")) { saved = stamp; external = files; }
  } catch {  }
  const ready = () => external.every((p) => existsSync(join(dirname(quantizedPath), p)));
  if (saved === `${key} 0`) return false;
  if (saved === `${key} 1 ${stamp()}`) return ready();
  const tmp = `${dst}.${process.pid}.tmp`;
  try {
    const model = readFileSync(quantizedPath);
    external = [];
    for (const tensor of parse(model)?.inits.values() ?? []) {
      for (const entry of fields(model, tensor.body, tensor.end).filter((f) => f.no === 13)) {
        const parts = fields(model, entry.body, entry.end);
        const name = parts.find((f) => f.no === 1), value = parts.find((f) => f.no === 2);
        if (name && value && text(model, name) === "location") external.push(text(model, value));
      }
    }
    external = [...new Set(external)];
    if (!ready()) return false;
    const out = rewrite(model);
    if (out && !(existsSync(dst) && readFileSync(dst).equals(out))) {
      writeFileSync(tmp, out);
      renameRetrying(tmp, dst);
    }
    writeFileSync(`${dst}.key`, out ? `${key} 1 ${stamp()}\n${JSON.stringify(external)}` : `${key} 0`);
    return !!out;
  } catch {
    rmSync(tmp, { force: true });
    return false;
  }
}
