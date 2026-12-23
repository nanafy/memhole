import { INSTALL_COMMANDS } from '../data/site';

export const UI = {
  nav: { docs: "Docs", blog: "Blog", github: "GitHub" },
  hero: {
    kicker: "SEARCH FOR CLAUDE CODE, CODEX, ANTIGRAVITY, HERMES, PI AND OPENCODE",
    titleA: "Every Claude Code chat, ",
    titleB: "searchable.",
    body: "memhole indexes the chats already on your computer. Ask in plain words and get the original conversation back.",
    mark: "mem ✓",
    note: "in your footer means the reply is saved.",
    scrollIn: "SCROLL TO FALL IN",
  },
  install: INSTALL_COMMANDS,
  copy: "COPY",
  copied: "COPIED",
  keepScrolling: "KEEP SCROLLING",
  found: "FOUND",
  noMatch: "NO MATCH",
  teamsHits: "4 TEAMS · 11 HITS",
  end: {
    titleA: "Runs on ",
    titleB: "your machine.",
    body: "No account, no API key. Free for everyone under Apache 2.0.",
    rewind: "REWIND TO THE START",
    work: "At work? Same licence, no trial and no seat count.",
    licence: "What your security team will ask",
    licenceUrl: "/docs/#companies",
    github: "Star memhole on GitHub",
  },
  rewind: "REWIND",
  modalClose: "esc ×",
};

export const Q1 = "the database we agreed on", Q2 = "the move";
export const Q3 = "what do we owe the Berlin customer?";

export const CAPTIONS = [
  { num: "01", title: "Watch your footer after each reply.", body: "When you see mem ✓, the reply is saved. You can close the tab, run /clear, or switch agents.", a: 0.245, b: 0.33 },
  { num: "02", title: "Ask in plain words.", body: "A plain search finds only the exact word. memhole searches by meaning, and word for word for error codes and names.", a: 0.335, b: 0.52 },
  { num: "03", title: "Exact words, with the date they were said.", body: "It never summarises or rewrites them. Click any card to read the session.", a: 0.575, b: 0.82 },
  { num: "04", title: "Catch the bug you already fixed.", body: "Error codes and names match word for word, so the old fix turns up when the error comes back.", a: 0.468, b: 0.58, abs: true },
  { num: "05", title: "Find the day it happened.", body: "Launch night, your first week, the last session before leave. Search for what was going on and read what was said.", a: 0.612, b: 0.7, abs: true },
  { num: "06", title: "See the work you keep repeating.", body: "It searches by meaning across every project, and can sort by date. Every release note you asked for, in order.", a: 0.73, b: 0.83, ch: "cal" },
  { num: "06 · REPEATS", title: "Ask it ten times. Save it once.", body: "When the same ask shows up in ten chats, memhole drafts it as a skill, a rule or a note. One click saves it.", a: 0.36, b: 0.97, ch: "R" },
  { num: "10 · COMING NEXT", title: "Write it once. The whole company knows.", body: "A note saved in sales reaches engineering, legal, support and design as soon as the machines sync. Nobody forwards it.", a: 0.04, b: 0.5, ch: "10" },
  { num: "10 · COMING NEXT", title: "Ask the company anything.", body: "The answer is built from what every team already said, oldest first, with the team and the day on each line.", a: 0.55, b: 1.4, ch: "10" },
  { num: "11 · COMING NEXT", title: "You decide who sees what.", body: "An admin opens each team's vault one person at a time. Add Ana to Design and she sees Design. Everyone else stays locked out.", a: 0.04, b: 1.4, ch: "11" },
  { num: "07", title: "Follow one file through every chat about it.", body: "Point Claude at a file, a ticket or a PR. It gets every turn that discussed it, oldest first.", a: 0.832, b: 0.886, ch: "file" },
  { num: "08", title: "Some chats stay yours.", body: "Mark a chat private and it stays out of normal search. Delete a turn from search and from its chat file with memhole rm.", a: 0.3, b: 0.87, ch: "8" },
  { num: "09", title: "One index for every machine you use.", body: "You run the server. Each machine keeps a full copy and searches it locally, and only text travels.", a: 0.1, b: 0.95, ch: "9" },
];

