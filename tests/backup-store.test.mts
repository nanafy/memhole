import { createHash } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import zlib, { gunzipSync, gzipSync } from "node:zlib";
import { memoryPlace, type Place } from "../integrations/backup/place.ts";
import { BackupRefused, FORMAT, openStore, type Writer } from "../integrations/backup/store.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const text = (s: string) => new TextEncoder().encode(s);
const refused = async (run: () => Promise<unknown>) => { try { await run(); return null; } catch (e) { return e as Error; } };
const me: Writer = { id: "writer-a", host: "desk" }, other: Writer = { id: "writer-b", host: "laptop" };
const names = async (place: Place, start: string) => (await place.list()).map((e) => e.name).filter((n) => n.startsWith(start));
const blobOf = (hash: string) => `blobs/${hash.slice(0, 2)}/${hash}.gz`;

function watched(place: Place, dies: (call: number, op: string, name: string) => boolean = () => false) {
  const writes: string[] = [];
  let calls = 0;
  const step = (op: string, name: string) => { if (dies(calls++, op, name)) throw Object.assign(new Error(`killed at ${op} ${name}`), { code: "EIO" }); };
  const on: Place = {
    read: async (n) => { step("read", n); return place.read(n); },
    write: async (n, b) => { step("write", n); writes.push(n); await place.write(n, b); },
    list: async () => { step("list", ""); return place.list(); },
    remove: async (n) => { step("remove", n); await place.remove(n); },
  };
  return { on, writes, calls: () => calls };
}
async function backup(place: Place, values: string[], highestId: number, opts: Parameters<ReturnType<typeof openStore>["begin"]>[1] = {}, writer = me) {
  const run = await openStore(place).begin({ writer, highestId }, opts);
  const refs = [];
  for (const v of values) refs.push(await run.put(text(v)));
  return { refs, ...(await run.finish({ rows: refs.map((r) => r.hash) })) };
}
async function sound(place: Place) {
  const lists = await openStore(place).lists();
  for (const name of (await names(place, "blobs/")).filter((n) => n.endsWith(".gz"))) {
    const file = await place.read(name);
    if (sha(gunzipSync(file!)) !== name.slice(9, 73)) return false;
  }
  return lists.every((l) => l.state === "reads" && l.resolves);
}

const place = memoryPlace();
const first = await backup(place, ["alpha", "beta", "alpha"], 10);
const alpha = sha("alpha"), beta = sha("beta");
ok(first.refs[0].hash === alpha && first.refs[2].hash === alpha && JSON.stringify(await names(place, "blobs/")) === JSON.stringify([blobOf(alpha), blobOf(beta)].sort()), "a blob is named by the hash of its bytes, and the same bytes are one file");
ok(Buffer.from(await openStore(place).read(alpha)).toString() === "alpha" && Buffer.from(gunzipSync((await place.read(blobOf(beta)))!)).toString() === "beta", "a blob reads back as it was put, and its file is gzip");
const lists1 = await openStore(place).lists();
ok(lists1.length === 1 && lists1[0].state === "reads" && lists1[0].resolves && JSON.stringify(lists1[0].list.content) === JSON.stringify({ rows: [alpha, beta, alpha] }) && lists1[0].number === 1 && lists1[0].list.format === FORMAT && lists1[0].list.highestId === 10 && lists1[0].list.writer.host === "desk" && lists1[0].list.blobs.length === 2 && first.list === lists1[0].name,
  "the first backup is list 1, with its writer, its highest id, every blob with its size, and what the caller gave it");
ok((await refused(() => openStore(place).read(sha("nothing"))))?.message.includes("missing or damaged") === true, "a blob that is not there fails the read");

const fake = gzipSync(text("alphb"));
ok(fake.length === (await place.read(blobOf(alpha)))!.length, "(the stand-in file has the size of the real one)");
await place.write(blobOf(alpha), fake);
ok((await refused(() => openStore(place).read(alpha)))?.message.includes("missing or damaged") === true, "a valid gzip of other bytes under a blob's name fails the read");
const w2 = watched(place);
const second = await backup(w2.on, ["alpha", "beta"], 10);
ok(w2.writes.length === 1 && w2.writes[0] === second.list && second.repaired.length === 0, "a run with nothing changed reuses every blob by name and size, and writes only its list");
const w3 = watched(place);
const third = await backup(w3.on, ["alpha", "beta"], 10, { verify: true });
ok(JSON.stringify(third.repaired) === JSON.stringify([blobOf(alpha)]) && w3.writes.includes(blobOf(alpha)) && !w3.writes.includes(blobOf(beta)) && Buffer.from(await openStore(place).read(alpha)).toString() === "alpha", "with verify the damaged blob is named and written again in that run, and the sound one is not");
await place.write(blobOf(beta), (await place.read(blobOf(beta)))!.slice(0, 9));
ok((await refused(() => openStore(place).read(beta))) !== null, "a cut-off blob fails the read");
const w4 = watched(place);
await backup(w4.on, ["alpha", "beta"], 10);
ok(w4.writes.includes(blobOf(beta)) && !w4.writes.includes(blobOf(alpha)) && (await sound(place)), "a blob with the right name and a wrong size is written again without verify");

ok(JSON.stringify((await openStore(place).lists()).map((l) => l.number)) === "[3,4]", "after four runs the two newest lists are left");
await backup(place, ["alpha", "gamma"], 11);
ok((await place.read(blobOf(beta))) !== null, "a blob that the list before still names stays");
const sixth = await backup(place, ["alpha", "gamma"], 11);
ok((await place.read(blobOf(beta))) === null && sixth.dropped.includes(blobOf(beta)) && (await sound(place)) && JSON.stringify((await openStore(place).lists()).map((l) => l.number)) === "[5,6]", "a blob that no remaining list names is dropped, and every list left has all its blobs");

