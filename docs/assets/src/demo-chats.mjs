import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const home = process.argv[2];
if (!home) throw new Error("usage: node demo-chats.mjs <home> [project]");
let n = 0;

function chat(cwd, sid, day, turns) {
  const dir = join(home, ".claude", "projects", cwd.replace(/[\\/:]/g, "-"));
  mkdirSync(dir, { recursive: true });
  const t0 = Date.parse(day + "T10:00:00Z");
  const lines = turns.map(([role, text], i) =>
    JSON.stringify({
      type: role, uuid: `u${++n}`, sessionId: sid, cwd, timestamp: new Date(t0 + i * 90000).toISOString(),
      message: { role, content: role === "assistant" ? [{ type: "text", text }] : text },
    }));
  writeFileSync(join(dir, sid + ".jsonl"), lines.join("\n") + "\n");
}

const api = process.argv[3] || "/home/dev/shop-api", web = api.replace(/[^\\/]+$/, "shop-web");
chat(api, "11111111-1111-4111-8111-111111111111", "2026-09-04", [
  ["user", "should we use postgres or sqlite for the order store? it's one box for now"],
  ["assistant", "For one box with modest writes, SQLite in WAL mode is simpler: no server to run, backups are one file copy. Postgres pays off once several app servers write at once."],
  ["user", "ok go with sqlite. don't switch to postgres without asking me first"],
  ["assistant", "Agreed. The order store uses SQLite in WAL mode, and I will ask before any move to Postgres."],
]);
chat(api, "22222222-2222-4222-8222-222222222222", "2026-09-19", [
  ["user", "payments webhook keeps failing with ECONNRESET under load"],
  ["assistant", "The provider closes idle sockets after 5 seconds, and our HTTP agent keeps them for 15, so a reused socket is already dead. Fix: set keepAliveTimeout to 4000 ms on the agent and retry once on ECONNRESET."],
  ["user", "that fixed it, 0 failures in the load test"],
]);
chat(api, "33333333-3333-4333-8333-333333333333", "2026-10-02", [
  ["user", "how long should the product cache live"],
  ["assistant", "Prices change at most once an hour, so a TTL of 10 minutes keeps stale prices short and still saves about 90% of the reads. Stock counts skip the cache entirely."],
  ["user", "10 minutes it is, and stock never cached"],
]);
chat(api, "44444444-4444-4444-8444-444444444444", "2026-11-18", [
  ["user", "the orders page takes 2 seconds to load"],
  ["assistant", "The query sorts every order by created_at with no index, so SQLite scans the whole table. An index on orders(created_at) lets it read the newest rows directly."],
  ["user", "added the index, page loads in 90 ms now"],
]);
chat(web, "77777777-7777-4777-8777-777777777777", "2026-10-20", [
  ["user", "the checkout button flickers on slow phones"],
  ["assistant", "The button re-renders when the cart total recalculates. Memoizing the total with useMemo keyed on the cart items stops the flicker."],
]);
const life = "/home/dev";
chat(life, "55555555-5555-4555-8555-555555555555", "2026-10-03", [
  ["user", "help me plan for the half marathon in january, I can run 8 km now"],
  ["assistant", "Twelve weeks works. Three easy runs a week plus one long run on Sundays, adding 1 km to the long run each week until it peaks at 18 km in week 10, then two lighter weeks before the race."],
  ["user", "ok lock it in. sundays are long run days"],
]);
chat(life, "66666666-6666-4666-8666-666666666666", "2026-03-08", [
  ["user", "my sister's birthday is next week, she's into ceramics. ideas?"],
  ["assistant", "A pottery wheel class for two, so you go together. Most studios run a two-hour Saturday session for beginners."],
  ["user", "booked the pottery class for saturday, she's going to love it"],
]);
mkdirSync(join(home, "mem"), { recursive: true });
writeFileSync(join(home, "mem", "deploy.md"), "# Deploy\n\nThe API deploys with `fly deploy` from main. Staging is shop-api-staging. Roll back with `fly releases rollback`.\n");
