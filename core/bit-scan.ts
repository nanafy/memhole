import { EMBED } from "./models.ts";

export const STRIDE = Math.ceil(EMBED.dim / 96) * 12;
const PARTS = Math.ceil(EMBED.dim / 128), ROWS = 2048;
if (PARTS * 16 > STRIDE) throw new Error(`a row of ${STRIDE} bytes is too short to read ${EMBED.dim} bits of it, 128 at a time`);

const leb = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...leb(n >>> 7)]);
const section = (id: number, ...body: number[]) => [id, ...leb(body.length), ...body];
const [I32, V128, MEMORY] = [0x7f, 0x7b, [1, 0x6d]];
const get = (local: number) => [0x20, local], add = 0x6a, simd = (op: number) => [0xfd, ...leb(op)];
const read = (offset: number) => [...simd(0), 4, ...leb(offset)];
const [ROW, END, STEP, QUERY, OUT, SUM] = [0, 1, 2, 3, 4, 5];
const scan = [
  0x03, 0x40,
  ...Array.from({ length: PARTS }, (_, i) => [...get(ROW), ...read(i * 16), ...get(QUERY), ...read(i * 16), ...simd(0x51), ...simd(0x62), ...(i ? simd(0x6e) : [])]).flat(),
  ...simd(0x7d), ...simd(0x7f), 0x21, SUM,
  ...get(OUT), ...[0, 1, 2, 3].flatMap((lane) => [...get(SUM), ...simd(0x1b), lane, ...(lane ? [add] : [])]), 0x3b, 1, 0,
  ...get(OUT), 0x41, 2, add, 0x21, OUT,
  ...get(ROW), ...get(STEP), add, 0x22, ROW, ...get(END), 0x49, 0x0d, 0,
  0x0b, 0x0b,
];
const body = [1, 1, V128, ...scan];
const code = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
  ...section(1, 1, 0x60, 5, I32, I32, I32, I32, I32, 0), ...section(2, 1, ...MEMORY, ...MEMORY, 2, 0, 1), ...section(3, 1, 0),
  ...section(7, 1, 1, 0x73, 0, 0), ...section(10, 1, ...leb(body.length), ...body)]);

const COUNTS = STRIDE + 16, FIRST = COUNTS + ROWS * 2;
function load() {
  const memory = new WebAssembly.Memory({ initial: Math.ceil((FIRST + ROWS * STRIDE) / 65_536) });
  const run = new WebAssembly.Instance(new WebAssembly.Module(code), { m: { m: memory } }).exports.s as (row: number, end: number, stride: number, query: number, out: number) => void;
  return { run, held: new Uint8Array(memory.buffer), counts: new Uint16Array(memory.buffer, COUNTS, ROWS) };
}
let loaded: ReturnType<typeof load> | undefined;

export function differing(bits: Uint32Array, query: Uint8Array): Uint16Array {
  const { run, held, counts } = loaded ??= load();
  const all = new Uint8Array(bits.buffer, bits.byteOffset, bits.byteLength), out = new Uint16Array(all.length / STRIDE);
  held.set(query);
  for (let from = 0; from < out.length; from += ROWS) {
    const rows = Math.min(ROWS, out.length - from);
    held.set(all.subarray(from * STRIDE, (from + rows) * STRIDE), FIRST);
    run(FIRST, FIRST + rows * STRIDE, STRIDE, 0, COUNTS);
    out.set(counts.subarray(0, rows), from);
  }
  return out;
}