await place.write("readme.txt", text("how to restore"));
await place.write("blobs/desktop.ini", text("a drive's own file"));
await place.write("lists/notes.json", text("{}"));
await backup(place, ["alpha"], 11);
ok((await place.read("readme.txt")) !== null && (await place.read("blobs/desktop.ini")) !== null && (await place.read("lists/notes.json")) !== null && (await openStore(place).lists()).length === 2, "a file with a name the store does not give is neither read as a list nor dropped");

const refusal = async (p: Place, highestId: number, opts = {}, writer = me) => { const e = await refused(() => backup(p, ["alpha"], highestId, opts, writer)); if (e && !(e instanceof BackupRefused)) throw e; return e?.message ?? null; };
const before = JSON.stringify(await place.list());
ok((await refusal(place, 11, {}, other))?.includes("desk") === true && JSON.stringify(await place.list()) === before, "a backup from another writer is refused with the first writer's host, and nothing changes");
ok((await refusal(place, 9))?.includes("9") === true && (await refusal(place, 9))?.includes("11") === true && JSON.stringify(await place.list()) === before, "an index that ends lower than the backup is refused with both numbers, and nothing changes");
const lastList = (await openStore(place).lists()).at(-1)!;
if (lastList.state === "reads") await place.remove(blobOf(lastList.list.blobs[0].hash));
ok((await refusal(place, 9)) !== null && (await refusal(place, 11, {}, other)) !== null && (await openStore(place).lists()).at(-1)!.state === "reads" && !(lastList.state === "reads" && (await openStore(place).lists()).some((l) => l.state === "reads" && l.number === lastList.number && l.resolves)), "a missing blob lifts neither rule, and its list reads but is not whole");
ok((await refusal(place, 11, { replace: true }, other)) !== null && (await refusal(place, 9, { takeOver: true })) !== null, "replace does not make a stranger the writer, and take-over does not let a lower index in");
ok((await refusal(place, 11, { takeOver: true }, other)) === null && (await refusal(place, 11)) !== null, "take-over makes the other one the writer, and the first is then the stranger");
ok((await refusal(place, 3, { replace: true }, other)) === null && (await sound(place)), "replace takes a lower index");

const future = memoryPlace();
await backup(future, ["alpha"], 5);
const body = JSON.stringify({ format: FORMAT + 1, number: 2, writer: me, highestId: 5, blobs: [], content: null }), hash = sha(body);
await future.write(`lists/2-${hash.slice(0, 8)}.json`, text(`${hash}\n${body}`));
ok((await refusal(future, 5))?.includes("newer memhole") === true && (await refusal(future, 5, { replace: true, takeOver: true }))?.includes("newer memhole") === true && (await names(future, "lists/")).length === 2, "a list of a newer format stops every run, whatever it is told");
const torn = memoryPlace();
await backup(torn, ["alpha"], 5);
const only = (await names(torn, "lists/"))[0];
await torn.write(only, text(Buffer.from((await torn.read(only))!).toString().replace('"highestId":5', '"highestId":1')));
ok((await openStore(torn).lists())[0].state === "broken" && (await refusal(torn, 5))?.includes("none of them can be read") === true && (await names(torn, "lists/")).length === 1, "a list whose bytes fail its own hash does not read, and a folder with only such lists is refused");
ok((await refusal(torn, 5, { replace: true })) === null && JSON.stringify((await openStore(torn).lists()).map((l) => [l.number, l.state])) === '[[2,"reads"]]', "replace starts over: the new list takes the next number and the unreadable one goes");
const twins = memoryPlace();
await backup(twins, ["alpha"], 5);
const one = (await names(twins, "lists/"))[0], twinBody = JSON.stringify({ format: FORMAT, number: 1, writer: other, highestId: 99, blobs: [], content: null }), twinHash = sha(twinBody);
await twins.write(`lists/1-${twinHash.slice(0, 8)}.json`, text(`${twinHash}\n${twinBody}`));
const order = (await openStore(twins).lists()).map((l) => l.name);
ok(order.length === 2 && order[0] < order[1] && order.includes(one), "two lists with one number are ordered by the hex in their names");

const moved = memoryPlace();
await backup(moved, ["alpha"], 1);
await moved.write(`blobs/00/${alpha}.gz`, (await moved.read(blobOf(alpha)))!);
await moved.remove(blobOf(alpha));
await backup(moved, ["alpha"], 1);
ok((await moved.read(blobOf(alpha))) !== null && (await moved.read(`blobs/00/${alpha}.gz`)) !== null, "a blob file in a folder that its name does not start with counts for nothing, so the blob is written again, and the stray file is left");

const held = memoryPlace();
await backup(held, ["one"], 1);
await backup(held, ["two"], 2);
const oldest = (await names(held, "lists/"))[0];
const stuck = await backup(watched(held, (_, op, name) => op === "remove" && name === oldest).on, ["three"], 3);
ok(JSON.stringify(stuck.refused) === JSON.stringify([oldest]) && (await held.read(blobOf(sha("one")))) !== null && (await sound(held)) && (await names(held, "lists/")).length === 3, "a list whose delete is refused is named, the run ends well, and its blobs stay so that every list still has all of them");
await backup(held, ["three"], 3);
ok((await names(held, "lists/")).length === 2 && (await held.read(blobOf(sha("one")))) === null && (await sound(held)), "the next run removes it");

