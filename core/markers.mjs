export const INJECTED = [
  "Base directory for this skill:",
  "<command-message>",
  "<command-name>",
  "<local-command-caveat>",
  "<local-command-stdout>",
  "<bash-stdout>",
  "This session is being continued from a previous conversation",
  "<artifact-content-authored-by-others/>",
  "# AGENTS.md instructions",
  "<environment_context>",
  "<user_shell_command>",
  "<turn_aborted>",
  "<recommended_plugins>",
  "<external_",
  "<codex_internal_context",
  "<goal_context>",
  "<hook_prompt",
  "<skill>",
  "<skills_instructions>",
  "Warning: apply_patch was requested via ",
  "Warning: Your account was flagged for potentially high-risk cyber activity",
  "Warning: The maximum number of unified exec processes you can keep open is",
];

export const NOTIFICATION = ["<task-notification>", "<subagent_notification>"];

export const isHarnessText = (text) =>
  NOTIFICATION.some((m) => text.startsWith(m)) || INJECTED.some((m) => text.startsWith(m));

export function messageText(msg) {
  const c = msg?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    return c
      .filter((b) => b && b.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join("\n");
  }
  return "";
}
