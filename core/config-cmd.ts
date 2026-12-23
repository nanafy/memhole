import { SETTINGS, parseSetting, settingFlag, settingOf, settingSource } from "./settings.ts";
import { configPath, envSetName, readUserConfig, writeUserConfig } from "./user-config.mjs";

const setEnvName = (key: string): string => { const env = settingOf(key).env; return envSetName(env) ?? env; };

export type SettingRow = {
  key: string;
  env: string;
  value: string;
  from: "env" | "file" | "default";
  doc: string;
  choices?: readonly string[];
  settable: boolean;
  via?: string;
};
export type FileData = { key: string; entries: number; doc: string };
export type ConfigStatus = { file: string; settings: SettingRow[]; data: FileData[] };

const INDEX_ROWS: { key: string; via: string; fallback: string; doc: string; show: (v: unknown) => string }[] = [
  { key: "index.agents", via: "memhole setup --agents claude,codex", fallback: "all", doc: "which coding agents' history is indexed", show: (v) => (Array.isArray(v) ? v.join(",") : String(v)) },
  { key: "index.tools", via: "memhole setup --tools none|apps|all", fallback: "none", doc: "which tool output becomes searchable", show: (v) => (Array.isArray(v) ? (v.length ? v.join(",") : "none") : String(v)) },
  { key: "index.redactSecrets", via: "memhole setup --redact-secrets yes|no", fallback: "off", doc: "whether known secrets are blanked in stored tool output", show: (v) => (v === true ? "on" : "off") },
  { key: "index.keepToolDays", via: "memhole setup --keep-tool-days N|forever", fallback: "forever", doc: "how many days tool output is kept", show: String },
  { key: "index.gpu", via: "memhole setup --gpu auto|on|off", fallback: "auto", doc: "when indexing uses the GPU", show: String },
  { key: "index.gpuAbove", via: "memhole setup --gpu-above N", fallback: "3000", doc: "index.gpu auto puts a job of more than this many passages on the GPU", show: String },
  { key: "index.folders", via: 'memhole folders add|remove "<folder>"', fallback: "none", doc: "folders of your own Markdown notes indexed beside the chats, such as an Obsidian vault", show: (v) => (Array.isArray(v) ? (v.length ? v.join("; ") : "none") : String(v)) },
];
const DATA_ROWS: { key: string; doc: string }[] = [
  { key: "repoRoots", doc: "project folders mem maps to repositories; edit the file" },
  { key: "aliasPairs", doc: "project names that are the same place; edit the file" },
  { key: "ticketPrefixes", doc: "ticket prefixes memory_about recognises; edit the file" },
  { key: "private", doc: "private folders, sessions and turns; use `memhole private`" },
  { key: "hidden", doc: "hidden turns; use `memhole hide`" },
];
const countOf = (v: unknown): number =>
  Array.isArray(v) ? v.length : v && typeof v === "object" ? Object.values(v).reduce<number>((n, x) => n + (Array.isArray(x) ? x.length : 1), 0) : 0;
export const isIndexKey = (key: string) => INDEX_ROWS.some((r) => r.key === key);
const indexRefusal = (key: string) => `${key} is a setup answer; set it with \`${INDEX_ROWS.find((r) => r.key === key)!.via}\``;

export function configStatus(): ConfigStatus {
  const file = readUserConfig() as Record<string, unknown>;
  const index = (file.index && typeof file.index === "object" ? file.index : {}) as Record<string, unknown>;
  const profileOnly = settingFlag("hermesProfileOnly");
  const indexRows: SettingRow[] = INDEX_ROWS.map((r) => {
    const v = index[r.key.slice("index.".length)];
    const fallback = r.key === "index.agents" && profileOnly ? "hermes" : r.fallback;
    const present = r.key === "index.agents" ? (v === "all" || Array.isArray(v)) : v !== undefined;
    const shown = r.key === "index.agents" && Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").join(",") : r.show(v);
    return { key: r.key, env: "", value: present ? shown : fallback, from: present ? "file" : "default", doc: r.doc, settable: false, via: r.via };
  });
  return {
    file: configPath(),
    data: DATA_ROWS.map((d) => ({ key: d.key, entries: countOf(file[d.key]), doc: d.doc })),
    settings: [...SETTINGS.map((s): SettingRow => {
      const r = settingSource(s.key);
      return {
        key: s.key,
        env: s.env,
        value: r.value ?? s.fallback,
        from: r.value === null ? "default" : r.from,
        doc: s.doc,
        ...(s.choices ? { choices: s.choices } : {}),
        settable: s.fileSettable,
      };
    }), ...indexRows],
  };
}

