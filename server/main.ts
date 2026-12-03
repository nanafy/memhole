import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { AddressInfo } from "node:net";
import Database from "better-sqlite3";
import { renameRetrying } from "../core/rename.mjs";
import { Accounts } from "./accounts.ts";
import { Vault } from "./vault.ts";
import { syncServer, type ServerOptions } from "./http.ts";

export async function serve(o: ServerOptions & { port: number; host?: string }): Promise<{ url: string; close: () => void }> {
  const host = o.host ?? "127.0.0.1";
  const { server, close } = syncServer(o);
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(o.port, host, resolve); });
  return { url: `http://${host}:${(server.address() as AddressInfo).port}`, close };
}

export function addUser(data: string, name: string): { accountToken: string; vault: string } {
  mkdirSync(data, { recursive: true });
  const accounts = new Accounts(join(data, "accounts.db"));
  try {
    const { accountToken, vault } = accounts.addPerson(name);
    return { accountToken, vault };
  } finally {
    accounts.close();
  }
}

export function resetUser(data: string, name: string): string | null {
  const accounts = new Accounts(join(data, "accounts.db"));
  try { return accounts.resetAccountToken(name); } finally { accounts.close(); }
}

export async function backup(data: string, to: string): Promise<string[]> {
  const from = resolve(data), into = resolve(to);
  if (into === from || into.startsWith(from + sep)) throw new Error(`back up to a folder outside ${data}, or the copies would replace the live files`);
  mkdirSync(join(to, "vaults"), { recursive: true });
  const done: string[] = [];
  const accounts = new Database(join(data, "accounts.db"), { readonly: true });
  const tmp = join(to, "accounts.db.tmp");
  try { await accounts.backup(tmp, { progress: () => 0x7fffffff }); } finally { accounts.close(); }
  const copy = new Database(tmp);
  try { copy.prepare("UPDATE machines SET token_hash = NULL, prev_hash = NULL").run(); } finally { copy.close(); }
  renameRetrying(tmp, join(to, "accounts.db"));
  done.push("accounts.db");
  for (const f of readdirSync(join(data, "vaults")).filter((f) => f.endsWith(".db"))) {
    const v = new Vault(join(data, "vaults", f));
    try { await v.backupTo(join(to, "vaults", f)); } finally { v.close(); }
    done.push(`vaults/${f}`);
  }
  return done;
}