export const C_LIB = [
  { p: "acme-api", lines: [["u", "Why is the auth test flaky on CI?"], ["c", "It shares a token with the seed script."], ["t", "Edit test/auth.spec.ts"], ["c", "Gave it its own fixture. 50 runs, 50 passes."]] },
  { sk: "commit", p: "ledger-web", sha: "b7c2e0", msg: "docs: release notes for sprint 14", lines: [["u", "Write the release notes from this sprint's PRs."], ["t", "Bash git commit -m \"docs: release notes for sprint 14\""], ["c", "Committed. 14 PRs, grouped by area."]] },
  { sk: "msg", p: "tidepool", time: "10:32", t: "The 429s come from the payment API, not us.", reply: "Added a retry with backoff, three attempts at most.", lines: [["u", "The 429s come from the payment API, not us."], ["c", "Added a retry with backoff, three attempts at most."]] },
  { sk: "dec", p: "tidepool", time: "16:20", q: "Feature flags get deleted the week they ship.", lines: [["h", "Feature flags get deleted the week they ship."], ["c", "Noted. I'll point out any flag older than a week."]] },
  { p: "acme-api", lines: [["u", "ECONNRESET again on /sync."], ["t", "Read src/http/pool.ts"], ["c", "The pool reuses a socket the server already closed."]] },
  { sk: "pr", p: "tidepool", num: "#97", t: "Remove the beta flag and the code behind it", st: "MERGED", diff: "+3 −148", lines: [["u", "Kill the beta feature flag, it shipped."], ["t", "Bash gh pr create --title \"Remove the beta flag\""], ["c", "Opened #97. It removes the flag and the dead branch behind it."]] },
  { sk: "moment", p: "ledger-web", time: "19:40", q: "Last one for today. Commit what we have.", lines: [["u", "Last one for today. Commit what we have."], ["t", "Bash git commit -m \"wip: checkout totals\""], ["c", "Committed as wip. Tests pass except the two skipped ones."]] },
  { p: "ledger-web", lines: [["u", "CI fails on npm ci with a lockfile mismatch."], ["t", "Bash ls *lock*"], ["c", "Two lockfiles: package-lock.json and pnpm-lock.yaml."]] },
  { sk: "cal", p: "acme-api", ev: "4 sessions in ~/acme-api", lines: [["t", "4 sessions in ~/acme-api"], ["u", "Move the secrets to .env.local and out of git."]] },
  { p: "acme-api", lines: [["u", "Move the secrets to .env.local and out of git."], ["t", "Edit .gitignore"], ["c", "Moved, and rotated the key that leaked."]] },
  { sk: "msg", p: "ledger-web", time: "14:05", t: "Debounce the search input.", reply: "Done. It waits until you stop typing.", lines: [["u", "Debounce the search input."], ["t", "Edit src/Search.tsx"], ["c", "Done. It waits until you stop typing."]] },
  { sk: "dec", p: "acme-api", time: "11:48", q: "Never run migrations by hand in production.", lines: [["h", "Never run migrations by hand in production."], ["c", "Understood. They only run from the deploy script."]] },
  { p: "acme-api", lines: [["u", "Do we need a real database yet?"], ["c", "A JSON file breaks with two writers. SQLite or Postgres would both work."]] },
  { sk: "commit", p: "tidepool", sha: "f03a91", msg: "chore: stop sending 404s to Sentry", lines: [["u", "Sentry is too noisy, drop the 404s."], ["t", "Bash git commit -m \"chore: stop sending 404s to Sentry\""]] },
  { p: "acme-api", lines: [["u", "Migrations should run on startup."], ["t", "Edit src/db.ts"], ["c", "Migrations now run against the SQLite file."]] },
  { sk: "pr", p: "ledger-web", num: "#212", t: "Round once, at the total", st: "MERGED", diff: "+9 −4", lines: [["u", "Open a PR for the rounding fix."], ["t", "Bash gh pr create --title \"Round once, at the total\""], ["c", "Opened #212."]] },
  { p: "tidepool", lines: [["u", "Move the nightly cron to 03:00."], ["c", "Moved. It no longer overlaps the backups."]] },
  { p: "acme-api", lines: [["u", "Stop mocking the db in tests."], ["c", "Tests use a temp SQLite file now."]] },
];

export const HITS = {
  "2,1": { sk: "dec", p: "ledger-web", date: "18 AUG", time: "11:02", q: "Always pnpm in this repo. npm lockfiles break our CI.", lines: [["h", "Always pnpm in this repo. npm lockfiles break our CI."], ["c", "Deleted package-lock.json and added a preinstall check."]] },
  "4,1": { p: "acme-api", date: "12 JUN", lines: [["u", "Fixed it: the ECONNRESET came from the keep-alive pool. Cap it at 8 sockets."], ["c", "Capped at 8, plus a test that opens 20 requests at once."]] },
  "7,1": { sk: "dec", p: "acme-api", date: "4 MAR", time: "14:02", q: "Use SQLite for this project. Don't switch to Postgres without asking me.", lines: [["h", "Use SQLite for this project. Don't switch to Postgres without asking me."], ["c", "Understood. Staying on SQLite."]] },
};

