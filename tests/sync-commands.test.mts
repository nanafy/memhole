import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = mkdtempSync(join(tmpdir(), "ms-cmds-"));
const home = join(root, "home");
process.env.MEMHOLE_HOME = home;
delete process.env.MEMHOLE_CONFIG; delete process.env.MEMORY_SEARCH_CONFIG;
delete process.env.MEMHOLE_DB; delete process.env.MEMORY_DB;
const { parseArgs } = await import("../core/cli.ts");
const { runServerCommand } = await import("../server/cli.ts");
const { SyncClient } = await import("../integrations/sync/client.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const threw = (f: () => unknown) => { try { f(); return ""; } catch (e) { return (e as Error).message; } };
const run = async (...argv: string[]) => {
  const said: string[] = [];
  const cli = parseArgs(argv);
  if (cli.cmd !== "sync") throw new Error(`${argv.join(" ")} parsed as ${cli.cmd}`);
  await runServerCommand(cli, (s) => said.push(s));
  return said;
};

const serveCli = parseArgs(["sync", "serve", "--port", "0"]);
ok(serveCli.cmd === "sync" && serveCli.verb === "serve" && serveCli.flags.port === "0" && parseArgs(["sync", "add-user", "ann"]).cmd === "sync",
  "sync serve and sync add-user parse as commands");
ok(parseArgs(["sync", "is", "slow"]).cmd === "search" && parseArgs(["sync", "serve", "now"]).cmd === "search", "other words after sync are a search");
ok(threw(() => parseArgs(["sync", "add-user"])).includes("needs one name"), "sync add-user with no name says what it needs");

const data = join(root, "srv");
const made = JSON.parse((await run("sync", "add-user", "bob", "--data", data, "--json"))[0]);
ok((await run("sync", "add-user", "bob", "--data", data).catch((e: Error) => [e.message]))[0].includes("has an account already"),
  "adding a person twice says to use --reset");

const child = spawn(process.execPath, [join(import.meta.dirname, "..", "dist", "memhole.mjs"), "sync", "serve", "--port", "0", "--data", data],
  { env: { ...process.env, MEMHOLE_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
let printed = "";
const url = await new Promise<string>((done, fail) => {
  child.stdout.on("data", (d) => { printed += d; const m = printed.match(/listening on (http:\/\/\S+)/); if (m) done(m[1]); });
  child.stderr.on("data", (d) => (printed += d));
  child.on("exit", (code) => fail(new Error(`sync serve exited ${code}: ${printed}`)));
  setTimeout(() => fail(new Error(`sync serve printed no address: ${printed}`)), 30_000);
});
const login = await SyncClient.login(url, made.accountToken, "laptop");
ok(!!login.token && login.vault === made.vault, "a token from sync add-user logs a machine in to a server started with sync serve");

const fresh = JSON.parse((await run("sync", "add-user", "bob", "--reset", "--data", data, "--json"))[0]).accountToken;
const oldRefused = await SyncClient.login(url, made.accountToken, "desktop").then(() => false, () => true);
ok(oldRefused && !!(await SyncClient.login(url, fresh, "desktop")).token, "--reset gives a new account token and stops the old one at once");
ok((await run("sync", "add-user", "nobody", "--reset", "--data", data).catch((e: Error) => [e.message]))[0].includes("no person named nobody"),
  "--reset for an unknown name says so");

const copy = JSON.parse((await run("sync", "serve", "--backup", join(root, "bak"), "--data", data, "--json"))[0]);
ok(copy.files.includes("accounts.db") && existsSync(join(root, "bak", "accounts.db")), "sync serve --backup copies the server's files while it runs");

child.kill();
await new Promise((done) => child.once("exit", done));
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
