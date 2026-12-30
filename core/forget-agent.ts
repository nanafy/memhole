import { withKept } from "./backup-days.ts";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { getConfig, readIndexSettings } from "./config.ts";
import { codexContextFiles } from "./codex-context.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";
import { isChatId, isSessionId, sealedSessions } from "./forget-list.mjs";
import { markForgotten } from "./forget.ts";
import { HELD_DELETE, onHold } from "./restore-hold.ts";
import { cascadeSummary } from "./cascade.ts";

export type Caller = { agent: "codex" | "agy" | "hermes" | "pi" | "opencode"; chat: string; root: string };

const NAME = { codex: "Codex", agy: "Antigravity", hermes: "Hermes", pi: "pi", opencode: "opencode" } as const;
const KEPT = {
  codex: "Codex keeps its own copy of the chat in its sessions folder until it is deleted there.",
  hermes: "Hermes keeps its own copy of the chat in its state.db until it is deleted there.",
  pi: "pi keeps its own copy of the chat in its sessions folder until it is deleted there.",
  opencode: "opencode keeps its own copy of the chat in its database until it is deleted there.",
  agy: "Once agy has left the chat quiet for five minutes, memhole also deletes agy's own copy: its folder under brain/, its database under conversations/ and its entries in agy's shared files. A subagent conversation this chat started stays, since agy records no link from it to this chat.",
} as const;
const SCOPE = { codex: "index", hermes: "index", pi: "index", opencode: "index", agy: "agent" } as const;
const SEAL = {
  codex: "memhole's Codex hook refuses every later prompt in this chat, once memhole's hooks are trusted in /hooks: start a new chat to keep working.",
  hermes: "memhole's Hermes plugin refuses every later prompt in this chat: start a new chat (/new) to keep working.",
  pi: "memhole's pi add-on refuses every later prompt in this chat: start a new chat (/new) to keep working.",
  opencode: "memhole's opencode add-on refuses every later prompt in this chat: start a new session to keep working.",
  agy: "",
} as const;

export async function chatOf(caller: Caller): Promise<{ sessions: string[]; native?: string } | { error: string }> {
  if (caller.agent === "codex" && isChatId(caller.root)) {
    const { codexChat } = await import("./codex-chat.ts");
    let chat;
    try { chat = await codexChat(getConfig().codexHome, caller.chat, caller.root); } catch (e) { return { error: (e as Error).message }; }
    if (chat.native) {
      const config = readUserConfigOrNull();
      if (!config || sealedSessions(config).includes(caller.chat) || !existsSync(codexContextFiles(caller.chat)[1])) chat.native = undefined;
    }
    return chat.sessions.every(isChatId) ? chat : { error: "a thread in this Codex chat has an id memhole cannot use" };
  }
  if (caller.agent === "opencode") {
    const { opencodeChat } = await import("./readers/opencode.ts");
    const sessions = opencodeChat(getConfig().opencodeDb, caller.chat);
    if (!sessions) return { error: "opencode's database does not hold this session; if opencode keeps it elsewhere, set opencodeDb" };
    return sessions.every(isChatId) ? { sessions } : { error: "an opencode session in this chat has an id memhole cannot use" };
  }
  if (caller.agent !== "hermes") {
    const sessions = [...new Set([caller.root, caller.chat])];
    const valid = caller.agent === "agy" || caller.agent === "pi" ? isSessionId : isChatId;
    return sessions.every(valid) ? { sessions } : { error: `the ${NAME[caller.agent]} call named no chat id memhole can use` };
  }
  const { hermesChat } = await import("./readers/hermes.ts");
  const cfg = getConfig();
  let chat;
  try { chat = hermesChat(cfg.hermesHome, caller.chat, cfg.hermesProfileOnly); } catch (e) { return { error: `Hermes's state.db could not be read: ${(e as Error).message}` }; }
  if (!chat) return { error: "Hermes's state.db does not hold this session yet; ask again after this turn" };
  if (!chat.open) return { error: "this Hermes chat has ended, or Hermes is still switching to a new one; ask again in a moment" };
  return chat.sessions.every(isChatId) ? { sessions: chat.sessions } : { error: "a Hermes session in this chat has an id memhole cannot use" };
}

