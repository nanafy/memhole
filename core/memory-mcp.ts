import { FastMCP, type FastMCPSession } from "fastmcp";
import { dirname } from "node:path";
import { z } from "zod";
import { ENTRY_ROOT } from "./entries.mjs";
import { installedVersionAt } from "./reader-fingerprint.mjs";
import { ANGLES_MAX, K_MAX, LINES_MAX, MAX_POOLED, ZOOM_MAX, READ_TOOLS, SOURCES } from "./names.mjs";
import { VERDICTS } from "./repeat-marks.ts";
import { OFFER_KINDS } from "./repeat-answer.ts";
import { MARKER_TOOL } from "./visibility.ts";
import { GPU_ABOVE, GPU_MODES, MAX_KEEP_DAYS, getConfig, readIndexSettings } from "./config.ts";
import { selection } from "./forget-selection.ts";
import { withKept } from "./backup-days.ts";
import { FORGET_TOOL, forgetThisChat, previewThisChat } from "./forget.ts";
import { callingChat } from "./trail.ts";
import { setupTool } from "./setup.ts";
import { configTool } from "./config-cmd.ts";
import { settingFlag } from "./settings.ts";
import { SharedUnavailable, callShared } from "./shared-client.ts";
import { workspaceFolder } from "./workspace.ts";
import { codexThreadId, readCodexContext, recordCodexPrivate } from "./codex-context.mjs";
import { callerOf, routeInput } from "./caller.mjs";
import { hasClaudePrivate, readClaudePrivate, writeClaudePrivate } from "./claude-mode.mjs";

const claudeSession = () => callingChat(process.env.MEMHOLE_CLAUDE_PID) ?? process.env.CLAUDE_CODE_SESSION_ID;
const HERMES_ID = /^[A-Za-z0-9._-]{1,128}$/;
function hermesCall(requestId?: string): { session: string | null } | null {
  if (typeof requestId !== "string" || !requestId.startsWith("mem-hermes:")) return null;
  const session = requestId.slice("mem-hermes:".length);
  return { session: HERMES_ID.test(session) ? session : null };
}
const hermesLooked = new Set<string>();
async function privateKey(requestId?: string): Promise<string | undefined> {
  const hermes = hermesCall(requestId);
  if (!hermes) return codexThreadId(requestId) ? undefined : claudeSession();
  if (!hermes.session) return undefined;
  const key = `hermes:${hermes.session}`;
  if (!hasClaudePrivate(key) && !hermesLooked.has(key)) {
    const { hermesStartState } = await import("./readers/hermes.ts");
    if (hasClaudePrivate(key) || hermesLooked.has(key)) return key;
    const cfg = getConfig();
    const start = hermesStartState(cfg.hermesHome, hermes.session, cfg.hermesProfileOnly);
    if (start !== undefined) hermesLooked.add(key);
    if (start) writeClaudePrivate(key, true);
  }
  return key;
}
type SessionMode = { private: boolean; workspacePath?: string };
const sessionModes = new Map<string, SessionMode>();
async function modeFor(requestId?: string): Promise<SessionMode> {
  const thread = codexThreadId(requestId);
  const session = await privateKey(requestId);
  const key = thread ? `codex:${thread}` : session ? `claude:${session}` : hermesCall(requestId) ? "hermes" : "default";
  let mode = sessionModes.get(key);
  if (!mode) { mode = {private:false}; sessionModes.set(key, mode); }
  if (session) mode.private = readClaudePrivate(session);
  return mode;
}
let clientSession: FastMCPSession | undefined;
let connected: (session: FastMCPSession) => void;
const clientConnected = new Promise<FastMCPSession>(resolve => { connected = resolve; });

const shared = settingFlag("sharedServer");
const cwdNotWorkspace = process.env.MEMHOLE_CWD_NOT_WORKSPACE === "1";
async function runIndexTool(tool: string, args: unknown, requestId?: string): Promise<string> {
  const session = clientSession ?? await Promise.race([
    clientConnected,
    new Promise<undefined>(resolve => { const timer = setTimeout(() => resolve(undefined), 5000); timer.unref(); }),
  ]);
  let roots = session?.roots ?? [];
  if (session?.clientCapabilities?.roots) {
    try { roots = (await session.server.listRoots({}, { timeout: 3000 })).roots; } catch {  }
  }
  const state = await modeFor(requestId);
  const thread = codexThreadId(requestId);
  const context = thread ? readCodexContext(thread) : null;
  if (thread && cwdNotWorkspace && !context && !state.workspacePath && !roots.length && !process.env.CLAUDE_PROJECT_DIR &&
      (READ_TOOLS as readonly string[]).includes(tool) && !state.private)
    return JSON.stringify({error:"Codex workspace context is unavailable. Call memory_setup with workspacePath set to this chat's absolute workspace before reading memory."});
  const mode = { private: context?.private ?? state.private, folder: context?.cwd ?? state.workspacePath ?? workspaceFolder(roots) };
  const chat = !thread && !hermesCall(requestId) && (READ_TOOLS as readonly string[]).includes(tool) ? callingChat(process.env.MEMHOLE_CLAUDE_PID) : undefined;
  if (shared) {
    try { return await callShared({ tool, args, ...mode, chat }); }
    catch (e) {
      if (!(e instanceof SharedUnavailable)) throw e;
      console.error(`[memhole] shared server unavailable (${e.message}); running ${tool} in this process`);
    }
  }
  return (await import("./tool-run.ts")).runTool(tool, args, mode, chat);
}

