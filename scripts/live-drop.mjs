import { readFileSync } from "node:fs";
import { liveDropDir, liveDropDone, liveDropMatch, readLiveDrop } from "../core/live-drop.mjs";

const [chat, verb] = process.argv.slice(2);
const dir = liveDropDir();
const said = JSON.parse(readFileSync(0, "utf8") || "{}");
if (verb === "done") {
  liveDropDone(dir, chat, said.events);
  process.exit(0);
}
if (verb !== "match") {
  process.stdout.write(JSON.stringify({ error: "usage: live-drop <sessionId> match|done" }));
  process.exit(2);
}
const drop = readLiveDrop(dir, chat);
if (!drop) {
  process.stdout.write(JSON.stringify({ texts: [], calls: [], events: [] }));
  process.exit(0);
}
process.stdout.write(JSON.stringify({ ...liveDropMatch(drop, Array.isArray(said.texts) ? said.texts : [], Array.isArray(said.ids) ? said.ids : []), events: drop.events }));