export async function forgetForCaller(...asked: Parameters<typeof forgetAsked>): Promise<string> {
  return withKept(await forgetAsked(...asked), getConfig().dbPath);
}

async function forgetAsked(caller: Caller, args: { deleteAfterClose?: string; preview?: boolean; about?: string[]; parts?: string[]; minutes?: number },
  { tool = "memory_forget", sweep = async () => { (await import("./sweep-queue.mjs")).requestSweep(); } }: { tool?: string; sweep?: () => unknown } = {}): Promise<string> {
  const chat = await chatOf(caller);
  if ("error" in chat) return `Nothing was forgotten: ${chat.error}.`;
  const native = args.deleteAfterClose;
  if (native !== undefined && (!native || native !== chat.native || args.preview || args.about || args.minutes || args.parts)) {
    return "Nothing was forgotten: the delete choice does not match this whole Codex chat. Preview again.";
  }
  if (args.about !== undefined || args.parts !== undefined || args.minutes !== undefined) {
    const { indexedParts } = await import("./forget-index-parts.ts");
    return indexedParts(caller.agent === "agy" ? "antigravity" : caller.agent, chat.sessions, args, tool);
  }
  const { openBackend } = await import("./tool-run.ts");
  const held = onHold(getConfig().dbPath);
  const kept = held && caller.agent === "agy" ? "agy's own copy of the chat stays for as long." : KEPT[caller.agent];
  if (args.preview) {
    const { projectsDir, dbPath } = getConfig();
    const { planIndexed } = await import("./forget-index.ts");
    const plan = await planIndexed(openBackend(), projectsDir, dirname(dbPath), chat.sessions, caller.agent, { holders: false });
    const choice = chat.native ? ` Alternatively, only if the user explicitly wants Codex's own copy deleted too, pass deleteAfterClose: ${chat.native} on confirmation. After the trusted SessionEnd hook runs, memhole asks Codex to delete this standalone thread. If the hook never runs or Codex refuses, its copy stays.` : "";
    return `Nothing was forgotten yet. Forgetting this whole chat ${held ? `hides its ${plan.purge.length} row(s) from search. ${HELD_DELETE} Then a sweep takes them` : `takes its ${plan.purge.length} row(s)`} out of memhole's index and also deletes every copy memhole can find: ${cascadeSummary(plan.found)}. ` +
      `A turn a fork made before then copied stays with the fork. ${kept}${choice} It cannot be undone. Tell the user this count and that it cannot be undone, and call ${tool} again without preview only after they say yes.`;
  }
  const rows = chat.sessions.reduce((n, s) => n + openBackend().sessionRows(s).length, 0);
  if (native) markForgotten({ session: caller.chat, agent: "codex", scope: "agent", native });
  else for (const session of chat.sessions) markForgotten({ session, agent: caller.agent, scope: SCOPE[caller.agent] });
  let sealed = false;
  const data = caller.agent === "agy" ? (await import("./agy-forget.ts")).agyData() : "";
  if (data) { (await import("./agy-forget.ts")).sealAgy(data, caller.root); sealed = true; }
  try {
    const { makeBackend } = await import("./backend.ts");
    const be = makeBackend();
    try { be.tombChats(chat.sessions.map((session) => ({ session, agent: caller.agent }))); } finally { be.close(); }
  } catch {  }
  await sweep();
  const later = held ? `Its ${rows} row(s) stay in the index, hidden from search. ${HELD_DELETE}` : `The sweep that starts now takes its ${rows} row(s) and every copy memhole finds out of the index.`;
  if (caller.agent === "agy") {
    return `This chat is forgotten. Search hides it at once, in every mode, and memhole stores nothing more from it. ${later} ${kept} agy's logs keep the chat's id. ` +
      (sealed ? "This chat is sealed: start a new agy chat to keep working." : "This chat is not sealed, since memhole runs here without its agy plugin: keep working if you like, but nothing more from it is remembered.");
  }
  return `This chat is forgotten. Search hides it at once, in every mode, and memhole stores nothing more from it. ${later} ` +
    `${native ? "After the SessionEnd hook runs, memhole asks Codex to delete its copy. If the hook never runs or Codex refuses, its copy stays." : kept} ${SEAL[caller.agent]} Do not repeat, sum up or mention what was forgotten.`;
}