const raw = async (p: Place, number: number | string, body: string) => { const name = `lists/${number}-${sha(body).slice(0, 8)}.json`; await p.write(name, text(`${sha(body)}\n${body}`)); return name; };
const open = memoryPlace();
await backup(open, ["alpha"], 1);
await backup(open, ["omega"], 50, { takeOver: true }, other);
const stolen = (await names(open, "lists/"))[0], stolenBytes = (await open.read(stolen))!;
await open.write(stolen.replace("lists/1-", "lists/3-"), stolenBytes);
ok((await refusal(open, 1))?.includes("laptop") === true && (await open.read(blobOf(sha("omega")))) !== null, "an old list copied under a higher number does not read, so it lifts no rule and nothing is dropped");
const good = { format: FORMAT, number: 0, writer: me, highestId: 1, blobs: [{ hash: alpha, size: 1 }], content: null };
const bad: [string, string][] = [["cut-off JSON", "{"], ["null", "null"], ["an empty object", "{}"], ["no format", JSON.stringify({ ...good, format: undefined })], ["format 0", JSON.stringify({ ...good, format: 0 })],
  ["no highest id", JSON.stringify({ ...good, highestId: undefined })], ["a blob that is null", JSON.stringify({ ...good, blobs: [null] })], ["a blob without a size", JSON.stringify({ ...good, blobs: [{ hash: alpha }] })],
  ["a blob hash that is a path", JSON.stringify({ ...good, blobs: [{ hash: "ab/notes", size: 1 }] })], ["a host with a line break", JSON.stringify({ ...good, writer: { id: "x", host: "a\nb" } })], ["a writer that is a number", JSON.stringify({ ...good, writer: 7 })],
  ...["\u0085", "\u2028", "\u2029"].map((c): [string, string] => [`a host with the line separator ${c.codePointAt(0)!.toString(16)}`, JSON.stringify({ ...good, writer: { id: "x", host: `a${c}b` } })]),
  ["an empty writer id", JSON.stringify({ ...good, writer: { id: "", host: "h" } })], ["a host of 201 characters", JSON.stringify({ ...good, writer: { id: "x", host: "h".repeat(201) } })],
  ["a highest id below zero", JSON.stringify({ ...good, highestId: -1 })], ["a highest id with a fraction", JSON.stringify({ ...good, highestId: 1.5 })], ["a format with a fraction", JSON.stringify({ ...good, format: 1.5 })],
  ["a blob size with a fraction", JSON.stringify({ ...good, blobs: [{ hash: alpha, size: 1.5 }] })], ["a blob size below zero", JSON.stringify({ ...good, blobs: [{ hash: alpha, size: -1 }] })],
  ["a blob hash of 64 characters that are not hex", JSON.stringify({ ...good, blobs: [{ hash: "g".repeat(64), size: 1 }] })], ["a blob hash of 63 hex", JSON.stringify({ ...good, blobs: [{ hash: "a".repeat(63), size: 1 }] })], ["a blob hash of 65 hex", JSON.stringify({ ...good, blobs: [{ hash: "a".repeat(65), size: 1 }] })],
  ["a blob hash in capitals", JSON.stringify({ ...good, blobs: [{ hash: "A".repeat(64), size: 1 }] })], ["a blob hash with a line before it", JSON.stringify({ ...good, blobs: [{ hash: `x\n${"a".repeat(64)}`, size: 1 }] })],
  ["a blob hash that is a list of one hash", JSON.stringify({ ...good, blobs: [{ hash: [alpha], size: 1 }] })], ["a second blob that is null", JSON.stringify({ ...good, blobs: [{ hash: alpha, size: 1 }, null] })], ["a second blob without a size", JSON.stringify({ ...good, blobs: [{ hash: "0".repeat(64), size: 1 }, { hash: "f".repeat(64) }] })]];
const wrong: string[] = [];
for (const [what, body] of bad) {
  const p = memoryPlace();
  await backup(p, ["alpha"], 5);
  await raw(p, 0, body);
  const found = (await openStore(p).lists())[0];
  if (found.number !== 0 || found.state !== "broken" || !(await refusal(p, 4))?.includes("ends at message 4") || (await refusal(p, 5)) !== null) wrong.push(what);
}
ok(wrong.length === 0, `a list that passes its hash but lacks a part the store relies on does not read, and the rules hold beside it: ${bad.length} kinds (${wrong.join(", ") || "all"})`);
const marks = memoryPlace();
const withMark = await raw(marks, 1, JSON.stringify({ ...good, number: 1, blobs: [], content: "\ufffd" }));
ok((await openStore(marks).lists())[0].state === "reads", "(a list with an odd character in it reads)");
const bytesOf = Buffer.from((await marks.read(withMark))!), at = bytesOf.indexOf(Buffer.from([0xef, 0xbf, 0xbd]));
await marks.write(withMark, Buffer.concat([bytesOf.subarray(0, at), Buffer.from([0xff]), bytesOf.subarray(at + 3)]));
ok((await openStore(marks).lists())[0].state === "broken", "the hash is of the file's bytes, so a byte that decodes to the same character still breaks it");
await marks.write(withMark, text(Buffer.from(bytesOf).toString().replace("\n", " ")));
ok((await openStore(marks).lists())[0].state === "broken", "a list without the line break after its hash does not read");
const high = memoryPlace();
await raw(high, "0009", JSON.stringify({ ...good, number: 9, blobs: [] }));
ok((await openStore(high).lists())[0].state === "broken", "a list number written another way than the store writes it does not read");
await raw(high, "9007199254740992", JSON.stringify({ ...good, blobs: [] }).replace('"number":0', '"number":9007199254740992'));
ok((await openStore(high).lists()).every((l) => l.state === "broken"), "a list number too high to count with does not read");
await high.remove((await names(high, "lists/9007"))[0]);
await raw(high, Number.MAX_SAFE_INTEGER, JSON.stringify({ ...good, number: Number.MAX_SAFE_INTEGER, blobs: [] }));
ok((await refusal(high, 5, { replace: true }))?.includes("too high") === true && (await names(high, "lists/")).length === 2, "a list number that cannot be counted past stops the run, so no list is written that the store would not see");
const early = memoryPlace();
await backup(early, ["alpha"], 5);
await raw(early, 0, JSON.stringify({ ...good, format: FORMAT + 1 }));
ok((await refusal(early, 5))?.includes("newer memhole") === true, "a list of a newer format stops the run also when it is the oldest");