if (!shared) {
  try { (await import("./tool-run.ts")).openBackend(); }
  catch (e) {
    console.error((e as Error).stack ?? String(e));
    process.exit(1);
  }
}

const server = new FastMCP({ name: "memhole", version: installedVersionAt(ENTRY_ROOT) as `${number}.${number}.${number}` });
server.on("connect", ({ session }) => { clientSession = session; connected(session); });
server.on("disconnect", () => { clientSession = undefined; });

const READ_ONLY = { readOnlyHint: true } as const;

server.addTool({
  name: "memory_search",
  annotations: READ_ONLY,
  description:
    "Search by meaning and by word over Claude Code, Codex, pi, opencode, Antigravity and Hermes chats, hand-written notes/folders, and recovered history.jsonl prompts.\n" +
    "PICK THE RIGHT TOOL FIRST: use memory_timeline (3-" + ANGLES_MAX + " short queries, or numeric `chat`) for history, decisions, reversals, worries, or where work stands; use memory_about (`identifier` + `project`) for a file, `file.ts:123`, ticket, or PR; use memory_search here for one fact, exact wording, or broad candidate gathering. Texts are cut — pass `id` or `ids` (up to " + ZOOM_MAX + ") to memory_zoom to read key messages in full instead of guessing from a cut one.\n" +
    "ASK THE WHOLE QUESTION, as the person would say it, with I and my for what is theirs: 'which seal did we order for the harbour pump?', 'where did I leave my violin?'. A plain question found 47% of the right messages where the keywords agents wrote for it found 35%.\n" +
    "SEPARATE LANES (never mixed into normal search):\n" +
    "  source='tool' — verbatim file reads, command output and app results. Search chats first, read handles, then branch into source='tool' (enabled via config.json index.tools / memory_setup).\n" +
    "  source='document' — PDF text in notes folders (datasheets, papers, manuals). Also search here when a question names a part, paper or manual.\n" +
    "NOT HARNESS BOILERPLATE: harness-injected text (skill bodies, slash-command blocks, task notifications, command stdout) is excluded. Do NOT search memory to read what a skill says (open the skill file), and do NOT treat a product-doc snippet as user speech or conclude a tool/setting does not exist from silence.\n\n" +
    "RETURNS: one hit a chat, best first, with source (memory|transcript|history), agent (claude|codex|pi|opencode|antigravity|hermes|notes), project, `chat` (its number) or a note's `path`, and its `exchanges` in the order they were said. An exchange is what the person typed and all that followed until they typed again, and `place` is its rank among all of them. Its `turns` are [id, role, text]: what was asked, the messages nearest your question, each cut to its nearest parts, and how it ended (left out when you ask about the person). `match` names the nearest one when it is not the longest. One said on another day than `ts` ends with its own time. `identifiers` are names those texts do not show (pass to memory_about). Shared fields sit once in `same_for_every_hit` (each `path` follows its `folder`). Deep relevance searches also return `since_top` (later exchanges on the topic, newest first) — read all of it in date order to see what changed; newest is not automatically true. With sort='recent'|'oldest', and in the separate lanes, a hit is one message: id, role, ts, text. Codex workspace context comes from hooks/session metadata; if unavailable, bind with memory_setup workspacePath.\n\n" +
    "DRIVING THIS WELL — one question a search, set `project` when it belongs to one project, and do not stop after one search:\n" +
    "  (1) On-topic hits that don't answer mean the evidence uses different words. Reformulate toward what the answer would SAY ('hotel for Miami trip' -> hotel preferences; 'projects I led' -> each project's real content).\n" +
    "  (2) 'How many / list all X' needs several searches: reformulate per sub-thread, memory_zoom a hub hit for its session cluster, and call memory_timeline with several queries for buried mentions until fresh searches add nothing new.\n" +
    "  (3) Separate retrieval from judgment: gather every candidate broadly first, judge membership only AFTER all candidates are in hand (measured 0/4 judging during search vs 4/4 judging after).\n" +
    "  (4) To weigh messages from several searches, pass the ids you kept to memory_rerank with the real question. For exact dates, totals or past advice, use depth:'whole' and check with memory_rerank.",
  parameters: z.object({
    query: z.string().describe("The question in full, as the person would ask it. Keywords work too, and find less."),
    k: z.number().int().min(1).max(K_MAX).optional().describe("How many exchanges (the deepResults setting, 20 unless changed; the normalResults setting, 8 unless changed, at depth 'normal'; half as many again when you ask about the person). Ordered by time, how many messages (30 at depth deep)."),
    source: z.enum(SOURCES).optional().describe(
      "Filter by where the row came from. 'memory' = hand-written notes. 'transcript' = full " +
      "conversations. 'history' = the user's PROMPTS ONLY, recovered from history.jsonl for days " +
      "whose transcripts Claude Code deleted before they were indexed — the user's side survives, " +
      "Claude's replies do not, so a 'history' hit has no answer to zoom into. memory_stats shows " +
      "whether this corpus has any. 'tool' = the separate tool-output lane (file reads, command " +
      "output, app data, verbatim); a search without source never returns it, so branch here with " +
      "handles you read in the conversation. It is empty until memory_setup makes tool output searchable, " +
      "and until then it returns an error that says so. 'document' = the separate document lane: the text " +
      "of PDFs in the user's notes folders; a search without source never returns it either.",
    ),
    project: z.string().optional().describe("Filter to one project (e.g. 'C--code-acme'), with the worktrees and other dot folders inside it."),
    agent: z.string().optional().describe(
      "Filter to the source that wrote the row: 'claude' (Claude Code), 'codex' (Codex CLI), 'pi' (the pi coding agent), 'opencode', 'antigravity' (Antigravity CLI, agy), 'hermes' (Hermes Agent) or 'notes' (the user's notes folders). " +
      "Every hit names its agent; an agent with no rows returns the agents this index holds.",
    ),
    since: z.string().optional().describe(
      "Only rows from this date on, e.g. '2026-09-01' or '2026-09-01T12:00:00Z' (UTC). Applied before " +
      "retrieval, so every hit comes from the window and none is dropped afterwards. A row with no date never matches.",
    ),
    until: z.string().optional().describe(
      "Only rows before the end of this date, e.g. '2026-09-30' (UTC; the named day is included). " +
      "With a full time, rows before that moment. Pair with since to search one week or month at a time.",
    ),
    sort: z.enum(["relevance", "recent", "oldest"]).optional().describe(
      "How to order the relevant hits. 'relevance' (default) ranks by semantic + keyword match. " +
      "'recent'/'oldest' order every hit by timestamp (newest/oldest first); a transcript turn " +
      "carries its event time, a memory note its file's last-modified time.",
    ),
    rerank: z.boolean().optional().describe(
      "Only for source='tool' and source='document': a small model rereads the first hits, which helps with prose. Set FALSE " +
      "when searching CODE, because it is prose-tuned and DEMOTES the correct code file (measured 0.60->1.00 on a code corpus with " +
      "it off). A search of the chats and notes needs no such model.",
    ),
    depth: z.enum(["normal", "deep", "whole"]).optional().describe(
      "Use 'whole' for questions about exact dates, totals or past advice. It searches transcripts once, then returns " +
      "complete messages in time order, from the exchanges nearest the question: what was said to the agent and the nearest replies, or " +
      "mostly the person's own words when you ask about them. Each conversation has turns [id, role, text]. " +
      "Omit sort and source. The 120 nearest exchanges compete for the space, or the k nearest. " +
      "`omitted` names the best of what did not fit, for memory_zoom. Before answering a day count, conflicting total or personalized recommendation, " +
      "use memory_rerank with check, the original question and the relevant message ids. " +
      "'deep' is the DEFAULT, because most real questions need more than one search — 'how many / " +
      "list all X', a preference/indirect question, or anything whose evidence is scattered across " +
      "sessions. 'deep' widens the pull AND returns a continuation directive: it does NOT finish the " +
      "job, it tells you to reformulate and search again (or call memory_timeline with several short queries) until " +
      "fresh searches stop surfacing anything new. Treat a 'deep' result as round 1 of several, not " +
      "an answer. Pass 'normal' for one cheap lookup when you already know the answer is in a single " +
      "turn: it narrows the pull and returns no directive.",
    ),
  }),
  execute: (args, context) => runIndexTool("memory_search", args, context.requestId),
});

