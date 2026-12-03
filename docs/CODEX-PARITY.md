# Codex parity work

Objective: bring Codex as close to Claude's memhole behavior as the client supports,
and fix Codex defects. Shared defects this work found are TODO 152-158.

The Codex marketplace selects `codex/plugin` through `.agents/plugins/marketplace.json`, and
Claude's marketplace selects `claude/plugin`. `npm run build:plugins` generates both compact
bundles, their skills and the one locked local runtime archive they share. Installation stages that runtime
outside the approved bundle. Cached application files are verified before execution; native
dependencies are probed before MCP reuse. Repairs select a new verified generation without
moving a directory still used by another process. npm verifies dependency archives at install
time; this is not a per-hook hash of all third-party installed dependency files.

Regression tests verify archive contents before installation, source/generated parity,
immutable bundle contents, concurrent startup, offline reuse and native/cache repair.
Native acceptance still requires normal review of the new bundle and host-completed events
from the installed version; a journal entry alone is not proof of completion.

## Implemented and verified

| Capability | Codex implementation | Verification |
| --- | --- | --- |
| Shared memory tools (11) | Shared tool bodies through a Codex transport wrapper | MCP tests; nine tools checked natively before repeats was added |
| Assistant replies | User-only content-kind filtering; the sweep repairs replies stored earlier, after a one-time backup | 22 real replies repaired; identity/negative/idempotence and failed-repair tests |
| Workspace privacy | Trusted hook or saved session header supplies per-thread context; transport carries thread ID | Automatic inside/outside checks through actual launcher; metadata lookup, explicit binding and static roots tests |
| Independent private mode | Persistent state keyed by Codex thread, not by server process | Two threads on one MCP connection; restored persisted mode, explicit end, and failed-call state preservation |
| Session-start chronology | Latest project session, gated text, full chronological dump, current git state | Hook fixture excludes hidden/private rows |
| Ongoing indexing | Prompt, Stop and SessionEnd hooks request persistent, hidden, serialized sweeps | Queue race/retry tests; real smoke user and assistant turns indexed; isolated CPU ingest and search passed |
| Compaction evidence | PostToolUse retains hit IDs; compact SessionStart rehydrates recently used gated evidence | Privacy fixtures plus actual trusted manual compaction and continuation passed, repeated after resume |
| Nested app output | PostToolUse retains opted-in MCP text and structured results when code mode hides individual calls | Opt-in/redaction/image exclusion/provider isolation fixtures; a direct call the rollout holds is stored once, as Codex wrote it; needs trusted hooks and installed dependencies |
| Private spans in code mode | MCP server and PostToolUse retain private markers; journal reader indexes them | Full ingestion/gate tests, including the preceding user message and idempotence |
| Checkpoint | Exposed skill; Codex startup context; two-reminder tapered Stop gate | Continuation-group/search-count/limit tests; skill discovered by actual client; reconstruction quality is model-dependent |
| Save workflow/rule | Exposed skill with `.agents/skills` and `AGENTS.md` paths | Skill/frontmatter checks; no personal rule created without a request |
| Memory browsing | `/memhole:search` skill lists hits and expands them with zoom | Manifest/frontmatter checks; actual client discovers skill; search/zoom runtime and transport tests |
| Numeric `@mem:` references | Prompt hook expands privacy-gated zoom context | Public/private numeric-reference fixture |
| Quoted `@mem:` search | Prompt hook searches up to two phrases with five results each | Installed hook script with real models retrieved its planted fact in 2.6 s |
| Usage and missed-history indication | Stop hook context records tool counts/history-not-consulted | Usage fixture; host display differs from Claude footer |
| Compressed sessions | Streamed native zstd decoding when the Node runtime supports it | Real compressed fixture through ingestion on Node 22.23.2 |

## Platform requirements and remaining checks

### Release verification on 2026-11-13