export const CENTER = [["u", "Do we need Postgres for this?"], ["c", "Not yet. SQLite handles this load, and it's one file."], ["h", "Use SQLite for this project. Don't switch to Postgres without asking me."], ["c", "Understood. Staying on SQLite, with the file at ./data/app.db."], ["t", "Edit CLAUDE.md"]];

export const RELATED = [
  { sk: "msg", date: "27 FEB", time: "10:14", t: "Do we need a real database yet, or is a JSON file fine?", reply: "A JSON file breaks with two writers. SQLite or Postgres would both work.", lines: [["u", "Do we need a real database yet, or is a JSON file fine?"], ["c", "A JSON file breaks with two writers. SQLite or Postgres would both work."]] },
  { date: "19 MAR", lines: [["u", "Migrations should run on startup."], ["t", "Edit src/db.ts"], ["c", "Migrations now run against the SQLite file on startup."]] },
  { sk: "commit", date: "26 MAR", sha: "e92b17", msg: "test: use a temp SQLite file, stop mocking the db", lines: [["u", "Stop mocking the db in tests."], ["t", "Bash git commit -m \"test: use a temp SQLite file\""], ["c", "Tests use a temp SQLite file now."]] },
  { sk: "pr", date: "2 APR", num: "#188", t: "Add an index on orders.created_at", st: "MERGED", diff: "+12 −0", lines: [["u", "Add an index on orders.created_at."], ["t", "Edit migrations/004_index.sql"], ["c", "Index added. The planner uses it."]] },
  { date: "11 MAY", lines: [["u", "Back up the SQLite file every night."], ["t", "Edit scripts/backup.sh"], ["c", "Nightly copy to ./backups, seven kept."]] },
  { date: "20 OCT", lines: [["u", "What did we decide about the database?"], ["m", "memhole \"the database we agreed on\""], ["t", "4 Mar · acme-api · you"], ["c", "On 4 March you said to use SQLite and not to switch to Postgres without asking."]] },
  { title: "~/acme-api/src/db.ts", date: "", lines: [["k", "import Database from 'better-sqlite3'"], ["k", "export const db = new Database('./data/app.db')"], ["k", "db.pragma('journal_mode = WAL')"]] },
];

export const DECS = [
  ["acme-api", "11 FEB", "09:40", "Store dates in UTC. Convert them at the edge.", "Understood. The API returns UTC everywhere."],
  ["tidepool", "9 JUN", "15:12", "No new dependencies without telling me why.", "Noted. I'll explain any package before adding it."],
  ["acme-api", "2 MAY", "10:03", "Keep API v1 frozen until the mobile app ships.", "Got it. New fields go into v2 only."],
  ["ledger-web", "3 APR", "17:26", "Prices are integers, in cents.", "Switched the totals to integer cents."],
  ["tidepool", "30 JUL", "13:55", "Every migration ships with a down step.", "Added down steps to the four that lacked one."],
];

export const STAIR = [
  { date: "2 SEP", lines: [["u", "ECONNRESET on /export now. Same pool?"]] },
  { sk: "msg", date: "16 JUL", time: "11:20", t: "ECONNRESET on /webhooks. Is it the pool again?", lines: [["u", "ECONNRESET on /webhooks. Is it the pool again?"]] },
  { date: "12 JUN", hit: true, lines: [["h", "Fixed it: the ECONNRESET came from the keep-alive pool. Cap it at 8 sockets."], ["c", "Capped at 8, plus a test that opens 20 requests at once."]] },
  { date: "11 JUN", lines: [["u", "Is the keep-alive pool leaking sockets?"], ["t", "Read src/http/pool.ts"]] },
  { date: "9 JUN", lines: [["c", "It happens when the pool reuses a socket the server already closed."]] },
  { sk: "msg", date: "9 JUN", time: "17:02", t: "ECONNRESET again on /sync. Third time this week.", lines: [["u", "ECONNRESET again on /sync. Third time this week."]] },
  { title: "~/acme-api · npm test", date: "2 JUN", lines: [["e", "Error: read ECONNRESET"], ["k", "at TLSWrap.onStreamRead (node:internal/stream_base_commons:218:20)"], ["k", "POST /sync 502 after 30012ms"]] },
];

