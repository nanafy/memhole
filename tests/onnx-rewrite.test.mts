import * as ort from "onnxruntime-node";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alibiShortcut, ensureRewritten, gatherFirst, rewrite, splitSlices } from "../core/onnx-rewrite.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const varint = (n: number) => { const o: number[] = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return Buffer.from(o); };
const num = (no: number, v: number) => Buffer.concat([varint(no * 8), varint(v)]);
const msg = (no: number, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([varint(no * 8 + 2), varint(body.length), body]); };
const str = (no: number, s: string) => msg(no, Buffer.from(s, "utf8"));

const attrInt = (name: string, v: number) => msg(5, str(1, name), num(3, v), num(20, 2));
const attrInts = (name: string, vs: number[]) => msg(5, str(1, name), ...vs.map((v) => num(8, v)), num(20, 7));
const attrTensor = (name: string, t: Buffer) => msg(5, str(1, name), t, num(20, 4));
const node = (op: string, name: string, inputs: string[], outputs: string[], ...attrs: Buffer[]) =>
  msg(1, ...inputs.map((s) => str(1, s)), ...outputs.map((s) => str(2, s)), str(3, name), str(4, op), ...attrs);
const tensor = (name: string, dims: number[], type: number, raw: Buffer) =>
  msg(5, ...dims.map((d) => num(1, d)), num(2, type), str(8, name), msg(9, raw));
const i64 = (name: string, vals: number[], dims = [vals.length]) => tensor(name, dims, 7, Buffer.from(BigInt64Array.from(vals.map(BigInt)).buffer));
const bigVarint = (v: bigint) => { let u = BigInt.asUintN(64, v); const o: number[] = []; do { let b = Number(u & 127n); u >>= 7n; if (u) b |= 128; o.push(b); } while (u); return Buffer.from(o); };
const i64packed = (name: string, vals: number[]) =>
  msg(5, num(1, vals.length), num(2, 7), msg(7, ...vals.map((v) => bigVarint(BigInt(v)))), str(8, name));
const f32 = (name: string, vals: number[], dims: number[]) => tensor(name, dims, 1, Buffer.from(Float32Array.from(vals).buffer));
const constant = (out: string, t: Buffer) => node("Constant", out, [], [out], attrTensor("value", t));
const dim = (d: number | string) => msg(1, typeof d === "number" ? num(1, d) : str(2, d));
const info = (field: number, name: string, type: number, dims: (number | string)[]) =>
  msg(field, str(1, name), msg(2, msg(1, num(1, type), msg(2, ...dims.map(dim)))));
const model = (opset: number, ...graph: Buffer[]) =>
  Buffer.concat([num(1, 8), msg(8, str(1, ""), num(2, opset)), msg(7, ...graph, str(2, "g"))]);

type Out = { data: Float32Array; dims: readonly number[] };
async function run(bytes: Uint8Array, feeds: Record<string, ort.Tensor>): Promise<Out> {
  const s = await ort.InferenceSession.create(bytes);
  const y = (await s.run(feeds)).y;
  await s.release();
  return { data: y.data as Float32Array, dims: y.dims };
}
const same = (a: Out, b: Out) =>
  a.dims.join() === b.dims.join() && a.data.length === b.data.length && a.data.every((x, i) => Object.is(x, b.data[i]));

const table = Buffer.from(Int8Array.from([-128, -7, 0, 1, 2, 3, 50, -50, 127, 9, -9, 4, 5, 6, -1]).buffer);
const scale = (n: number) => Buffer.from(Float32Array.from({ length: n }, (_, i) => 0.0123 + i * 0.001).buffer);
const zero = (n: number) => Buffer.from(Int8Array.from({ length: n }, () => 3).buffer);

function lookup(scaleDims: number[], consumer: "Gather" | "Relu", extra: Buffer[] = []): Buffer {
  const n = scaleDims.length ? scaleDims[0] : 1;
  const tail = consumer === "Gather"
    ? [node("Gather", "gather", ["w_f", "ids"], ["y"])]
    : [node("Relu", "relu", ["w_f"], ["y"])];
  return model(13,
    node("DequantizeLinear", "dq", ["w", "s", "z"], ["w_f"]),
    ...tail,
    ...extra,
    tensor("w", [5, 3], 3, table),
    tensor("s", scaleDims, 1, scale(n)),
    tensor("z", scaleDims, 3, zero(n)),
    info(11, "ids", 7, ["n"]),
    info(12, "y", 1, consumer === "Gather" ? ["n", 3] : [5, 3]),
    info(13, "w_f", 1, [5, 3]),
  );
}
const ids = { ids: new ort.Tensor("int64", BigInt64Array.from([4n, 0n, 2n, 4n, 1n]), [5]) };

