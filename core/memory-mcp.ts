import { FastMCP, type FastMCPSession } from "fastmcp";
import { dirname } from "node:path";
import { z } from "zod";
import { ENTRY_ROOT } from "./entries.mjs";
import { installedVersionAt } from "./reader-fingerprint.mjs";
import { K_MAX, MAX_POOLED, READ_TOOLS, SOURCES } from "./names.mjs";
import { VERDICTS } from "./repeat-marks.ts";
import { OFFER_KINDS } from "./repeat-answer.ts";
import { MARKER_TOOL } from "./visibility.ts";
import { GPU_ABOVE, GPU_MODES, MAX_KEEP_DAYS, getConfig, readIndexSettings } from "./config.ts";
import { FORGET_TOOL, forgetThisChat, markForgotten, previewThisChat } from "./forget.ts";
import { callingChat } from "./trail.ts";
import { setupTool } from "./setup.ts";
import { configTool } from "./config-cmd.ts";
import { settingFlag } from "./settings.ts";
import { SharedUnavailable, callShared } from "./shared-client.ts";
import { workspaceFolder } from "./workspace.ts";
import { codexThreadId, readCodexContext, recordCodexPrivate } from "./codex-context.mjs";
import { readClaudePrivate, writeClaudePrivate } from "./claude-mode.mjs";

const claudeSession = () => callingChat(process.env.MEMHOLE_CLAUDE_PID) ?? process.env.CLAUDE_CODE_SESSION_ID;
type SessionMode = { private: boolean; workspacePath?: string };
const sessionModes = new Map<string, SessionMode>();
function modeFor(requestId?: string): SessionMode {
  const thread = codexThreadId(requestId);
  const session = thread ? undefined : claudeSession();
  const key = thread ? `codex:${thread}` : session ? `claude:${session}` : "default";
  let mode = sessionModes.get(key);
  if (!mode) { mode = {private:false}; sessionModes.set(key, mode); }
  if (session) mode.private = readClaudePrivate(session);
  return mode;
}
let clientSession: FastMCPSession | undefined;
let connected: (session: FastMCPSession) => void;
const clientConnected = new Promise<FastMCPSession>(resolve => { connected = resolve; });

