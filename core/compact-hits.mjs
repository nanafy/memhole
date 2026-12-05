import { readFileSync } from "node:fs";
import { removedKeys } from "./checkpoint-facts.mjs";
import { droppedSearches, render } from "./compact-list.mjs";

function main() {
  const j = JSON.parse(readFileSync(0, "utf8"));
  if (j.source !== "compact" || !j.transcript_path) return;
  const rows = [];
  for (const line of readFileSync(j.transcript_path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch {  }
  }
  const context = render(droppedSearches(rows, removedKeys()));
  if (!context) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }));
}

try { main(); } catch {  }