const nine = memoryPlace();
for (let n = 1; n <= 10; n++) await backup(nine, [`v${n}`], n);
ok(JSON.stringify((await openStore(nine).lists()).map((l) => l.number)) === "[9,10]", "list 10 is newer than list 9");
await nine.remove(blobOf(sha("v10")));
await backup(nine, ["v11"], 11);
ok(JSON.stringify((await openStore(nine).lists()).map((l) => l.number)) === "[9,11]" && (await sound(nine)), "a list with a missing blob is not the one kept beside the new one");

const sized = memoryPlace();
await backup(sized, ["keep"], 1);
const loose = gzipSync(text("payload"), { level: 0 });
await sized.write(blobOf(sha("payload")), loose);
const ws = watched(sized), again = await backup(ws.on, ["keep", "payload"], 1);
ok(loose.length !== gzipSync(text("payload")).length && !ws.writes.some((n) => n.startsWith("blobs/")) && again.refs[1].size === loose.length && again.repaired.length === 0, "a whole blob file that no list recorded is not written again, and is recorded with the size it has");
const garbled = memoryPlace();
const wg = watched(garbled);
const lied = await refused(() => backup({ ...wg.on, write: (n, b) => garbled.write(n, n.startsWith("blobs/") ? gzipSync(text("other")) : b) }, ["x"], 1));
ok(lied?.message.includes("did not read back") === true && (await names(garbled, "lists/")).length === 0, "a blob that does not read back as written fails the run before any list names it");

const tidy = memoryPlace();
await backup(tidy, ["alpha"], 1);
await tidy.write("readme.txt", text("x"));
await tidy.write("lists/desktop.ini", text("x"));
await tidy.write("blobs/ab/notes.gz", text("x"));
const wt = watched(tidy), opened: string[] = [];
await backup({ ...wt.on, read: (n) => { opened.push(n); return tidy.read(n); } }, ["alpha"], 1, { verify: true });
ok(opened.length > 0 && opened.every((n) => /^(lists\/\d+-[0-9a-f]{8}\.json|blobs\/[0-9a-f]{2}\/[0-9a-f]{64}\.gz)$/.test(n)), "a run opens no file but its lists and blobs");
opened.length = 0;
const spied = openStore({ ...tidy, read: (n) => { opened.push(n); return tidy.read(n); } });
ok((await refused(() => spied.read("ab/notes"))) !== null && (await refused(() => spied.read("g".repeat(64)))) !== null && (await refused(() => spied.read("ab".repeat(8)))) !== null && (await refused(() => spied.read(`${alpha}x`))) !== null && (await refused(() => spied.read(`../${alpha}`))) !== null && (await refused(() => spied.read(alpha.toUpperCase()))) !== null && opened.length === 0, "a hash that is not one is refused before any file is opened");

const sizes = memoryPlace();
await backup(sizes, ["p", "q"], 1);
const fat = (v: string) => gzipSync(text(v), { level: 0 });
await sizes.write(blobOf(sha("p")), fat("p"));
ok((await openStore(sizes).lists())[0].state === "reads" && !(await openStore(sizes).lists()).some((l) => l.state === "reads" && l.resolves), "a list whose blob has another size than it recorded is not whole");
const wz = watched(sizes), resized = await backup(wz.on, ["p", "q"], 1);
ok(!wz.writes.some((n) => n.startsWith("blobs/")) && resized.refs[0].size === fat("p").length && resized.repaired.length === 0 && (await sound(sizes)), "a whole blob with another size than recorded is read, kept as it is, and recorded with the size it has");
await sizes.write(blobOf(sha("fresh")), text("not gzip"));
const mended = await backup(sizes, ["p", "q", "fresh"], 1);
ok(JSON.stringify(mended.repaired) === JSON.stringify([blobOf(sha("fresh"))]) && Buffer.from(await openStore(sizes).read(sha("fresh"))).toString() === "fresh", "a damaged file under the name of a blob that no list recorded is written again and named, without verify");
for (const v of ["p", "q"]) { const f = Buffer.from((await sizes.read(blobOf(sha(v))))!); f[f.length - 1] ^= 1; await sizes.write(blobOf(sha(v)), f); }
const all = await backup(sizes, ["p", "q", "fresh"], 1, { verify: true });
ok(all.repaired.length === 2 && (await sound(sizes)) && Buffer.from(await openStore(sizes).read(sha("q"))).toString() === "q", "verify reads every blob it would reuse, not only the first");

const pairOf = memoryPlace();
await backup(pairOf, ["base"], 1);
await raw(pairOf, 2, JSON.stringify({ ...good, number: 2, blobs: [], highestId: 5 }));
await raw(pairOf, 2, JSON.stringify({ ...good, number: 2, blobs: [], highestId: 50, writer: other }));
ok((await refusal(pairOf, 60))?.includes("laptop") === true && (await refusal(pairOf, 60, {}, other)) !== null && (await refusal(pairOf, 10, { takeOver: true }))?.includes("ends at message 10") === true && (await names(pairOf, "lists/")).length === 3,
  "with two lists of one number the rules hold against each, whichever name sorts last");

const strict = memoryPlace();
await backup(strict, ["base"], 1);
const never: string[] = [];
for (const [what, source] of [["an empty host", { writer: { id: "a", host: "" }, highestId: 2 }], ["a host of 201 characters", { writer: { id: "a", host: "h".repeat(201) }, highestId: 2 }], ["a highest id that is no number", { writer: me, highestId: NaN }], ["an empty writer id", { writer: { id: "", host: "h" }, highestId: 2 }]] as const) {
  const e = await refused(() => openStore(strict).begin(source));
  if (!e || e instanceof BackupRefused || (await names(strict, "lists/")).length !== 1) never.push(what);
}
ok(never.length === 0, `a run with a writer or a highest id that a list could not hold does not start (${never.join(", ") || "4 kinds"})`);
const moving = { writer: { ...me }, highestId: 2 }, runM = await openStore(strict).begin(moving);
moving.writer.id = "writer-b";
moving.writer.host = "elsewhere";
moving.highestId = 0;
await runM.finish(null);
const said = (await openStore(strict).lists()).at(-1)!;
ok(said.state === "reads" && said.list.writer.id === me.id && said.list.writer.host === me.host && said.list.highestId === 2, "a list says the writer and the highest id the rules judged, also when the caller changed them afterwards");


