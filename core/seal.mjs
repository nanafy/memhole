import { readFileSync } from "node:fs";
import { readUserConfigOrNull } from "./user-config.mjs";
import { sealedSessions } from "./forget-list.mjs";

const SEALED = "This chat is forgotten and sealed. Type /clear to keep working.";

try {
  const hook = JSON.parse(readFileSync(0, "utf8") || "{}");
  const config = readUserConfigOrNull();
  if (config !== null && typeof hook.session_id === "string" && sealedSessions(config).includes(hook.session_id)) {
    if (hook.hook_event_name === "PostToolUse") process.stdout.write(JSON.stringify({ continue: false, stopReason: SEALED }));
    else if (hook.hook_event_name === "UserPromptSubmit")
      process.stdout.write(JSON.stringify({ decision: "block", reason: SEALED, hookSpecificOutput: { hookEventName: "UserPromptSubmit", suppressOriginalPrompt: true } }));
  }
} catch {
}
process.exit(0);