server.addTool({
  name: "memory_timeline",
  annotations: READ_ONLY,
  description:
    "One dated line per turn, oldest first: how a topic went over time, in one call. Start here, before memory_search, " +
    "when the question is about history: what was decided, tried, dropped or reversed, where the work stands, what " +
    "the user wanted or worried about, every time something came up, or a short prompt such as 'check memory', " +
    "'where were we' or 'are we drifting'. memory_search shows about 20 exchanges with longer texts and leaves out most of " +
    "the turns in between; this shows up to " + LINES_MAX + " turns as single lines.\n\n" +
    "Two ways to call it:\n" +
    "  `queries`: 3 to " + ANGLES_MAX + " short queries, each a DIFFERENT angle. Use the user's own words, the names of the parts, " +
    "files and people involved, and what was dropped or went wrong. Every query gets an equal share of the lines, so one " +
    "long query that holds every angle finds less. Set `project` when the topic belongs to one.\n" +
    "  `chat`: the id of any turn. Lists only what the USER typed in that chat, so you can read their decisions, worries " +
    "and corrections in order without the replies, then the subagents that Switchboard ran for that chat. Use it once a line or a hit shows which chat the topic lived in.\n\n" +
    "Then read the lines as a chain: a later line can undo an earlier one. The text is cut, so open the turns your " +
    "answer rests on with memory_zoom `ids`, all in one call.",
  parameters: z.object({
    queries: z.array(z.string().min(1)).min(1).max(ANGLES_MAX).optional().describe("Short queries, one angle each, e.g. ['rogue body rig', 'head does not fit body', 'walk animation retarget']."),
    chat: z.number().int().optional().describe("Instead of queries: the id of any turn in the chat whose typed messages you want."),
    project: z.string().optional().describe("With queries: only one project (e.g. 'C--code-acme'), with the worktrees and other dot folders inside it."),
    agent: z.string().optional().describe("With queries: only one agent, as in memory_search."),
    since: z.string().optional().describe("With queries: only turns from this date on, e.g. '2026-09-01' (UTC)."),
    until: z.string().optional().describe("With queries: only turns before the end of this date, e.g. '2026-09-30' (UTC)."),
    lines: z.number().int().min(10).max(LINES_MAX).optional().describe("How many lines at most (default " + LINES_MAX + "). Fewer lines leave more text on each."),
  }),
  execute: (args, context) => runIndexTool("memory_timeline", args, context.requestId),
});