for (const dims of [[1], []]) {
  const before = lookup(dims, "Gather");
  const after = gatherFirst(before);
  ok(after !== null, `a one-scale table (scale dims [${dims}]) is rewritten`);
  if (after) {
    const a = await run(before, ids), b = await run(after, ids);
    ok(same(a, b), `the gathered rows are identical to the bit (${a.data.length} floats)`);
    ok(gatherFirst(after) === null, "a rewritten graph has nothing left to rewrite");
  }
}

const inner = msg(6, node("Identity", "inner", ["w_f"], ["z_out"]), str(2, "body"));
const withSubgraph = lookup([1], "Gather",
  [msg(1, str(2, "sink"), str(3, "if_like"), str(4, "Identity"), msg(5, str(1, "body"), inner, num(20, 5)))]);
ok(gatherFirst(withSubgraph) === null, "a table a subgraph also reads is left alone");
ok(gatherFirst(lookup([3], "Gather")) === null, "a table with one scale per column is left alone");
ok(gatherFirst(lookup([1], "Relu")) === null, "a dequantize that feeds anything but a Gather is left alone");
ok(gatherFirst(Buffer.from([])) === null, "an empty file is left alone");

function alibi(opts: { slopeDims?: readonly number[]; sliceEnd?: "T" | 2 } = {}): Buffer {
  const slopeDims = [...(opts.slopeDims ?? [3, 1, 1])];
  const slopes = Array.from({ length: slopeDims.reduce((a, b) => a * b, 1) }, (_, i) => -0.5 / (i + 1));
  const end = opts.sliceEnd ?? "T";
  return model(11,
    node("Shape", "shape", ["x"], ["shp"]),
    constant("one_idx", i64("one_idx", [1], [])),
    node("Gather", "gather", ["shp", "one_idx"], ["T"], attrInt("axis", 0)),
    node("Cast", "cast", ["T"], ["L"], attrInt("to", 7)),
    constant("zero_s", i64("zero_s", [0], [])),
    constant("one_s", i64("one_s", [1], [])),
    node("Range", "range", ["zero_s", "L", "one_s"], ["R"]),
    node("Unsqueeze", "col", ["R"], ["Rc"], attrInts("axes", [1])),
    node("Unsqueeze", "row", ["R"], ["Rr"], attrInts("axes", [0])),
    node("Sub", "sub", ["Rr", "Rc"], ["d"]),
    node("Abs", "abs", ["d"], ["ad"]),
    node("Unsqueeze", "u", ["ad"], ["u"], attrInts("axes", [0])),
    constant("c3", i64packed("c3", [3, -1, -1])),
    constant("c4", i64("c4", [3])),
    node("ConstantOfShape", "ones", ["c4"], ["ones"], attrTensor("value", i64("v", [1], [1]))),
    constant("neg", i64("neg", [-1], [])),
    node("Mul", "negs", ["ones", "neg"], ["negs"]),
    node("Equal", "eq", ["c3", "negs"], ["eq"]),
    node("Where", "where", ["eq", "ones", "c3"], ["S"]),
    node("Expand", "expand", ["u", "S"], ["e"]),
    node("Cast", "castf", ["e"], ["cf"], attrInt("to", 1)),
    constant("K", f32("K", slopes, slopeDims)),
    node("Mul", "slope", ["K", "cf"], ["m"]),
    node("Unsqueeze", "u4", ["m"], ["m4"], attrInts("axes", [0])),
    node("Cast", "cast2", ["m4"], ["m4c"], attrInt("to", 1)),
    ...(end === "T"
      ? [node("Unsqueeze", "end", ["T"], ["endv"], attrInts("axes", [0]))]
      : [constant("endv", i64("endv", [2]))]),
    constant("z0", i64("z0", [0])), constant("a2", i64("a2", [2])), constant("a3", i64("a3", [3])), constant("st", i64("st", [1])),
    node("Slice", "slice", ["m4c", "z0", "endv", "a2", "st"], ["s1"]),
    node("Slice", "slice1", ["s1", "z0", "endv", "a3", "st"], ["s2"]),
    constant("k2", f32("k2", [1.5], [])),
    node("Mul", "use", ["s2", "k2"], ["y"]),
    info(11, "x", 1, [1, "n", 4]),
    info(12, "y", 1, [1, 3, "n", "n"]),
  );
}
const xs = (t: number) => ({ x: new ort.Tensor("float32", new Float32Array(t * 4), [1, t, 4]) });