const rawBytes = async (p: Place, number: number, body: Uint8Array) => { const name = `lists/${number}-${sha(body).slice(0, 8)}.json`; await p.write(name, Buffer.concat([text(`${sha(body)}\n`), body])); return name; };
const mine2 = JSON.stringify({ ...good, number: 2, blobs: [], highestId: 1 });
const badByte = Buffer.from(mine2.replace('"host":"desk"', '"host":"de?k"'), "latin1");
badByte[badByte.indexOf("?")] = 0xff;
const spelled: string[] = [];
for (const [what, body] of [["a byte that is no UTF-8", badByte], ["a number spelled with a fraction that rounds away", text(mine2.replace('"format":1', '"format":1.00000000000000001'))], ["a space", text(mine2.replace(",", ", "))], ["a name given twice", text(mine2.replace("{", '{"highestId":90,'))],
  ["its parts in another order", text(JSON.stringify({ number: 2, format: FORMAT, writer: me, highestId: 1, blobs: [], content: null }))], ["a part the store does not write", text(JSON.stringify({ ...JSON.parse(mine2), more: 1 }))],
  ["a writer with its parts in another order", text(JSON.stringify({ ...JSON.parse(mine2), writer: { host: me.host, id: me.id } }))], ["a blob given twice", text(JSON.stringify({ ...JSON.parse(mine2), blobs: [{ hash: alpha, size: 1 }, { hash: alpha, size: 1 }] }))],
  ["blobs out of order", text(JSON.stringify({ ...JSON.parse(mine2), blobs: [{ hash: "f".repeat(64), size: 1 }, { hash: "0".repeat(64), size: 1 }] }))], ["a blob with a part more", text(JSON.stringify({ ...JSON.parse(mine2), blobs: [{ hash: alpha, size: 1, more: 1 }] }))],
  ["content nested deeper than JSON can be written", text(mine2.replace('"content":null', `"content":${"[".repeat(15000)}${"]".repeat(15000)}`))]] as const) {
  const p = memoryPlace();
  await backup(p, ["theirs"], 50, {}, other);
  const name = await rawBytes(p, 2, body);
  if ((await openStore(p).lists()).find((l) => l.name === name)?.state !== "broken" || !(await refusal(p, 1))?.includes("laptop") || (await p.read(blobOf(sha("theirs")))) === null) spelled.push(what);
}
ok(spelled.length === 0, `a list whose bytes are not the ones the store writes does not read, so it lifts no rule (${spelled.join(", ") || "11 kinds"})`);
const namedBy = memoryPlace();
await backup(namedBy, ["n"], 1);
const listFile = (await namedBy.read((await names(namedBy, "lists/"))[0]))!;
ok((await names(namedBy, "lists/"))[0] === `lists/1-${sha(listFile.subarray(65)).slice(0, 8)}.json` && sha(listFile.subarray(65)) === Buffer.from(listFile.subarray(0, 64)).toString(), "a list's name ends in the first 8 hex of its body's hash");

const once = memoryPlace();
await backup(once, ["base"], 1);
const runO = await openStore(once).begin({ writer: me, highestId: 2 });
await runO.put(text("z"));
await runO.finish(null);
ok((await refused(() => runO.put(text("base")))) !== null && (await refused(() => runO.finish(null))) !== null && (await names(once, "lists/")).length === 2 && (await sound(once)), "a run that has written its list takes no more blobs and writes no second list");
const swapped = Buffer.from((await once.read(blobOf(sha("z"))))!);
swapped[swapped.length - 1] ^= 1;
await once.write(blobOf(sha("z")), swapped);
const set = { verify: true }, runV = await openStore(once).begin({ writer: me, highestId: 2 }, set);
set.verify = false;
await runV.put(text("z"));
ok((await runV.finish(null)).repaired.length === 1 && Buffer.from(await openStore(once).read(sha("z"))).toString() === "z", "a run verifies as it was begun, also when the caller changes the setting afterwards");

const orders: boolean[] = [];
for (let i = 0; orders.length < 2 && i < 200; i++) {
  const p = memoryPlace();
  await backup(p, ["base"], 1);
  const low = await raw(p, 2, JSON.stringify({ ...good, number: 2, blobs: [], highestId: 6, content: i })), high = await raw(p, 2, JSON.stringify({ ...good, number: 2, blobs: [], highestId: 80 }));
  if (orders.includes(low < high)) continue;
  orders.push(low < high);
  ok((await refusal(p, 10))?.includes("backup at 80") === true && (await names(p, "lists/")).length === 3, `the higher of two lists with one number stops an older index, when its name sorts ${low < high ? "last" : "first"}`);
}
ok(orders.length === 2, "both orders of two names were tried");
const both = memoryPlace();
await backup(both, ["x", "y"], 1);
const sizeOf = async (v: string) => (await both.read(blobOf(sha(v))))!.length;
await raw(both, 2, JSON.stringify({ ...good, number: 2, blobs: [{ hash: sha("x"), size: await sizeOf("x") }] }));
await raw(both, 2, JSON.stringify({ ...good, number: 2, blobs: [{ hash: sha("y"), size: await sizeOf("y") }] }));
const seen: string[] = [];
await backup({ ...both, read: (n) => { seen.push(n); return both.read(n); } }, ["x", "y"], 1);
ok(!seen.some((n) => n.startsWith("blobs/")), "a blob that either of two lists with one number recorded is reused without being read");