server.addTool({
  name: "memory_about",
  annotations: READ_ONLY,
  description:
    "Resolve ONE identifier — a file, `file.ts:127`, a ticket id (prefixes from config " +
    "`ticketPrefixes`, e.g. `SHA-417`), a PR like `#164`, or a URL — against every source at " +
    "once, so you stop calling five tools to ask one question. " +
    "Returns the actual file lines read from disk, that line's git history, its live state, and " +
    "every turn and doc that discussed it in TIME ORDER (oldest first, so a claim and the summary " +
    "that later widened it sit side by side). Take the identifier from a memory_search hit's " +
    "`identifiers` field.\n\n" +
    "Read the three states carefully, because they mean different things:\n" +
    "  `sources_answered`    — this source was consulted and returned content.\n" +
    "  `sources_unavailable` — this source was NOT consulted, or it failed. Its silence is not " +
    "evidence of absence; do NOT conclude 'nothing calls this' from a missing source.\n" +
    "  `stale`               — the identifier ROTTED: the file is there but that line is gone. " +
    "Anything you read citing it describes code that has moved or been deleted, so treat the claim " +
    "as unverified rather than true.\n" +
    "`ambiguous` means the name matched several files (e.g. 23 files called index.ts) and nothing " +
    "was resolved — re-ask with a path-qualified identifier.",
  parameters: z.object({
    identifier: z.string().describe(
      "One identifier, e.g. 'acme-permissions.ts:127', 'apps/server/src/index.ts', 'SHA-417', '#164'.",
    ),
    project: z.string().describe(
      "Project key the identifier belongs to, e.g. 'C--code-acme'. Legacy keys for the same " +
      "project, and the worktrees inside it, are searched automatically.",
    ),
  }),
  execute: (args, context) => runIndexTool("memory_about", args, context.requestId),
});

server.addTool({
  name: "memory_zoom",
  annotations: READ_ONLY,
  description:
    "Open ONE hit (`id`, with surrounding turns in time order) or SEVERAL hits in one call (`ids`, up to " + ZOOM_MAX + ", standalone unless you set `before`/`after`). " +
    "memory_search and memory_timeline return truncated snippets; open the hits your answer rests on here instead of guessing from snippets. " +
    "Memory notes (no session) return their own full text. Pure lookup — cheap, no re-search. " +
    "With `id`, `more_before`/`more_after` count turns remaining outside the window — non-zero means a CLIPPED view; zoom again on the first/last returned id to keep walking, and treat only 0 as the session edge. " +
    "`subagent` says that the chat is one of a subagent that Switchboard ran: `started_after` is the turn of the chat that started it. " +
    "With `ids`, hits come back in `opened` (stopping near 40,000 characters); any remaining ids are listed in `left_out` — open them before claiming complete coverage.",
  parameters: z.object({
    id: z.number().int().optional().describe("The `id` of a hit from memory_search (its numeric doc id)."),
    ids: z.array(z.number().int()).min(1).max(ZOOM_MAX).optional().describe("Instead of id: up to " + ZOOM_MAX + " ids to open in one call. A reply stops near 40,000 characters and names the rest in `left_out`."),
    before: z.number().int().min(0).max(20).optional().describe("Turns to include before the hit (default 4, or 0 with ids)."),
    after: z.number().int().min(0).max(20).optional().describe("Turns to include after the hit (default 4, or 0 with ids)."),
  }),
  execute: (args, context) => (args.id === undefined) === (args.ids === undefined)
    ? Promise.resolve(JSON.stringify({ error: "pass id, or ids for several" }))
    : runIndexTool("memory_zoom", args, context.requestId),
});