This section is the record of the 1.9.1 checks. What works today is in [Codex status](../README.md#codex-status).

The installed 1.9.1 compact bundle exposes all 11 tools and six skills. On November 12,
all six trusted lifecycle events completed, including manual compaction and archive.
On November 13, a native feature run timed out in UserPromptSubmit and Stop at ten
seconds. A sequential retry passed references, missed-history reporting, automatic
indexing and private-span isolation, but SessionEnd timed out at three seconds.
These intermittent host failures were still open then; a passing retry does not
close them. The installed bundle was not edited during these checks.

Tracing this chat identified a Windows pipe-inheritance defect in the background
indexing launch. PowerShell and the hook exited, but a detached queue worker kept
their output pipes open. A minimal probe's shell exited in 0.16 seconds while pipe
closure waited for its eight-second worker. `cmd start /b` reproduced the same
problem. A hidden PowerShell `Start-Process` launch closed the pipes in 0.4 seconds
while its worker remained alive. Both source and packaged Codex hooks now use the
shared launcher with that Windows path. The regression checks pipe closure, worker
survival, working directory and arguments containing spaces, quotes and backslashes.

Direct installed-worker reference probes completed in 4.6–5.3 seconds against the
six-second worker limit. The source hook now preserves complete, privacy-gated
reference records when a worker fails or times out, and tells the model to finish
numeric lookups with memory_zoom and quoted lookups with memory_search. A hung-worker
regression verifies preservation, rejection of a truncated record and the fallback.
The command entry also runs the complete handler in a child with a six-second
budget (one second for SessionEnd), covering synchronous filesystem stalls as well
as searches. A regression stalls the config reader for twenty seconds and checks
that SessionEnd returns within three seconds. An instrumented installed run observed
a 3.8-second config read; another SessionEnd timeout produced no Node entry marker.
The guard cannot bound Codex's fingerprinting or process launch before Node starts.
Installed native acceptance was therefore still open then.

Regular hook definitions now allow twenty seconds for host startup and execution,
while the handler guard retains its shorter budget. SessionEnd stays at the
platform maximum of three seconds. Increasing that definition does not extend
Codex's SessionEnd deadline.

Local reports: `dev/codex-release-native-proof.json` (prompt/Stop failures) and
`dev/codex-release-native-retry.json` (feature checks passed, SessionEnd failure).
The reports are ignored machine-local evidence. The updated bundle still needs
installed native verification through normal hook review before release acceptance.

### Earlier verification

The 2026-11-11 Windows audit used Codex CLI 0.167.1 and a normally installed,
trusted verification bundle. All six native hook events completed, including
SessionEnd in 1.0 s; numeric/quoted references, automatic indexing, private spans,
usage reporting and manual compaction passed. These are observations, not timing
guarantees. The installed bundle predates the repeats tools and skill.

An open stdin pipe could hold the shared hook entry point until Codex's deadline.
It now processes a complete JSON object without waiting for EOF, with a bounded
input wait. The regression keeps stdin open for each of the six events. Codex's
SessionEnd limit remains three seconds; other events now have twenty-second
definitions. The Codex-only 80% checkpoint warning has been removed: checkpoint
reconstructs prior work when requested, rather than preparing it for compaction.

A separate first-run race selected a rewritten model before its external weights
finished downloading. Rewrites now wait for those files; an isolated empty-cache
run downloaded the models, indexed saved Codex turns and searched them successfully.
Raw reports stay in the local, ignored `dev/` folder. The current source changes
are covered by the regression suite; the approved verification bundle is frozen.

- **Hook trust is required.** Codex skips untrusted or modified plugin hooks.
  Review changed definitions through the client's normal hooks UI. The updated
  installed build passed SessionStart, UserPromptSubmit, PostToolUse and Stop in
  a real search turn with all six hooks trusted. Reports are listed below.
  Later hook changes require another normal review.
- **Claude's mod UI has no Codex equivalent here.** Chat results replace the pane,
  and hook context/status replaces the custom footer and toast. No fake buttons or
  unsupported Codex UI APIs are declared.
- **Hard deletion of Codex rollout text remains restricted.** Chain-based message
  identity must remain stable across edits and forks. Source scrubbing requires a
  dedicated Codex implementation before claiming deletion parity. Local index
  deletion is now available without sync through `rm --codex-index-only`; tests
  confirm source preservation, Claude-ID refusal and tombstone deduplication.
- **Supplemental app capture begins after opt-in.** Historical nested output
  missing from rollouts cannot be recovered retroactively. Hosted tools do not
  emit PostToolUse events. Hook-worker failure/timeout skips supplemental capture;
  ordinary conversation ingestion continues. Existing retained text follows the
  shared index's tool retention, privacy and sync settings.

## Re-run verification

`npm test` includes the Codex regression suite through `posttest`.
`npm run typecheck` checks the TypeScript integration.
`node scripts/codex-parity-proof.mjs --output <report.json>` checks the installed
skills, hooks and actual MCP dispatch without starting a model turn or changing trust.
It drives your installed Codex with its real mem plugin and your real index: Codex starts
the plugin's server with the plugin's own settings, so the script cannot point it at a
test folder. It prints the hooks' trust status, and asserts trust only with `--turn`,
which also needs `--keep-thread`, because that smoke chat stays in your Codex history
and in the index.

The live reports behind the "Verification" column (lifecycle, compaction and queued
ingestion on the installed build, 2026-10-27/28) were written to `dev/codex-validation/`
on the machine that ran them. `dev/` is not in the repository, so those reports are
local evidence; rerun the script to check again. That implementation also passed the
full `npm test` suite (including Codex posttests) and `npm run typecheck`.
The hook regression suite was also rerun against the installed script directory
using `MEMORY_CODEX_TEST_ROOT`, including opt-in app capture, redaction and failed
privacy-call state preservation. External app services themselves were not called
in this supplemental-capture fixture.
The installed files are a development
copy of this checkout, not a published release; plugin upgrades can replace them.

Official lifecycle/trust schema checked against
[Codex hooks](https://learn.chatgpt.com/docs/hooks) and
[plugin packaging](https://developers.openai.com/plugins/build/plugins).
Claude's `hooks/hooks.json` and `hooks/mod.ts` remain unchanged.
