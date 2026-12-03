import { chmodSync, copyFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { ownedServerFile, recordOwnedServer, stopOwnedServer } from "../core/embed-stop.mjs";

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const dir = mkdtempSync(join(tmpdir(), "ms-embed-stop-"));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const other = join(dir, "other.db");
stopOwnedServer(other, "model.gguf");
ok(!existsSync(ownedServerFile(other)), "an index that started no server stops nothing");

const stand = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
const index = join(dir, "index.db");
recordOwnedServer(index, stand.pid);
ok(existsSync(ownedServerFile(index)), "the sweep's index records the server it started");
stopOwnedServer(index, "model.gguf");
await new Promise((r) => setTimeout(r, 300));
ok(alive(stand.pid), "a process that is not this index's llama-server is never stopped");
ok(!existsSync(ownedServerFile(index)), "the record goes once the sweep has stopped, or found gone, its server");
stand.kill();

writeFileSync(ownedServerFile(index), "not a pid");
stopOwnedServer(index, "model.gguf");
ok(!existsSync(ownedServerFile(index)), "an unreadable record is dropped");

const bin = join(dir, process.platform === "win32" ? "llama-server.exe" : "llama-server");
copyFileSync(process.execPath, bin);
chmodSync(bin, 0o755);
const serve = (model) => spawn(bin, ["-e", "setTimeout(() => {}, 30000)", model], { stdio: "ignore" });
const ours = serve("model.gguf"), theirs = serve("other.gguf");
await new Promise((r) => setTimeout(r, 500));
recordOwnedServer(index, ours.pid);
stopOwnedServer(index, "model.gguf");
await new Promise((r) => setTimeout(r, 1000));
ok(!alive(ours.pid), "the llama-server this index recorded is stopped");
recordOwnedServer(index, theirs.pid);
stopOwnedServer(index, "model.gguf");
await new Promise((r) => setTimeout(r, 500));
ok(alive(theirs.pid), "a llama-server serving another model is left up");
ours.kill();
theirs.kill();

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