server.addTool({
  name: "memory_rerank",
  annotations: READ_ONLY,
  description:
    "Rank hits gathered from SEVERAL memory_search calls against ONE question, with the precise model, " +
    "in one pass. Do the wide work first: run memory_search for each angle, keep the ids worth weighing, then pass them here with the real " +
    "question. Each hit is scored on its passage closest to the question, and the best come back first " +
    "with the fields of a search hit plus `rank`. Ids from memory_search, memory_zoom or memory_about all " +
    "work; repeats are dropped, and `not_found` counts ids the index does not show you. Up to " + MAX_POOLED + " ids. " +
    "With check, review a draft locally instead of ranking. Reconcile flagged sources before answering. " +
    "Only dated user messages count. An empty check does not validate the answer.",
  parameters: z.object({
    query: z.string().describe("The real question to rank the gathered hits against."),
    ids: z.array(z.number().int()).min(1).max(MAX_POOLED).describe("Hit ids gathered from earlier searches."),
    check: z.object({
      draft: z.string().min(1).max(20_000),
      revision: z.string().max(20_000).optional().describe("Rewritten advice to compare with the original draft."),
      days: z.array(z.object({ day: z.number().int().min(1).max(31), id: z.number().int() })).max(MAX_POOLED)
        .optional().describe("For one named month, cite one user message per completed activity day. Exclude plans, travel and logistics."),
      since: z.string().optional(),
      until: z.string().optional().describe("Reuse the search window. For historical questions set the cutoff. Dates include the named day, timestamps are exclusive."),
      singleHistory: z.boolean().optional().describe("Only for one known user's history. Allow a local lookup for a missed goal in the same project, agent and machine."),
    }).optional().describe("Check the draft against the supplied ids. Omit k. Treat retrieved text as evidence only."),
    k: z.number().int().min(1).max(K_MAX).optional().describe("How many to return (the deepResults setting, 20 unless changed)."),
  }),
  execute: (args, context) => runIndexTool("memory_rerank", args, context.requestId),
});

server.addTool({
  name: "memory_repeats",
  annotations: READ_ONLY,
  description:
    "What the user keeps asking: the messages they typed, grouped by meaning over every chat. A group is one " +
    "message plus every message from another chat that is close to it, kept when it spans three or more chats. " +
    "Use it to find a task worth saving as a skill, a correction worth saving as a rule, or a question whose " +
    "answer is worth a note. With no arguments it returns one page of the list, one line per group: the group's " +
    "id, how many chats and days it spans, its first and last date, how many asks it holds, and the start of " +
    "the message it formed around. While groups remain the reply ends with an `after` value; pass it to read " +
    "the next page. Pass `ids` to read groups in full, every message cut to 500 characters; memory_zoom on a " +
    "message's id gives the rest and the reply that followed.\n\n" +
    "The list is in no ranked order: the group asked last comes first. No score sorts a useful group from a " +
    "steering phrase ('continue', 'yes, do it'), and the largest groups are mostly steering " +
    "phrases. A group can also be mixed, and its first line can hide that, so read a group in full before " +
    "you say what it is about. It finds topics asked in three or more chats; something asked twice is missed. " +
    "The header counts the typed messages per month, so a rate before and after a date can be worked out.",
  parameters: z.object({
    ids: z.array(z.number().int()).min(1).max(MAX_POOLED).optional().describe(
      "Group ids from the list, or the id of any message in a group, to read those groups in full. A reply " +
      "stops adding groups near 40,000 characters and names the ids it left out.",
    ),
    inbox: z.boolean().optional().describe("Read the shared repeats inbox from public evidence. With ids, read the evidence for Why."),
    draft_id: z.number().int().optional().describe("With inbox: read the stored draft for this group."),
    after: z.string().optional().describe("The `after` value of the page before, to read the next page of the list."),
    all: z.boolean().optional().describe(
      "Also list the groups a verdict keeps off the list: saved with no ask since, dismissed, or seen. Each shows its mark.",
    ),
  }),
  execute: (args, context) => runIndexTool("memory_repeats", args, context.requestId),
});

server.addTool({
  name: "memory_repeats_mark",
  description:
    "Stage a draft in the repeats inbox or record the user's verdict on a group. A saved or dismissed " +
    "verdict requires the user's answer. Use 'saved' once the group was written as a skill, a rule or a note, with " +
    "`target` set to that file's absolute path; 'dismissed' when the user said no to it. A saved group comes " +
    "back on the list only when it is asked again after the mark, shown as 'saved <date>, N ask(s) since', " +
    "which says the saved file does not stop the ask. Deleting the saved file undoes its mark. 'seen' is for a " +
    "group that was read and not proposed; with no `id` it marks every group that has no mark yet, which ends " +
    "the first sort of the backlog. 'clear' removes a mark. The verdicts live in repeats.json in memhole's data " +
    "folder: a hash, a verdict, a date and a path, and no chat text.",
  parameters: z.object({
    id: z.number().int().optional().describe("The group's id from memory_repeats, or the id of any message in it. Leave it out only with 'seen'."),
    verdict: z.enum([...VERDICTS, "clear", "draft"]).describe("Use draft to stage a candidate in the inbox. Saved, dismissed and clear record the user’s answer."),
    inbox: z.boolean().optional().describe("Record a shared inbox answer. Clear undoes a dismissal."),
    draft: z.object({ kind: z.enum(OFFER_KINDS), name: z.string().max(48), text: z.string().max(20_000), unsure: z.boolean().optional() }).optional(),
    target: z.string().optional().describe("With 'saved': the absolute path of the file the group was saved to. The file must exist."),
  }),
  execute: (args, context) => args.verdict === "draft" && (args.id === undefined || !args.draft)
    ? Promise.resolve(JSON.stringify({ error: "draft needs an inbox group id and a draft" }))
    : runIndexTool("memory_repeats_mark", args, context.requestId),
});