const shared = settingFlag("sharedServer");
async function runIndexTool(tool: string, args: unknown, requestId?: string): Promise<string> {
  const session = clientSession ?? await Promise.race([
    clientConnected,
    new Promise<undefined>(resolve => { const timer = setTimeout(() => resolve(undefined), 5000); timer.unref(); }),
  ]);
  let roots = session?.roots ?? [];
  if (session?.clientCapabilities?.roots) {
    try { roots = (await session.server.listRoots({}, { timeout: 3000 })).roots; } catch {  }
  }
  const state = modeFor(requestId);
  const thread = codexThreadId(requestId);
  const context = thread ? readCodexContext(thread) : null;
  if (thread && !context && !state.workspacePath && !roots.length && !process.env.CLAUDE_PROJECT_DIR &&
      (READ_TOOLS as readonly string[]).includes(tool) && !state.private)
    return JSON.stringify({error:"Codex workspace context is unavailable. Call memory_setup with workspacePath set to this chat's absolute workspace before reading memory."});
  const mode = { private: context?.private ?? state.private, folder: context?.cwd ?? state.workspacePath ?? workspaceFolder(roots) };
  const chat = !thread && (READ_TOOLS as readonly string[]).includes(tool) ? callingChat(process.env.MEMHOLE_CLAUDE_PID) : undefined;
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
    "Search the user's Claude Code, Codex, pi, opencode and Antigravity history — every indexed conversation (all projects, all sessions) " +
    "plus their hand-written memory notes and any notes folders they chose (an Obsidian vault), plus any prompts recovered from history.jsonl for days " +
    "whose transcripts were deleted before they were indexed — by meaning AND exact keywords combined. Use this to recall " +
    "what was discussed, decided, tried, or figured out in the past, across sessions, when the current " +
    "task would benefit from prior context. Codex workspace context comes from trusted hooks or saved session metadata; " +
    "if unavailable, bind it with memory_setup workspacePath. Returns ranked hits with: source (memory|transcript), agent (claude|codex|pi|opencode|antigravity|notes), " +
    "project, role (user|assistant), a text snippet, and the file path. A field every hit shares is written " +
    "once in `same_for_every_hit`, and each `path` then follows its `folder`. Hybrid retrieval " +
    "(embeddings + BM25 keyword, RRF-fused) with a cross-encoder rerank for precision. " +
    "Set sort='recent' or 'oldest' to order the relevant hits by time instead of by score " +
    "(e.g. 'the most recent time I discussed X'); retrieval stays on-topic either way. " +
    "Each hit's `text` is a snippet — when a hit looks relevant, pass its `id` to memory_zoom " +
    "to read the full message plus the surrounding conversation, rather than acting on the snippet. " +
    "Each hit also carries `identifiers`: the file paths, `file.ts:123` references, ticket ids and " +
    "PR numbers named in it. Pass one to memory_about to get the actual code, its git history and " +
    "every turn that discussed it — instead of running five more tools by hand.\n\n" +
    "DRIVING THIS WELL — one search is rarely enough (learned from watching agents drive it):\n" +
    "  (1) If every hit is ON-TOPIC but none actually ANSWERS, the evidence is phrased around a fact " +
    "you didn't name. Reformulate toward what the answer would SAY, not what the question says: " +
    "'a hotel for my Miami trip' → search your HOTEL PREFERENCES (there may be no Miami trip at all); " +
    "'projects I led' → search each project's real content ('customer data analysis', 'case " +
    "competition'), since the leading is often a side clause in a turn about something else.\n" +
    "  (2) 'How many / list all X' needs SEVERAL searches, not one — reformulate per sub-thread, " +
    "memory_zoom a hit to read its session cluster (neighbours usually hold more mentions), and set " +
    "sort='oldest'/'recent' to WALK THE TIMELINE for mentions a relevance search buries. Keep going " +
    "until fresh searches stop surfacing anything new; do not stop after one.\n" +
    "  (3) For a 'how many / which X' question, SEPARATE retrieval from judgment. Retrieve every " +
    "CANDIDATE broadly first — search each kind/angle of X — and decide membership only AFTER you " +
    "have them all in hand; never filter a candidate out DURING the search because it fails your own " +
    "definition of the term. Judging while retrieving is the #1 way to lose real evidence (measured: " +
    "an agent judging 'projects I LED' as it searched got 0/4; the same agent told to retrieve every " +
    "project broadly and judge afterwards got 4/4 — blind, same corpus).\n" +
    "  (4) To weigh hits from several searches against each other, run those searches with " +
    "rerank:false and pass the ids you kept to memory_rerank with the real question.\n\n" +
    "TOOL OUTPUT IS A SEPARATE LANE: file reads, command output and app results never mix into a " +
    "normal search. Chain the lanes: search the conversation first, READ the hits, then branch into " +
    "source='tool' with the concrete handles you read (a file name, a command, an app, an id), and " +
    "merge what both lanes give you. Only tools listed in config.json index.tools are searchable there; " +
    "while none are (the default), source='tool' returns an error whose hint names memory_setup.\n\n" +
    "DOCUMENTS ARE A SEPARATE LANE TOO: the text of PDFs in the user's notes folders (datasheets, papers, " +
    "manuals) never mixes into a normal search either. When the question is about a document, or names a " +
    "part, a paper or a manual, also search source='document'.\n\n" +
    "WHAT THIS CORPUS IS: things a person or a model actually said during a session, plus the user's " +
    "hand-written notes. WHAT IT IS NOT: harness output. Content Claude Code injected into the " +
    "transcript — skill bodies, slash-command blocks, task notifications, command stdout — is " +
    "stored but excluded from retrieval, because it is vendor boilerplate nobody wrote. So do NOT " +
    "come here to read what a skill says (open the skill file), and do NOT conclude a tool or " +
    "setting does not exist just because memory has no trace of it.\n" +
    "Coverage is good but not total: exclusion needs either the harness's isMeta flag or a known " +
    "structural marker, and rows whose transcript has since been deleted can only ever be judged " +
    "by their text. If a result looks like product documentation rather than a conversation, that " +
    "is what it is — treat it as a miss, not as something the user wrote. Run memory_stats for the " +
    "searchable-vs-archived split.",
  parameters: z.object({
    query: z.string().describe("What to recall — natural language question or keywords."),
    k: z.number().int().min(1).max(K_MAX).optional().describe("How many results (the deepResults setting, 20 unless changed; the normalResults setting, 8 unless changed, at depth 'normal')."),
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
    project: z.string().optional().describe("Filter to one project (e.g. 'C--code-acme')."),
    agent: z.string().optional().describe(
      "Filter to the source that wrote the row: 'claude' (Claude Code), 'codex' (Codex CLI), 'pi' (the pi coding agent), 'opencode', 'antigravity' (Antigravity CLI, agy) or 'notes' (the user's notes folders). " +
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
      "Cross-encoder rerank of the final results. Default TRUE — best for PROSE (chats, notes, docs). " +
      "Set FALSE when searching CODE: the reranker is prose-tuned (jina-tiny) and DEMOTES the correct " +
      "code file (measured 0.60->1.00 on a code corpus with it off). Retrieval is identical either " +
      "way; this only changes final ordering.",
    ),
    depth: z.enum(["normal", "deep"]).optional().describe(
      "'deep' is the DEFAULT, because most real questions need more than one search — 'how many / " +
      "list all X', a preference/indirect question, or anything whose evidence is scattered across " +
      "sessions. 'deep' widens the pull AND returns a continuation directive: it does NOT finish the " +
      "job, it tells you to reformulate and search again (and walk the timeline with sort) until " +
      "fresh searches stop surfacing anything new. Treat a 'deep' result as round 1 of several, not " +
      "an answer. Pass 'normal' for one cheap lookup when you already know the answer is in a single " +
      "turn: it narrows the pull and returns no directive.",
    ),
  }),
  execute: (args, context) => runIndexTool("memory_search", args, context.requestId),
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
      "project are searched automatically.",
    ),
  }),
  execute: (args, context) => runIndexTool("memory_about", args, context.requestId),
});