export const STX = [
  { sk: "pr", date: "12 JUN", num: "#214", t: "Cap the keep-alive pool at 8 sockets", st: "MERGED", diff: "+38 −6", dy: 270, lines: [["u", "Open a PR for the pool fix."], ["t", "Bash gh pr create --title \"Cap the keep-alive pool at 8 sockets\""], ["c", "Opened #214 with the 20-request test."]] },
  { sk: "commit", date: "12 JUN", sha: "c41e09", msg: "fix(http): cap keep-alive pool at 8", dy: -230, lines: [["t", "Bash git commit -m \"fix(http): cap keep-alive pool at 8\""]] },
];

export const LIFE = [
  { sk: "moment", p: "acme-api", date: "5 JAN", time: "09:12", q: "First day on this codebase. Where do I start?", line: 0, x: -1300, lines: [["u", "First day on this codebase. Where do I start?"], ["c", "Start with src/server.ts. Every route goes through it. Then the tests in test/api."]] },
  { sk: "moment", p: "ledger-web", date: "14 MAR", time: "02:14", q: "It's live. Going to sleep. Thank you.", line: 1, x: -870, lines: [["u", "It's live. Going to sleep. Thank you."], ["c", "The deploy is healthy and error rates are flat. Sleep well."]] },
  { sk: "msg", p: "tidepool", date: "28 APR", time: "16:41", t: "Wrap up by 5, I have daycare pickup.", reply: "Tests are green. Pushed at 16:52.", line: 0, x: -430, lines: [["u", "Wrap up by 5, I have daycare pickup."], ["c", "Tests are green. Pushed at 16:52."]] },
  { sk: "moment", p: "ledger-web", date: "18 MAY", time: "10:05", q: "It's my birthday. Small tasks only today.", line: 1, x: 0, lines: [["u", "It's my birthday. Small tasks only today."], ["c", "Happy birthday. Here are three small ones from the backlog."]] },
  { sk: "moment", p: "acme-api", date: "29 MAY", time: "18:05", q: "Last session before leave. Write down where everything is.", hit: true, line: 0, x: 430, lines: [["h", "Last session before leave. Write down where everything is."], ["t", "Write HANDOVER.md"], ["c", "Done. The billing migration is at step 4 of 6, the backfill."]] },
  { sk: "moment", p: "acme-api", date: "13 JUL", time: "09:30", q: "Back after six weeks. What changed while I was out?", line: 1, x: 870, lines: [["u", "Back after six weeks. What changed while I was out?"], ["m", "memhole \"before leave\" --sort recent"], ["c", "Your last session was 29 May. You stopped at step 4 of the billing migration, the backfill."]] },
  { sk: "moment", p: "tidepool", date: "21 AUG", time: "15:20", q: "Priya's last day. Write down how deploys work before she goes.", line: 0, x: 1300, lines: [["u", "Priya's last day. Write down how deploys work before she goes."], ["t", "Write docs/deploys.md"], ["c", "Wrote down the steps she walked through, including the manual DNS check."]] },
  { sk: "moment", p: "ledger-web", date: "9 SEP", time: "07:52", q: "Board demo at 10. Make the seed data look real.", line: 1, x: 1740, lines: [["u", "Board demo at 10. Make the seed data look real."], ["t", "Edit scripts/seed.ts"], ["c", "Seeded 40 customers with realistic names and order history."]] },
];

export const COL = [
  { sk: "msg", date: "2 APR", time: "15:11", t: "Totals are off by a cent on some carts.", lines: [["u", "Totals are off by a cent on some carts."]] },
  { date: "3 APR", lines: [["c", "Rounding happens per line at checkout.ts:127. Moved it to the total."]] },
  { sk: "commit", date: "3 APR", sha: "a1f3c9", msg: "fix: round once, at the total", lines: [["t", "git commit a1f3c9 fix: round once, at the total"]] },
  { sk: "msg", date: "21 MAY", time: "09:47", t: "Refund totals are off by a cent too.", lines: [["u", "Refund totals are off by a cent too."]] },
  { date: "22 MAY", lines: [["c", "Same rounding as April, in refunds.ts. Fixed it the same way."]] },
];

export const PRIV_CHAT = { p: "journal", title: "claude · ~/journal", tagA: "PRIVATE · HIDDEN FROM NORMAL SEARCH", tagB: "MEMHOLE RM · DELETED", lines: [["u", "Rough week. Can we talk through the move?"], ["c", "Of course. Take your time."], ["t", "memhole rm · 1 turn deleted"]] };