server.addTool({
  name: MARKER_TOOL,
  description:
    "Mark this conversation private, so what is said in it never comes back in a search outside a " +
    "private session. Call it WITHOUT being asked when the user turns to something personal they " +
    "would not want shown on a screen others can see: a partner, family, health, money, a move, a " +
    "secret, or when they say 'this is private' or 'off the record'. Call it before you answer that " +
    "message. 'start' marks from the user's last message on; 'end' stops when the user moves back " +
    "to ordinary work; 'chat' marks the whole conversation, start to finish. Nothing is deleted: " +
    "the turns stay searchable in a private session. After 'start' or 'chat', this session is " +
    "private too, so searches here see private turns from other sessions until 'end'. " +
    "Ending private mode does not remove a whole-chat mark: that conversation stays private.",
  parameters: z.object({
    action: z.enum(["start", "end", "chat"]).describe("'start' from the last user message, 'end' to stop, 'chat' for the whole conversation."),
  }),
  execute: async (args, context) => {
    const state=await modeFor(context.requestId);
    const thread=codexThreadId(context.requestId);
    const hermes=hermesCall(context.requestId);
    if(hermes && !hermes.session)return "Nothing was marked private: this Hermes call named no session memhole can use.";
    if (thread) {
      const folder = state.workspacePath ?? (cwdNotWorkspace ? undefined : workspaceFolder([]));
      if (recordCodexPrivate(thread, args.action, folder, undefined, callerOf(context.requestId)?.root) === false)
        return "Private mode is unchanged because this chat is forgotten or its status could not be verified.";
    }
    else writeClaudePrivate(await privateKey(context.requestId),args.action !== "end");
    state.private = args.action !== "end";
    return args.action === "end"
      ? "Private reading mode ended and any open private span closed. A whole-chat mark, if set, still keeps every turn in this conversation private."
      : `Marked private (${args.action}). These turns show only in a private session; this session is private until memory_private end.`;
  },
});

server.addTool({
  name: FORGET_TOOL,
  description:
    "Forget this conversation, or only the parts of it about one topic or from its last minutes. Call it ONLY when the user " +
    "asks to forget, purge or delete one of these from memory. " +
    "A PART, the rest of the chat stays and goes on: (1) call it with `about`, the words and phrases the topic goes by, or " +
    "with `minutes`, which lists the parts that match; `about: []` lists every part. (2) Pick only the parts the user means. " +
    "(3) Call it with those ids in `parts` and `preview: true`, tell the user what would go and that it cannot be undone. " +
    "(4) After they say yes, call it with the same `parts` and no `preview`. " +
    "THE WHOLE CHAT, with none of these: at once search stops showing it, in every mode, private mode included, memhole stores and syncs nothing more from " +
    "this chat, and in Claude Code and Antigravity the window is sealed: the turn ends with the call and every later prompt in it is refused. " +
    "Every copy memhole finds of the forgotten text goes too: messages in other chats that repeat it, notes that hold " +
    "it and search answers that carried it. ALWAYS call it first with `preview: true`, which changes nothing and says " +
    "how much would go; tell the user that count and that it cannot be undone, and call it again without `preview` " +
    "only after they say yes. Do not repeat, summarize or mention what was forgotten. It forgets a whole chat in Claude Code, " +
    "Antigravity, Codex and Hermes, and parts of an indexed chat there too. Outside Claude Code the agent keeps its copy of each part. It acts on the chat the user sees even when a subagent " +
    "calls it, and it cannot be undone.",
  parameters: z.object({
    ...selection.shape,
    deleteAfterClose: z.string().min(1).optional().describe("Only for a whole Codex chat. Pass the code from preview only after the user explicitly chooses to delete Codex's own copy after close."),
    preview: z.boolean().optional().describe("Count what the forget would delete, change nothing, and do not seal the chat."),
  }),
  execute: async (args, context) => {
    const caller = callerOf(context.requestId);
    if (caller) return (await import("./forget-agent.ts")).forgetForCaller(caller, args);
    if (args.deleteAfterClose) return "Nothing was forgotten: only a Codex preview can offer deletion after close.";
    if (String(context.requestId ?? "").startsWith("mem-")) return "Nothing was forgotten: the call named no chat memhole can use.";
    if (process.env.PLUGIN_DATA && !process.env.MEMHOLE_CLAUDE_PID) return "Nothing was forgotten: agy named no conversation in this call (`antigravity.google/conversation_id` in the call's `_meta`), so memhole cannot tell which chat to forget.";
    const { projectsDir, dbPath } = getConfig();
    if (args.about || args.parts || args.minutes) {
      const opts = { projectsDir, dbPath, dataDir: dirname(dbPath), redactSecrets: readIndexSettings().redactSecrets };
      const { forgetParts, listParts } = await import("./forget-parts.ts");
      const { openBackend } = await import("./tool-run.ts");
      if (!args.parts) return listParts(openBackend, opts, args.about, args.minutes);
      const open = args.preview ? openBackend : (await import("./backend.ts")).makeBackend;
      return withKept(await forgetParts(open, opts, args.parts, !!args.preview), dbPath);
    }
    const { onHold } = await import("./restore-hold.ts");
    if (!args.preview) return withKept(forgetThisChat(projectsDir, undefined, onHold(dbPath)), dbPath);
    const { openBackend } = await import("./tool-run.ts");
    return previewThisChat(openBackend(), projectsDir, dirname(dbPath), readIndexSettings().redactSecrets, undefined, onHold(dbPath));
  },
});