{
  const before = alibi(), after = alibiShortcut(before);
  ok(after !== null && after.length < before.length, "the bias block is rewritten");
  if (after) {
    for (const t of [1, 5, 7]) {
      const a = await run(before, xs(t)), b = await run(after, xs(t));
      ok(same(a, b), `T=${t}: the bias is identical to the bit (dims [${b.dims}])`);
    }
    const left = Buffer.from(after).toString("latin1");
    ok(!left.includes("Expand") && !left.includes("Slice") && !left.includes("Where"), "the Expand, both Slices and the shape arithmetic are gone");
    ok(alibiShortcut(after) === null, "a rewritten bias has nothing left to rewrite");
    const composed = rewrite(before);
    ok(!!composed && Buffer.from(composed).equals(after), "rewrite() applies it");
  }
}
for (const [label, opts] of [
  ["a slope constant narrower than the Expand keeps the Expand", { slopeDims: [1, 1, 1] }],
  ["a Slice that cuts the axis short is kept", { sliceEnd: 2 as const }],
] as const) {
  const before = alibi(opts), after = alibiShortcut(before) ?? before;
  const a = await run(before, xs(5)), b = await run(after, xs(5));
  ok(same(a, b), `${label} (dims [${b.dims}])`);
}
ok(alibiShortcut(lookup([1], "Gather")) === null, "a graph with no bias block is left alone");

function gated(opts: { axis?: number; noShape?: boolean; asInput?: boolean; lo?: number; external?: Buffer } = {}): Buffer {
  const axis = opts.axis ?? 2, lo = opts.lo ?? 3;
  const w = Buffer.from(Int8Array.from({ length: 24 }, (_, i) => ((i * 37) % 255) - 127).buffer);
  return model(13,
    node("DynamicQuantizeLinear", "dql", ["x"], ["xq", "xs", "xz"]),
    node("Mul", "scales", ["xs", "ws"], ["s"]),
    node("MatMulInteger", "mm", ["xq", "w", "xz", "wz"], ["acc"]),
    node("Cast", "cast", ["acc"], ["accf"], attrInt("to", 1)),
    node("Mul", "deq", ["accf", "s"], ["h"]),
    constant("a", i64("a", [axis])), constant("st", i64("st", [1])),
    constant("b0", i64("b0", [0])), constant("e0", i64("e0", [lo])),
    constant("b1", i64("b1", [lo])), constant("e1", i64("e1", [2 ** 53])),
    node("Slice", "slice", ["h", "b0", "e0", "a", "st"], ["g"]),
    node("Slice", "slice1", ["h", "b1", "e1", "a", "st"], ["u"]),
    node("Concat", "cat", ["u", "g"], ["y"], attrInt("axis", 2)),
    tensor("w", [4, 6], 3, w),
    tensor("wz", [6], 3, Buffer.from(Int8Array.from([0, 3, -2, 5, 1, -7]).buffer)),
    f32("ws", [0.011, 0.02, 0.0031, 0.07, 0.009, 0.013], [6]),
    ...(opts.external ? [opts.external] : []),
    opts.noShape ? msg(11, str(1, "x"), msg(2, msg(1, num(1, 1)))) : info(11, "x", 1, [1, "n", 4]),
    ...(opts.asInput ? [info(11, "w", 3, [4, 6])] : []),
    info(12, "y", 1, [1, "n", 6]),
  );
}
const xg = (t: number) => ({ x: new ort.Tensor("float32", Float32Array.from({ length: t * 4 }, (_, i) => Math.sin(i * 1.7) * 3), [1, t, 4]) });