const wrongSize = memoryPlace();
await backup(wrongSize, ["r"], 1);
await wrongSize.write(blobOf(sha("r")), text("no gzip, and another size"));
ok(JSON.stringify((await backup(wrongSize, ["r"], 1)).repaired) === JSON.stringify([blobOf(sha("r"))]) && (await sound(wrongSize)), "a damaged blob with another size than recorded is written again and named, without verify");
const back = memoryPlace();
await backup(back, ["a"], 1);
await backup(back, ["b"], 2);
await back.remove(blobOf(sha("b")));
await backup(back, ["b"], 3);
ok(JSON.stringify((await openStore(back).lists()).map((l) => l.number)) === "[2,3]" && (await sound(back)), "a list whose missing blob this run wrote again is the one kept beside the new one");
const bare = memoryPlace();
await bare.write(blobOf(sha("stray")), gzipSync(text("stray")));
await backup(bare, ["first"], 1);
ok((await bare.read(blobOf(sha("stray")))) === null && (await sound(bare)), "a blob that no list names goes, also from a folder that had no list");

for (const [what, start, opts] of [["list", "lists/", {}], ["blob", "blobs/", { verify: true }]] as const) {
  const p = memoryPlace();
  await backup(p, ["held"], 50);
  const before = JSON.stringify(await p.list());
  const e = await refused(() => backup(watched(p, (_, op, name) => op === "read" && name.startsWith(start)).on, ["held"], what === "list" ? 1 : 50, opts));
  ok((e as { code?: string } | null)?.code === "EIO" && JSON.stringify(await p.list()) === before, `a ${what} that the place cannot open stops the run, and nothing is written or dropped`);
}

const odd = memoryPlace();
await backup(odd, ["one"], 1);
await backup(odd, ["two"], 2);
const oddBefore = JSON.stringify(await odd.list()), runR = await openStore(odd).begin({ writer: me, highestId: 3 });
await runR.put(text("two"));
const unkept = await refused(() => runR.finish({ id: (JSON as unknown as { rawJSON: (s: string) => unknown }).rawJSON("9007199254740993") }));
ok(unkept?.message.includes("would not read back") === true && JSON.stringify(await odd.list()) === oddBefore, "a list whose content JSON does not give back as it was is not written, and nothing is dropped");
ok((await refused(() => runR.finish(null)))?.message.includes("has failed") === true && JSON.stringify(await odd.list()) === oddBefore, "a run whose list could not be written is over, and a new one has to be begun");
const slowRead: Place = { ...odd, read: async (n) => { await new Promise((r) => setTimeout(r, 20)); return odd.read(n); } };
const runE = await openStore(slowRead).begin({ writer: me, highestId: 3 }, { verify: true }), soon = runE.put(text("one")), listE = runE.finish(null), late = refused(() => runE.put(text("late")));
const namedE = (await listE).list;
const madeE = (await openStore(odd).lists()).find((l) => l.name === namedE);
ok((await soon).hash === sha("one") && madeE?.state === "reads" && JSON.stringify(madeE.list.blobs.map((b) => b.hash)) === JSON.stringify([sha("one")]) && (await refused(() => runE.put(text("later"))))?.message.includes("has written its list") === true && (await late)?.message.includes("has written its list") === true && (await odd.read(blobOf(sha("late")))) === null && (await sound(odd)),
  "a list asked for while a blob is still being kept waits for it and names it, and a blob asked for after the list is refused");
const twice = memoryPlace();
await backup(twice, ["old"], 1);
await twice.write(blobOf(sha("old")), text("damaged"));
const tw = watched(twice), runT = await openStore(tw.on).begin({ writer: me, highestId: 1 }, { verify: true });
await Promise.all([runT.put(text("new")), runT.put(text("new")), runT.put(text("old")), runT.put(text("old"))]);
const doneT = await runT.finish(null);
ok(tw.writes.filter((n) => n.startsWith("blobs/")).length === 2 && doneT.repaired.length === 1 && (await sound(twice)), "the same bytes kept twice at once are written once, and a repair is named once");
const tr = { ...twice, reads: [] as string[] }, runD = await openStore({ ...twice, read: (n) => { tr.reads.push(n); return twice.read(n); } }).begin({ writer: me, highestId: 1 }, { verify: true });
await runD.put(text("new"));
await runD.put(text("new"));
ok(tr.reads.filter((n) => n === blobOf(sha("new"))).length === 1 && (await backup(memoryPlace(), ["n1", "n2"], 1)).repaired.length === 0, "a blob kept twice in one run is read once, and a new blob is no repair");
const hurt = memoryPlace();
await backup(hurt, ["good1"], 1);
await hurt.write(blobOf(sha("x2")), gzipSync(text("x2"), { level: 0 }));
await raw(hurt, 2, JSON.stringify({ ...good, number: 2, blobs: [{ hash: sha("x2"), size: (await hurt.read(blobOf(sha("x2"))))!.length }] }));
const bent = Buffer.from((await hurt.read(blobOf(sha("x2"))))!);
bent[bent.length - 1] ^= 1;
await hurt.write(blobOf(sha("x2")), bent);
const runH = await openStore({ ...hurt, write: (n, b) => hurt.write(n, n.startsWith("blobs/") ? text("lost on the way") : b) }).begin({ writer: me, highestId: 1 }, { verify: true });
const putFailed = await refused(() => runH.put(text("x2"))), afterFail = await refused(() => runH.finish(null));
ok(putFailed !== null && afterFail?.message.includes("has failed") === true && (await refused(() => runH.put(text("y")))) !== null && (await names(hurt, "lists/")).length === 2 && Buffer.from(await openStore(hurt).read(sha("good1"))).toString() === "good1",
  "a run with a blob that could not be kept writes no list and drops nothing, so the whole backup before it stays");