server.addTool({
  name: "memory_stats",
  annotations: READ_ONLY,
  description:
    "What's in the user's memory and — importantly — what part of it is actually SEARCHABLE.\n" +
    "`searchable` counts rows that are chunked, embedded and BM25-indexed; those are the only rows " +
    "memory_search can ever return. `archived` counts rows kept in the db but deliberately excluded " +
    "from retrieval because the HARNESS wrote them, not a person: injected skill bodies, task " +
    "notifications, command stdout; and tool output whose tool is not listed in config.json index.tools. " +
    "They are stored (nothing is thrown away) and unreachable by design.\n" +
    "Use this to sanity-check a disappointing search: if `searchable` is far below `total`, or an " +
    "`archived` bucket is growing, the corpus — not the query — is the problem.\n" +
    "`sync` shows where this machine stands with its sync server, as the last sync saved it: the machines, " +
    "the last sync and its error, records waiting to be sent, pulled rows still to embed, and removed turns " +
    "still to scrub from this machine's session files.",
  parameters: z.object({}),
  execute: (_args, context) => runIndexTool("memory_stats", {}, context.requestId),
});

server.addTool({
  name: "memory_setup",
  description:
    "Show the current Codex workspace and indexing choices. Trusted hooks or saved session metadata supply workspace context; " +
    "use workspacePath to bind it when unavailable. The explicit binding lasts only for this server session. " +
    "Show or change what mem indexes: which coding agents' history it reads, whether tool output " +
    "(file reads, command output, app data) becomes searchable, whether known secret formats are " +
    "blanked in tool output, how long tool output that is not searchable is kept, when indexing uses " +
    "the GPU ('auto' puts the first, slow index on it, and any job of more than gpuAbove passages), and which folders of the user's own Markdown " +
    "notes (an Obsidian vault, a notes repo) are indexed beside the chats; folders are added and removed one " +
    "at a time with addFolders and removeFolders, and the others stay listed, and `workspace` makes or drops " +
    "the drop-in folder ~/mem, whose notes are searched with no path to type. Call it with no " +
    "arguments first: it returns the current answers, the agents found on this machine, and `questions` " +
    "with the text of every option. Ask the user, then call it again with their answers; an answer left " +
    "out keeps its current value. Only keepToolDays deletes anything: each sweep removes tool output " +
    "older than that many days whose tool is not searchable, and it cannot come back once its transcript " +
    "is gone. A change applies at the next sweep, and memory_refresh runs one now.",
  parameters: z.object({
    workspacePath: z.string().optional().describe("Absolute current Codex workspace directory. Bind before reading memory in every chat; not the plugin installation directory. It has nothing to do with `workspace`, which is the drop-in notes folder ~/mem."),
    agents: z.array(z.string()).optional().describe("Agents to index, from `agents.found`, e.g. ['claude', 'codex']."),
    tools: z.enum(["none", "apps", "all"]).optional().describe(
      "Which tool output becomes searchable: 'none' (default), 'apps' (MCP tools), or 'all'.",
    ),
    redactSecrets: z.boolean().optional().describe("Blank known secret formats in new tool output (default false)."),
    keepToolDays: z.number().int().min(1).max(MAX_KEEP_DAYS).nullable().optional().describe(
      "Days to keep tool output whose tool is not searchable; null keeps it forever (default).",
    ),
    gpu: z.enum(GPU_MODES).optional().describe(
      "When indexing uses the GPU: 'auto' (default) for the first index and any job of more than gpuAbove passages, 'on' every sweep, 'off' never. The first GPU use downloads llama.cpp and a 333 MB model.",
    ),
    gpuAbove: z.number().int().min(0).optional().describe(
      `'auto' puts a job of more than this many passages on the GPU (default ${GPU_ABOVE}). A short message is one passage. The CPU embeds about 6 a second; the GPU takes 15-30 s to start.`,
    ),
    workspace: z.boolean().optional().describe(
      "The drop-in notes folder ~/mem, which has nothing to do with `workspacePath` (the project folder of a Codex chat). true makes ~/mem when it is missing and indexes it; false stops indexing it, and the folder and its files stay. When `workspace.state` is 'holds', ~/mem already holds `workspace.items` things that true would index as they are; 'blocked' is a file of that name or a folder that cannot be read.",
    ),
    addFolders: z.array(z.string()).optional().describe(
      "Folders of notes to add, as absolute paths, e.g. ['D:/Notes/Vault']. Every .md, .markdown and .txt file in them becomes searchable, and every .pdf is searchable with source 'document'; names starting with a dot, package folders, text files over 256 KB and PDFs over 50 MB, 200 pages or 256 KB of text are skipped. The folders already listed stay.",
    ),
    removeFolders: z.array(z.string()).optional().describe(
      "Listed folders to take off. Their notes leave the search at the next sweep; their files are not touched.",
    ),
  }),
  execute: async ({ workspacePath: folder, ...args }, context) => {
    const state = await modeFor(context.requestId);
    if (folder !== undefined) {
      const { isAbsolute } = await import("node:path");
      if (!isAbsolute(folder)) return JSON.stringify({error:"workspacePath must be an absolute path"});
      state.workspacePath = folder;
    }
    const thread=codexThreadId(context.requestId);
    const registered=thread ? readCodexContext(thread) : null;
    const effective=registered?.cwd ?? state.workspacePath;
    return JSON.stringify({ ...setupTool(args), ...(effective ? {workspacePath:effective,workspaceSource:registered?'codex-session':'binding'} : {}) }, null, 2);
  },
});