server.addTool({
  name: "memory_zoom",
  annotations: READ_ONLY,
  description:
    "Expand ONE search hit into its FULL text plus the conversation around it. memory_search " +
    "returns ranked snippets (truncated for scanning); when a hit matters, pass its `id` here to " +
    "get the whole untruncated message AND the turns before/after it in the same session, in " +
    "time order — the back-and-forth that gives the story its detail. Use it to read a promising " +
    "hit in full instead of guessing from the snippet. Memory notes (no session) return just " +
    "their own full text. Pure lookup — cheap, no re-search. " +
    "The reply carries `more_before`/`more_after`: how many turns the session still has outside " +
    "the window. Non-zero means you are looking at a CLIPPED view, not the end of the " +
    "conversation — zoom again on the first/last id returned to keep walking. Only 0 means you " +
    "have actually reached the edge of the session.",
  parameters: z.object({
    id: z.number().int().describe("The `id` of a hit from memory_search (its numeric doc id)."),
    before: z.number().int().min(0).max(20).optional().describe("Turns to include before the hit (default 4)."),
    after: z.number().int().min(0).max(20).optional().describe("Turns to include after the hit (default 4)."),
  }),
  execute: (args, context) => runIndexTool("memory_zoom", args, context.requestId),
});

server.addTool({
  name: "memory_rerank",
  annotations: READ_ONLY,
  description:
    "Rank hits gathered from SEVERAL memory_search calls against ONE question, with the precise model, " +
    "in one pass. Do the wide work cheaply first: run memory_search with rerank:false for each angle " +
    "(meaning and keyword only, faster), keep the ids worth weighing, then pass them here with the real " +
    "question. Each hit is scored on its passage closest to the question, and the best come back first " +
    "with the fields of a search hit plus `rank`. Ids from memory_search, memory_zoom or memory_about all " +
    "work; repeats are dropped, and `not_found` counts ids the index does not show you. Up to " + MAX_POOLED + " ids.",
  parameters: z.object({
    query: z.string().describe("The real question to rank the gathered hits against."),
    ids: z.array(z.number().int()).min(1).max(MAX_POOLED).describe("Hit ids gathered from earlier searches."),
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
    const state=modeFor(context.requestId);
    const thread=codexThreadId(context.requestId);
    if(thread)recordCodexPrivate(thread,args.action,state.workspacePath);
    else writeClaudePrivate(claudeSession(),args.action !== "end");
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
    "this chat, and the window is sealed: the turn ends with the call and every later prompt in it is refused. " +
    "Every copy memhole finds of the forgotten text goes too: messages in other chats that repeat it, notes that hold " +
    "it and search answers that carried it. ALWAYS call it first with `preview: true`, which changes nothing and says " +
    "how much would go; tell the user that count and that it cannot be undone, and call it again without `preview` " +
    "only after they say yes. Do not repeat, summarize or mention what was forgotten. It works in Claude Code, and in " +
    "Antigravity for a whole chat; it acts on the chat this window shows even when a subagent calls it, and it cannot be undone.",
  parameters: z.object({
    minutes: z.number().int().min(1).optional().describe("List the parts of this chat from the last this many minutes. Deletes nothing."),
    about: z.array(z.string()).optional().describe("List the parts of this chat that hold one of these words or phrases. Deletes nothing."),
    parts: z.array(z.string()).min(1).optional().describe("Ids from that list: forget only these parts of this chat, and keep it open."),
    preview: z.boolean().optional().describe("Count what the forget would delete, change nothing, and do not seal the chat."),
  }),
  execute: async (args, context) => {
    if (codexThreadId(context.requestId)) return "Nothing was forgotten: memory_forget works only in Claude Code.";
    const { projectsDir, dbPath } = getConfig();
    const agy = process.env.MEMHOLE_CLAUDE_PID ? null : (await import("./agy-forget.ts")).agyChat();
    if (agy) {
      if ("error" in agy) return `Nothing was forgotten: ${agy.error}.`;
      if (args.about || args.parts || args.minutes) return "Nothing was forgotten: in Antigravity memory_forget forgets a whole chat, never a part of one.";
      if (args.preview) {
        const { previewForget, cascadeSummary } = await import("./cascade.ts");
        const { openBackend } = await import("./tool-run.ts");
        const found = await previewForget(openBackend(), projectsDir, dirname(dbPath), agy.session, readIndexSettings().redactSecrets);
        return `Nothing was forgotten yet. Forgetting this whole chat also deletes every copy memhole can find: ${cascadeSummary(found)}. ` +
          "It cannot be undone. Tell the user this count and that it cannot be undone, and call memory_forget again without preview only after they say yes.";
      }
      const { agyData, sealAgy, FORGOTTEN } = await import("./agy-forget.ts");
      markForgotten(agy);
      sealAgy(agyData(), agy.session);
      return FORGOTTEN;
    }
    if (args.about || args.parts || args.minutes) {
      const opts = { projectsDir, dbPath, dataDir: dirname(dbPath), redactSecrets: readIndexSettings().redactSecrets };
      const { forgetParts, listParts } = await import("./forget-parts.ts");
      const { openBackend } = await import("./tool-run.ts");
      if (!args.parts) return listParts(openBackend, opts, args.about, args.minutes);
      const open = args.preview ? openBackend : (await import("./backend.ts")).makeBackend;
      return forgetParts(open, opts, args.parts, !!args.preview);
    }
    if (!args.preview) return forgetThisChat(projectsDir);
    const { openBackend } = await import("./tool-run.ts");
    return previewThisChat(openBackend(), projectsDir, dirname(dbPath), readIndexSettings().redactSecrets);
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
    const state = modeFor(context.requestId);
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

server.start({ transportType: "stdio" });