const calm = memoryPlace();
await backup(calm, ["good"], 1);
const calmBefore = JSON.stringify(await calm.list()), realGunzip = zlib.gunzipSync;
zlib.gunzipSync = (() => { throw Object.assign(new Error("out of memory"), { code: "Z_MEM_ERROR" }); }) as typeof zlib.gunzipSync;
syncBuiltinESMExports();
const noMemory = await refused(() => backup(calm, ["good"], 1, { verify: true }));
zlib.gunzipSync = realGunzip;
syncBuiltinESMExports();
ok((noMemory as NodeJS.ErrnoException | null)?.code === "Z_MEM_ERROR" && JSON.stringify(await calm.list()) === calmBefore && (await sound(calm)), "a blob that could not be unpacked for a reason that is not its own is not written again, and the run stops");

const tie = memoryPlace();
await backup(tie, ["x"], 1);
const xSize = (await tie.read(blobOf(sha("x"))))!.length;
for (const size of [xSize, xSize + 1, xSize - 1]) await raw(tie, 2, JSON.stringify({ ...good, number: 2, blobs: [{ hash: sha("x"), size }] }));
const tieSeen: string[] = [];
await backup({ ...tie, read: (n) => { tieSeen.push(n); return tie.read(n); } }, ["x"], 1);
ok(!tieSeen.some((n) => n.startsWith("blobs/")), "a blob with the size that any of the lists with the highest number recorded is reused without being read");

const second2 = memoryPlace();
await backup(second2, ["a"], 1);
const pq = await backup(second2, ["p", "q"], 2);
await second2.remove(blobOf([...pq.refs].sort((x, y) => (x.hash < y.hash ? -1 : 1))[1].hash));
ok((await openStore(second2).lists()).find((l) => l.number === 2 && l.state === "reads" && !l.resolves) !== undefined, "a list whose second blob is missing does not resolve");
await backup(second2, ["z"], 3);
ok(JSON.stringify((await openStore(second2).lists()).map((l) => l.number)) === "[1,3]" && (await sound(second2)), "a list whose second blob is missing is not the one kept");
const many = memoryPlace();
await backup(many, ["a"], 1);
for (const n of [2, 3]) await raw(many, n, JSON.stringify({ ...good, number: n, blobs: [] }));
await backup(many, ["a"], 1);
ok(JSON.stringify((await openStore(many).lists()).map((l) => l.number)) === "[3,4]", "of three older lists that are whole, the newest is the one kept");
const held2 = memoryPlace();
const first2 = await backup(held2, ["a", "b"], 1);
await backup(held2, ["c"], 2);
const out2 = await backup(watched(held2, (_, op, name) => op === "remove" && name === first2.list).on, ["d"], 3);
ok(out2.refused.includes(first2.list) && (await held2.read(blobOf(sha("a")))) !== null && (await held2.read(blobOf(sha("b")))) !== null && (await sound(held2)), "a list whose delete is refused keeps every blob it names");

const failing = memoryPlace();
await backup(failing, ["one"], 1);
await backup(failing, ["two"], 2);
const lasting = async () => JSON.stringify((await failing.list()).map((e) => e.name).filter((n) => !n.includes(sha("three"))));
const whatWas = await lasting();
const noList = await refused(() => backup(watched(failing, (_, op, name) => op === "write" && name.startsWith("lists/")).on, ["three"], 3));
ok((noList as NodeJS.ErrnoException | null)?.code === "EIO" && (await lasting()) === whatWas && (await sound(failing)), "a list that could not be written ends the run, and nothing is dropped");
ok(((await refused(() => backup(watched(failing, (_, op) => op === "list").on, ["three"], 3))) as NodeJS.ErrnoException | null)?.code === "EIO", "a folder that cannot be listed stops the run");
await failing.write(blobOf(sha("two")), text("damaged, and of another size"));
const notBack = await refused(() => backup({ ...failing, write: (n, b) => failing.write(n, n.startsWith("blobs/") ? text("lost on the way") : b) }, ["two"], 3));
ok(notBack?.message.includes("did not read back") === true && (await names(failing, "lists/")).length === 2, "a repaired blob that does not read back stops the run before any list names it");

const near = memoryPlace();
await backup(near, ["n"], 1);
const nearList = (await names(near, "lists/"))[0], strangers = [`${blobOf(sha("n"))}.bak`, `${nearList}.bak`, nearList.replace(".json", "0.json"), nearList.replace(/.\.json$/, ".json"), `x${blobOf(sha("n"))}`, `x${nearList}`];
for (const n of strangers) await near.write(n, text("a stranger's file"));
const nearSeen: string[] = [];
await backup({ ...near, read: (n) => { nearSeen.push(n); return near.read(n); } }, ["n"], 1, { verify: true });
ok((await Promise.all(strangers.map((n) => near.read(n)))).every((b) => b !== null) && !nearSeen.some((n) => strangers.includes(n)) && (await openStore(near).lists()).length === 2 && (await sound(near)), "a file whose name only begins or ends like a blob's or a list's is not opened, counted or dropped");
const turned = memoryPlace();
await backup(turned, ["a"], 1);
for (const i of [1, 2, 3]) await raw(turned, 2, JSON.stringify({ ...good, number: 2, blobs: [], content: i }));
const inOrder = (await openStore(turned).lists()).map((l) => l.name), backwards = (await openStore({ ...turned, list: async () => (await turned.list()).reverse() }).lists()).map((l) => l.name);
ok(JSON.stringify(backwards) === JSON.stringify(inOrder) && JSON.stringify(inOrder.slice(1)) === JSON.stringify([...inOrder.slice(1)].sort()) && inOrder[0].startsWith("lists/1-"), "lists are ordered by their numbers and then their names, in whatever order the place gives them");
const ahead = memoryPlace();
const futureBody = Buffer.from(JSON.stringify({ ...good, format: FORMAT + 1, number: 1, writer: { id: "x", host: "de?k" } }), "latin1");
futureBody[futureBody.indexOf("?")] = 0xff;
await ahead.write(`lists/1-${sha(futureBody.toString("utf8")).slice(0, 8)}.json`, Buffer.concat([text(`${sha(futureBody.toString("utf8"))}\n`), futureBody]));
ok((await openStore(ahead).lists())[0].state === "broken", "a list of a newer format whose hash only fits its bytes read as text is a broken one");