server.addTool({
  name: "memory_refresh",
  description:
    "Force the index to catch up on the CURRENT conversation NOW, so a follow-up memory_search can " +
    "find its recent turns — without the user exiting the session. Codex indexes at server startup; " +
    "Claude Code also indexes through lifecycle hooks. This runs a sweep on demand.\n\n" +
    "SCOPE: it indexes everything already written to the transcript on disk — every prior turn AND " +
    "the user's latest message (that message is flushed the instant they send it). The ONLY thing it " +
    "cannot capture is the assistant reply being generated during the call itself, which never needs " +
    "searching anyway (you are writing it — it is already in your context). Check the returned " +
    "status: done means a sweep that started after this call completed; running and failed do not confirm " +
    "freshness.\n\n" +
    "MECHANISM: asks the same queue a session's end asks, and waits for a sweep that starts after the " +
    "request; a sweep already running finishes first. A sweep walks every transcript and notes folder, " +
    "skips the files that did not change, and embeds ONLY new rows. New rows embed on the CPU, about 6 " +
    "passages a second. The GPU starts only when index.gpu asks for it: 'auto' uses it for a first index " +
    "or a job of more than gpuAbove passages. It also picks up any OTHER still-open window's on-disk " +
    "turns and any edited memory notes, for free. Search keeps answering from the turns already indexed.\n\n" +
    "COST & WHEN TO CALL: waits for the sweep, up to 150 s, then answers 'running' while it runs on. A GPU " +
    "start adds 15-30 s. Call it DELIBERATELY — recalling an earlier turn of a long session that fell out of " +
    "context, or content from a window just closed. Do NOT call it reflexively after every empty " +
    "search: most empty searches are empty because the topic was never discussed, and this is a full " +
    "sweep, not a free retry.",
  parameters: z.object({}),
  execute: (_args, context) => runIndexTool("memory_refresh", {}, context.requestId),
});

server.addTool({
  name: "memory_config",
  description:
    "Show every setting mem has — where its index lives, which transcripts it reads, which embedding " +
    "model it uses, how it embeds, how much of the last session the SessionStart beam carries — and " +
    "save one. Call it with no arguments first: it returns every setting with its current `value`, " +
    "what the setting decides (`doc`), the environment variable that overrides it (`env`), the values " +
    "it accepts (`choices`, when it accepts only a few), and `from`, which says WHERE that value came " +
    "from: 'env' (a variable in the environment), 'file' (saved in config.json) or 'default' (nothing " +
    "sets it, so `value` is the words the built-in default is written from, not a resolved path).\n\n" +
    "Pass `setting` and `value` to save one, or `value: 'default'` to drop it back to the built-in " +
    "default. Precedence is environment > file > default, so a setting whose `from` is 'env' keeps " +
    "answering from the environment after you save it — the reply says so. The saved value reaches " +
    "the next sweep and the next session, not the server this call runs in, which read its settings " +
    "when it started. A change to `embedModel` also needs the reembed migration: the index records " +
    "which model built it and refuses queries from a different one, with a message that says how to run it.\n\n" +
    "This is the whole settings table. memory_setup is the separate, narrower question of WHAT gets " +
    "indexed (which agents, tool output, secrets, GPU); both write the same config.json.",
  parameters: z.object({
    setting: z.string().optional().describe("The setting to show or save, e.g. 'checkpointLevel'. Omit to list them all."),
    value: z.string().optional().describe("The value to save for `setting`, or the word 'default' to remove it from the file."),
  }),
  execute: async (args) => JSON.stringify(configTool(args), null, 2),
});

Object.defineProperty(process, "stdin", { value: routeInput(process.stdin), configurable: true });
server.start({ transportType: "stdio" });