export const TESS = [
  { id: "lap", title: "laptop · ~/acme-api", date: "4 MAR", ch: "9", at: [0.12, 0.21], lines: [["u", "Use SQLite for this project."], ["c", "Understood. Staying on SQLite."]] },
  { id: "srv", title: "your server", date: "SYNC", ch: "9", at: [0.47, 0.53], lines: [["t", "1 turn from laptop"], ["t", "sent to desktop"]] },
  { id: "desk", title: "desktop · ~/acme-api", date: "TODAY", hit: true, ch: "9", at: [0.69, 0.75, 0.8, 0.86], lines: [["u", "What did we decide about the database?"], ["m", "memory_search \"database\""], ["h", "from laptop · 4 Mar · Use SQLite for this project."], ["c", "On 4 March you said to use SQLite."]] },
];

const HIT = "from Sales · Berlin customer needs EU hosting before they sign.";
export const CO = [
  { id: "src", title: "~/sales-notes/berlin.md", date: "SAVED", hit: true, ch: "10", at: [0.02], lines: [["h", "Berlin customer needs EU hosting before they sign."]] },
  { id: "eng", title: "claude · ~/platform", date: "JUST NOW", hit: true, ch: "10", at: [0.2], lines: [["h", HIT]] },
  { id: "leg", title: "claude · ~/contracts", date: "JUST NOW", hit: true, ch: "10", at: [0.27], lines: [["h", HIT]] },
  { id: "sup", title: "claude · ~/help-desk", date: "JUST NOW", hit: true, ch: "10", at: [0.34], lines: [["h", HIT]] },
  { id: "des", title: "claude · ~/brand-kit", date: "JUST NOW", hit: true, ch: "10", at: [0.41], lines: [["h", HIT]] },
  { id: "ans", title: "claude · whole company · oldest first", date: "FOUND", hit: true, ch: "10", at: [0.62, 0.68, 0.74, 0.8, 0.86], lines: [["c", "Four things, from four teams, oldest first:"], ["h", "SALES · TUE  EU hosting before they sign."], ["h", "ENGINEERING · WED  The region flag lands in release 3.2."], ["h", "LEGAL · THU  Data addendum drafted, waiting on their counsel."], ["h", "SUPPORT · FRI  Their admin asked twice about single sign-on."]] },
  { id: "ana", title: "memhole", date: "", ch: "10", at: [0.93], lines: [["t", "Ana left in June. Her chats and notes are still here."]] },
];

export const AC = [
  { id: "ace", title: "ENGINEERING VAULT", date: "", ch: "11", at: [0.1], hasTag: true, tagA: "LOCKED", tagB: "OPEN", lines: [["t", "214 chats · 38 notes"]] },
  { id: "acl", title: "LEGAL VAULT", date: "", ch: "11", at: [0.12], hasTag: true, tagA: "LOCKED", tagB: "OPEN", lines: [["t", "58 chats · 71 notes"]] },
  { id: "acs", title: "SUPPORT VAULT", date: "", ch: "11", at: [0.14], hasTag: true, tagA: "LOCKED", tagB: "OPEN", lines: [["t", "402 chats · 55 notes"]] },
  { id: "acd", title: "DESIGN VAULT", date: "", ch: "11", at: [0.16, 0.8], hasTag: true, tagA: "LOCKED", tagB: "OPEN", lines: [["t", "96 chats · 21 notes"], ["h", "Ana can see this vault."]] },
  { id: "adm", sk: "pill", t: "ADMIN · YOU", ch: "11", lines: [] },
  { id: "ana", sk: "pill", t: "ANA · NEW HIRE", ch: "11", lines: [] },
  { id: "stp", sk: "pill", t: "STOPS HERE", ch: "11", lines: [] },
];

export const PILL_TEXT = "Use SQLite for this project.";
export const NOTE_CHAT = n => [["u", "Write the release notes from this sprint's PRs."], ["t", "Bash gh pr list --state merged"], ["c", "Drafted notes for " + n + " PRs, grouped by area."]];
export const FILE_TITLE = "~/ledger-web/apps/web/checkout.ts";
export const FILE_LINES = [["k", "125  const lines = cart.items.map(toLine)"], ["k", "126  const subtotal = sum(lines.map(l => l.total))"], ["kh", "127  return round(subtotal + tax(subtotal))"]];
export const NOW_LINES = [["u", "Write the release notes from this sprint's PRs."], ["c", "Drafted notes for 10 PRs, grouped by area."], ["m", "mem: asked in 10 chats · workflow release-notes drafted"], ["t", "Save · View · No"], ["kh", "mem: saved release-notes to ~/.claude/skills"]];
