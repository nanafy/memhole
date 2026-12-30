export const SWITCHES = ["json", "all", "deep", "whole", "no-rerank", "help", "version", "yes", "private", "public", "session", "reset", "replace", "repull", "account-token", "codex-index-only", "now", "unsure", "new-only", "selection", "verify", "take-over", "previous", "without-files", "encrypt"];
export const VALUED = ["k", "project", "agent", "source", "since", "until", "sort", "before", "after", "agents", "tools", "redact-secrets", "keep-tool-days", "gpu", "gpu-above", "workspace", "data", "port", "host", "backup", "token", "name", "at"];

declare const __MEMSEARCH_VERSION__: string;
export const VERSION: string =
  typeof __MEMSEARCH_VERSION__ === "string" ? __MEMSEARCH_VERSION__ : "dev";

export const USAGE = `usage:
  memhole <query> [--k N] [--project P] [--agent claude|codex|pi|opencode|antigravity|hermes|notes]
                  [--source memory|transcript|history|tool|document] [--since DATE] [--until DATE]
                  [--sort relevance|recent|oldest] [--no-rerank] [--deep|--whole] [--private] [--json]
  memhole zoom <id> [--before N] [--after N] [--private | --public] [--json]
  memhole repeats [<id>...] [--after PAGE] [--all] [--private] [--json]
  memhole repeats mark <id> saved <file> | <id> dismissed|seen|clear | seen
  memhole repeats offer <id> workflow|rule|note <name> < draft.md
  memhole repeats save|open <id>
  memhole repeats answer <key> save|no|open
  memhole repeats due [--now] [--project FOLDER] [--json]
  memhole repeats draft <key> workflow|rule|note <name> [--unsure] [--new-only] < draft.md
  memhole repeats beam
  memhole repeats start
  memhole saved [--project FOLDER] [--json]
  memhole saved open|disable|enable|remove <file> [--yes]
  memhole setup [--agents claude,codex] [--tools none|apps|all] [--redact-secrets yes|no]
                [--keep-tool-days N|forever] [--gpu auto|on|off] [--gpu-above N] [--workspace yes|no]
                [--json]
  memhole folders [add|remove "<folder>"] [--json]
  memhole config [<setting> [<value>|default]] [--json]
  memhole rm <id>... [--codex-index-only] [--yes] [--json]
  memhole forget pi|opencode <chat id> [--selection] [--yes] [--json]
  memhole hide|unhide <id>...
  memhole private|unprivate <id>... [--session] | <folder>
  memhole sync login <server> [--name N] [--replace] [--json]
  memhole sync [--repull] [--account-token] [--json]
  memhole sync status|logout [--json]
  memhole sync retire <machine>
  memhole sync serve [--data DIR] [--port N] [--host H] | --backup DIR [--data DIR]
  memhole sync add-user <name> [--reset] [--data DIR] [--json]
  memhole backup [to <folder>] [--encrypt] [--verify] [--replace] [--take-over]
  memhole backup off
  memhole restore from <folder> [--previous] [--at <day>|list]
  memhole restore finish --without-files
  memhole mcp
  memhole index
  memhole recap < hook.json
  memhole handles < hook.json
  memhole compacted < hook.json
  memhole pane [--port N] [--project FOLDER] [--agent claude|antigravity]
  memhole hooks [add|remove pi|opencode|antigravity | sync] [--json]
  memhole --version

Searches your Claude Code, Codex, pi, opencode, Antigravity and Hermes history by meaning and keyword. A hit shows
a snippet; "memhole zoom <id>" prints the full turn with the turns around it. "memhole repeats"
lists what you keep asking: the messages you typed, grouped by meaning, each group asked in
three or more chats. With ids it prints those groups in full, and --after takes the value a
page ends with and prints the next one. "memhole repeats mark" records your verdict on a
group, in repeats.json in the data folder: "saved" with the skill, rule or note it became,
"dismissed", or "seen"; "seen" alone marks every group with no mark, and "clear" removes
one. A group with a verdict leaves the list, a saved one until it is asked again, and --all
lists them too. "memhole repeats offer" keeps a draft of what a group could be saved as, read
from standard input, and lists the group as offered; "repeats save" is your yes to it: the
draft becomes a skill (workflow), a rule, or a note in ~/mem, never over a file that exists,
and the group is marked saved. "repeats open" shows the draft, or the saved file, in your
editor. "repeats answer" gives the same answers by the key a list row carries, and "no"
dismisses the draft; it reads no message, so it returns at once. "repeats beam" then
rewrites the rules file that lists the saved repeats. "repeats due" says when the next offer
may come: a week after your last answer to one, two weeks after two No's in a row, four after
three. When a check is owed, once a week at most on this machine, it lists the repeats that
span ten chats, asked in the last thirty days, and the skills and rules the agent has, to pick one from; --now
checks at once. "repeats draft" keeps a draft for the group with that key, from standard
input, and lists it as offered; --unsure marks a draft the judge was not sure was worth saving. "memhole saved" lists every skill,
rule and note the agent reads: Claude Code's own
folders, ~/mem, and the skills and rules of the project it runs in, or of the one --project
names. A file saved from a repeats group shows the day, the group and the asks since, and the
drafts that wait are listed under them. "saved open" shows a listed file in your editor,
"saved disable" moves one to a folder beside its own that the agent does not read and
"saved enable" moves it back, and "saved remove" deletes one for good after asking; --yes
skips the question. "memhole setup"
chooses what is indexed, asking in a terminal when no flag is given; --workspace yes makes the
drop-in folder ~/mem, and every note put in it is searched. "memhole folders add"
indexes one more folder of your own Markdown notes, such as an Obsidian vault, beside the
chats, and "memhole folders remove" takes one off; alone, it lists them. "memhole config"
shows every setting, where its value came from and how to change it. "memhole rm" deletes
turns for good: their text leaves Claude Code's session files and their rows leave the index.
A chat that still runs keeps the text in its file until it closes. Output a chat captures shows ids without the text.
It shows what it will remove and asks first; --yes skips the question. For Codex,
--codex-index-only deletes and tombstones indexed turns without changing rollout files,
even without sync; it refuses non-Codex ids. "memhole forget" is what the forget tool of memhole's pi and
opencode add-ons runs, with the id of the chat it runs in: alone it says what would go, and --yes takes the
whole chat out of the index for good and keeps memhole from storing more of it. With --selection, pass JSON on
stdin: about or minutes lists matching parts, and parts selects only those ids. pi and opencode keep their own copy. "memhole hide" keeps
a turn but never shows it. "memhole private" shows a turn, its session (--session) or a
folder only in private mode: a session in a private folder, or --private on a search or zoom.
Alone, hide and private list what is marked. "memhole sync login" joins this machine to a
sync server; it asks for the account token the server's owner printed, unseen, or reads it
from a pipe (--token T works too, but stays in your shell history). Every sweep then sends
this index and pulls the other machines'. A name another machine holds is refused unless
--replace says that machine is this one. "memhole sync" does it now; --repull reads the
whole log again for the other machines' notes, after an older memhole deleted them here, and
--account-token sends deletes past the server's daily limit for one machine, with the
account token read as login reads it. "sync status" shows where it stands, "sync logout"
stops it, and "sync retire" removes a lost
machine's notes everywhere with the account token. "memhole sync serve" runs a sync server that
keeps one index for all of a person's machines, on 127.0.0.1:8787 with its files in
<home>/sync-server; put a TLS proxy in front of it before other machines reach it, and stop
it with Ctrl+C. --backup copies its files while it runs. "memhole sync add-user" adds a
person to it and prints their account token once; --reset gives them a new one and stops
the old one. "memhole backup to" writes a backup of the index and the config file into
<folder>/memhole-backup, which a cloud drive's program can sync; only what changed since the last one is
written. --verify also reads every file it would keep, --replace lets an index that reaches less far
overwrite the backup, and --take-over lets another copy of memhole write into a folder. --encrypt makes a
key file and encrypts every file but a short readme with it; each later backup of this machine is encrypted too. A copy of
that file opens the backup on another machine, and without one nobody can, so keep a copy elsewhere. The folder is remembered: after that memhole backs up
there by itself, after indexing and at most once an hour, "memhole backup" alone does it now, and "memhole backup off" stops it. "memhole restore
from" puts the index of the newest backup in <folder> back, with the hide and private rules of its config
file; a folder name with a space is quoted. It needs the index's place to be free or to hold an index with no messages, and it never
replaces one that has any. --previous takes the backup before the newest, when the newest has not fully
arrived. The newest backup of each of the last 7 days stays in the folder: --at 2026-12-29 restores that
day's, and --at list names the days. So text that memhole rm or a forget removed can stay in the backups
for 7 days, and longer while no newer backups take their place. It restores no chat file, so nothing is indexed into the restored index until the files are back.
"memhole restore finish --without-files" ends that hold for good with no chat file restored: it joins the
backup's forget rules and says what the next indexing then removes. "memhole mcp" gives the same search tools to any agent that can add an MCP
server, over standard input and output: add it as the command, with no arguments. As it starts,
it indexes in the background and downloads the models if they are missing. "memhole index"
indexes new chats in the background, syncs when this machine is logged in, and returns at
once; a request made while indexing runs is kept and runs next. "memhole hooks add pi" puts a
small add-on in pi's extensions folder that runs memhole index after every reply, as the
plugin does for Claude Code and Codex; "hooks add opencode" does the same for opencode,
"hooks add antigravity" writes an agy plugin that also gives agy the tools and, as each
chat starts, "memhole recap": the last chat in that folder, read from the hook JSON on
standard input, "memhole handles": what each @mem handle in a prompt points at, and "memhole compacted": the
memory searches the last agy compaction of the chat dropped. "memhole pane" serves the repeats inbox (Drafts,
In use and Stash) as a web page on 127.0.0.1, which the agy plugin shows beside the chat; run by hand, it opens in the browser and saves for Claude Code unless --agent names antigravity. "hooks sync" updates every installed add-on in place from the current package without touching custom files. "hooks remove" takes one away, and alone it shows which are on. A query that starts with
"zoom", "repeats", "saved", "setup", "folders", "config", "rm", "forget", "hide", "private", "sync", "backup", "restore", "mcp", "index", "recap",
"handles", "compacted", "pane" or "hooks" is a search unless it is one of the forms above; "--" also ends flag parsing.`;

export function earlyCommand(argv: string[]): "help" | "version" | null {
  let help = false;
  let version = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") break;
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    const name = eq === -1 ? a.slice(2) : a.slice(2, eq);
    if (SWITCHES.includes(name)) {
      if (name === "help") help = true;
      if (name === "version") version = true;
      continue;
    }
    if (!VALUED.includes(name)) return null;
    if (eq === -1 && argv[++i] === undefined) return null;
  }
  return help ? "help" : version ? "version" : null;
}