export function setSetting(key: string, raw: string): void {
  const s = settingOf(key);
  writeUserConfig({ [s.key]: raw.trim() === "default" ? undefined : parseSetting(key, raw) });
}

const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - s.length));

export function renderConfig(st: ConfigStatus, only?: string): string {
  const rows = only ? st.settings.filter((r) => r.key === only) : st.settings;
  const keyW = Math.max(...rows.map((r) => r.key.length));
  const valW = Math.min(46, Math.max(...rows.map((r) => r.value.length)));
  const out = ["# memhole config", "", `file: ${st.file}`, ""];
  for (const r of rows) {
    out.push(`  ${pad(r.key, keyW)}  ${pad(r.value, valW)}  ${r.from}`);
    if (only) out.push(`  ${pad("", keyW)}  ${r.doc}`, `  ${pad("", keyW)}  ${r.via ? `set with: ${r.via}` : `environment variable: ${r.env}`}`);
  }
  if (!only) {
    const dataW = Math.max(...st.data.map((d) => d.key.length));
    out.push("", "also in the file:", ...st.data.map((d) => `  ${pad(d.key, dataW)}  ${pad(String(d.entries), 4)}  ${d.doc}`));
  }
  out.push(
    "",
    "Set one with `memhole config <setting> <value>`, or `memhole config <setting> default`",
    "to drop it back to the built-in default. A setting saved in the file has no effect while its",
    "environment variable is set in the shell: the environment wins.",
  );
  return out.join("\n");
}

export function runConfig(words: string[], json = false): string {
  const [key, ...rest] = words;
  if (key !== undefined && isIndexKey(key) && rest.length) throw new Error(indexRefusal(key));
  if (key !== undefined && !isIndexKey(key)) settingOf(key);
  if (rest.length > 1) throw new Error(`a setting takes one value; got ${rest.length}. Quote a value that has spaces in it`);
  if (rest.length === 1) setSetting(key!, rest[0]);
  const st = configStatus();
  if (json) return JSON.stringify(key === undefined ? st : st.settings.find((r) => r.key === key), null, 2);
  const body = renderConfig(st, key);
  if (rest.length === 1 && st.settings.find((r) => r.key === key)!.from === "env") {
    return `${body}\n\nSaved, but ${setEnvName(key!)} is set in this shell and still wins. Unset it to see the saved value.`;
  }
  return rest.length === 1 ? `Saved to ${st.file}.\n\n${body}` : body;
}

export function configTool(args: { setting?: string; value?: string }): object {
  try {
    const { setting, value } = args;
    if (value !== undefined && setting === undefined) throw new Error("a value needs a setting to go with it; call with no arguments to see every setting");
    if (setting !== undefined && isIndexKey(setting) && value !== undefined) throw new Error(indexRefusal(setting));
    if (setting !== undefined && !isIndexKey(setting)) settingOf(setting);
    if (value !== undefined) setSetting(setting!, value);
    const st = configStatus();
    const settings = setting === undefined ? st.settings : st.settings.filter((r) => r.key === setting);
    const notes = ["environment variable beats config file beats built-in default; `from` says which answered"];
    if (value !== undefined) {
      notes.unshift(`saved to ${st.file}`);
      notes.push("this server read its settings when it started, so the new value reaches the next sweep and the next session, not this one");
      if (settings[0]!.from === "env") notes.push(`${setEnvName(setting!)} is set in this environment and still wins; the saved value only applies once it is unset`);
    }
    return { file: st.file, settings, ...(setting === undefined ? { data: st.data } : {}), notes };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
