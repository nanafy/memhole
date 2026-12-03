import { existsSync } from "node:fs";
import { join } from "node:path";
import type { SyncCli } from "../core/cli.ts";
import { configHome } from "../core/user-config.mjs";
import { addUser, backup, resetUser, serve } from "./main.ts";

const PORT = 8787;

type Out = (line: string) => void;
const stdout: Out = (line) => process.stdout.write(line + "\n");

export async function runServerCommand(cli: SyncCli, out: Out = stdout): Promise<number> {
  const data = typeof cli.flags.data === "string" ? cli.flags.data : join(configHome(), "sync-server");
  if (cli.verb === "add-user") return addPerson(cli, data, out);
  if (cli.verb !== "serve") throw new Error(`sync ${cli.verb} runs on a machine that syncs, not on the server`);
  if (typeof cli.flags.backup === "string") {
    const files = await backup(data, cli.flags.backup);
    out(cli.json ? JSON.stringify({ data, backup: cli.flags.backup, files }) : `copied ${files.join(", ")} from ${data} to ${cli.flags.backup}`);
    return 0;
  }
  const port = typeof cli.flags.port === "string" ? Number(cli.flags.port) : PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port must be a whole number from 0 to 65535, not ${cli.flags.port}`);
  const host = typeof cli.flags.host === "string" ? cli.flags.host : "127.0.0.1";
  const srv = await serve({ data, port, host, log: out });
  out(`sync server for ${data} listening on ${srv.url}`);
  out("put a TLS proxy in front of it before other machines reach it; Ctrl+C stops it");
  await new Promise<void>((done) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { srv.close(); done(); });
  });
  return 0;
}

function addPerson(cli: SyncCli, data: string, out: Out): number {
  if (cli.flags.reset === true) {
    const token = existsSync(join(data, "accounts.db")) ? resetUser(data, cli.arg) : null;
    if (!token) throw new Error(`no person named ${cli.arg} on the server in ${data}; add one with memhole sync add-user ${cli.arg}`);
    out(cli.json ? JSON.stringify({ person: cli.arg, accountToken: token }) : `${cli.arg}'s old account token stopped working. The new one, shown once:\n${token}`);
    return 0;
  }
  let made: { accountToken: string; vault: string };
  try {
    made = addUser(data, cli.arg);
  } catch (e) {
    if (/UNIQUE/.test((e as Error).message)) throw new Error(`${cli.arg} has an account already; --reset gives them a new account token`);
    throw e;
  }
  out(cli.json
    ? JSON.stringify({ person: cli.arg, vault: made.vault, accountToken: made.accountToken })
    : `added ${cli.arg}. Their account token, shown once:\n${made.accountToken}\nOn each of their machines: memhole sync login <this server's address> --token <the token>`);
  return 0;
}