const loud = memoryPlace();
let unheard = 0;
const hear = () => { unheard++; };
process.on("unhandledRejection", hear);
const runL = await openStore(watched(loud, (_, op) => op === "write").on).begin({ writer: me, highestId: 1 });
void runL.put(text("lost"));
await new Promise((r) => setTimeout(r, 30));
process.off("unhandledRejection", hear);
const told = await refused(() => runL.finish(null));
ok(unheard === 1 && told?.message.includes("has failed") === true && (told.cause as NodeJS.ErrnoException | undefined)?.code === "EIO", "a failed step that nobody waited for is reported as any failure is, and the run names it as the cause afterwards");
const gone2 = memoryPlace();
await backup(gone2, ["g"], 1, {}, { id: "w", host: "h".repeat(200) });
ok((await openStore(gone2).lists())[0].state === "reads" && (await openStore({ ...gone2, read: async (n) => (n.startsWith("lists/") ? null : gone2.read(n)) }).lists())[0].state === "broken", "a host of 200 characters reads, and a list that is gone when it is read is a broken one");

const orphan = memoryPlace();
await backup(orphan, ["one"], 1);
const unreadable = await raw(orphan, 2, "{");
await orphan.write(blobOf(sha("stray")), gzipSync(text("stray")));
const keptAll = await backup(watched(orphan, (_, op, name) => op === "remove" && name === unreadable).on, ["two"], 2, { replace: true });
ok(keptAll.refused.includes(unreadable) && (await orphan.read(blobOf(sha("stray")))) !== null && (await orphan.read(blobOf(sha("one")))) !== null, "when a list that cannot be read cannot be deleted either, no blob is dropped, as nobody knows which it needs");
const gone = await backup(watched(orphan, (_, op, name) => op === "remove" && name === blobOf(sha("stray"))).on, ["two"], 2, { replace: true });
ok(gone.refused.includes(blobOf(sha("stray"))) && gone.dropped.includes(unreadable), "a blob whose delete is refused is named too");

const crowd = memoryPlace();
for (let n = 1; n <= 150_000; n++) await crowd.write(`lists/${n}-00000000.json`, text(""));
const afterCrowd = await backup(crowd, ["alpha"], 1, { replace: true });
ok(afterCrowd.list.startsWith("lists/150001-") && (await names(crowd, "lists/")).length === 1, "150,000 lists that do not read are counted past and dropped in one run");


let total = 0, unsound = 0, unfinished = 0;
for (let kill = 0; ; kill++) {
  const p = memoryPlace();
  await backup(p, ["a", "b"], 1);
  await backup(p, ["b", "c"], 2);
  await backup(p, ["c", "d"], 3);
  const l1 = JSON.stringify({ format: FORMAT, number: 0, writer: me, highestId: 0, blobs: [], content: null });
  await p.write(`lists/0-${sha(l1).slice(0, 8)}.json`, text(`${sha(l1)}\n${l1}`));
  const dying = watched(p, (call) => call >= kill);
  await refused(() => backup(dying.on, ["d", "e", "f"], 4));
  if (!(await sound(p))) unsound++;
  await backup(p, ["d", "e", "f"], 4);
  const left = (await openStore(p).lists()).map((l) => l.number), needed = new Set((await openStore(p).lists()).flatMap((l) => (l.state === "reads" ? l.list.blobs.map((b) => blobOf(b.hash)) : [])));
  if (left.length !== 2 || !(await sound(p)) || (await names(p, "blobs/")).some((n) => !needed.has(n))) unfinished++;
  total = kill;
  if (kill >= dying.calls()) break;
}
ok(total >= 11 && unsound === 0, `a run killed at each of its ${total} calls leaves every list in the folder with all its blobs, and every blob whole (${unsound} not)`);
ok(unfinished === 0, `after each, one more run leaves the two newest lists and no blob that neither names (${unfinished} not)`);

{
  const place = memoryPlace(), store = openStore(place), day = (c: unknown) => (c as { day?: string } | null)?.day ?? null;
  const one = async (d: string | null, value: string, id: number, days = true) => { const run = await store.begin({ writer: me, highestId: id }); await run.put(text(value)); await run.finish(d === null ? null : { day: d }, days ? { day, from: "d2", to: "d5" } : undefined); };
  const numbers = async () => (await store.lists()).map((l) => l.number).join();
  const has = async (value: string) => (await names(place, "blobs/")).includes(blobOf(sha(value)));
  await one(null, "h0", 1); await one("d1", "h1", 2); await one("d2", "h2a", 3); await one("d2", "h2b", 4); await one("d3", "h3", 5); await one("d9", "h9", 6); await one("d5", "h5", 7);
  ok((await numbers()) === "4,5,6,7" && (await has("h2b")) && (await has("h3")) && !(await has("h2a")) && !(await has("h1")) && !(await has("h0")),
    `of seven backups the newest of each day in the span stays with its blobs, beside the two newest: one with no day, one of a day before the span and the earlier one of a day go (${await numbers()})`);
  await one("d5", "h5b", 8);
  ok((await numbers()) === "4,5,7,8" && !(await has("h9")), `a backup of a day after the run's own (a clock that was set back) is no history and goes once it is not the one before (${await numbers()})`);
  await place.remove(blobOf(sha("h3")));
  await one("d5", "h5c", 9);
  ok((await numbers()) === "4,8,9", `a day's backup that lost a blob is no history (${await numbers()})`);
  await one("d5", "h5d", 10, false);
  ok((await numbers()) === "9,10" && !(await has("h2b")), `a run that names no days keeps the two newest and nothing else (${await numbers()})`);
}

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