for (const [label, opts] of [["axis 2 of 3", {}], ["axis -1", { axis: -1 }], ["an uneven cut", { lo: 1 }]] as const) {
  const before = gated(opts), after = splitSlices(before);
  ok(after !== null, `column Slices of a quantized MatMul are split (${label})`);
  if (after) {
    for (const t of [1, 6]) {
      const a = await run(before, xg(t)), b = await run(after, xg(t));
      ok(same(a, b), `${label}, T=${t}: the halves are identical to the bit (dims [${b.dims}])`);
    }
    const left = Buffer.from(after).toString("latin1");
    ok(!left.includes("Slice") && !left.includes("Constant"), `${label}: the Slices and their bounds are gone`);
    ok(splitSlices(after) === null, `${label}: a split graph has nothing left to split`);
  }
}
ok(splitSlices(gated({ axis: 1 })) === null, "a Slice across rows, not columns, is left alone");
ok(splitSlices(gated({ noShape: true })) === null, "a MatMul whose rank the file does not record is left alone");
{
  const before = gated({ asInput: true }), after = splitSlices(before);
  const kept = !!after && Buffer.from(after).includes(Buffer.from([0x42, 1, 0x77]));
  ok(kept, "a weight also listed as a graph input keeps its initializer");
  if (after) ok(same(await run(before, xg(3)), await run(after, xg(3))), "and the split is still identical to the bit");
}
ok(splitSlices(alibi()) === null, "a graph with no quantized MatMul is left alone");
{
  const before = gated(), composed = rewrite(before), alone = splitSlices(before);
  ok(!!composed && !!alone && Buffer.from(composed).equals(alone), "rewrite() applies it");
}

{
  const dir = mkdtempSync(join(tmpdir(), "onnx-key-"));
  const src = join(dir, "model_quantized.onnx"), dst = join(dir, "model_rewritten_quantized.onnx");
  const graph = gated();
  const atime = new Date(1_700_000_000_000), mtime = new Date(1_700_000_000_000);
  writeFileSync(src, graph); utimesSync(src, atime, mtime);
  ok(ensureRewritten(src) && Buffer.from(rewrite(graph)!).equals(readFileSync(dst)), "the first load writes the rewrite and its key");
  writeFileSync(src, Buffer.alloc(graph.length)); utimesSync(src, atime, mtime);
  ok(ensureRewritten(src) && Buffer.from(rewrite(graph)!).equals(readFileSync(dst)), "a matching key skips the rewrite (a zeroed source of the same size and mtime is never read)");
  writeFileSync(src, graph); utimesSync(src, atime, mtime);
  writeFileSync(dst, Buffer.from("an older version's graph"));
  ok(ensureRewritten(src) && Buffer.from(rewrite(graph)!).equals(readFileSync(dst)), "a graph written over by another version is rebuilt");
  const other = gated({ lo: 1 });
  writeFileSync(src, other); utimesSync(src, atime, new Date(mtime.getTime() + 5000));
  ok(ensureRewritten(src) && Buffer.from(rewrite(other)!).equals(readFileSync(dst)), "a changed source graph is rebuilt");
  const plain = gated({ axis: 1 });
  writeFileSync(src, plain); utimesSync(src, atime, new Date(mtime.getTime() + 10000));
  ok(rewrite(plain) === null && !ensureRewritten(src) && !ensureRewritten(src), "a graph with nothing to rewrite loads the original, keyed or not");
  rmSync(dir, { recursive: true, force: true });
}

{
  const dir = mkdtempSync(join(tmpdir(), "onnx-download-"));
  const src = join(dir, "model_quantized.onnx"), weights = join(dir, "weights.bin");
  const external = msg(5, num(1, 1), num(2, 3), str(8, "pending_weight"),
    msg(13, str(1, "location"), str(2, "weights.bin")), num(14, 1));
  writeFileSync(src, gated({ external }));
  ok(!ensureRewritten(src), "a graph with unfinished external weights loads the original downloader");
  writeFileSync(weights, Buffer.from([1]));
  ok(ensureRewritten(src) && ensureRewritten(src), "completed weights enable rewriting and the cached rewrite");
  unlinkSync(weights);
  ok(!ensureRewritten(src), "a cached rewrite cannot bypass a missing weights file");
  writeFileSync(weights, Buffer.from([1]));
  ok(ensureRewritten(src), "restoring external weights makes the cached rewrite usable again");
  writeFileSync(src, gated()); unlinkSync(weights);
  ok(ensureRewritten(src), "a changed source graph does not inherit old external-weight requirements");
  rmSync(dir, { recursive: true, force: true });
}

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("onnx-rewrite: all passed");
