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

export const typedMidTurn = (ev) => {
  const a = ev.type === "attachment" && ev.attachment?.type === "queued_command" ? ev.attachment : null;
  return a?.origin?.kind === "human" || (a && !a.origin && a.commandMode === "prompt" && ev.entrypoint === "cli") ? messageText({ content: a.prompt }) : null;
};

export const MID_TURN = "typed while working";

const REFUSED = /^The user doesn't want to proceed with this tool use\.[^\n]*the user said:\n([\s\S]+)/;

export const saidInCall = (ev) => {
  const b = ev.type === "user" && Array.isArray(ev.message?.content) ? ev.message.content.find((x) => x?.type === "tool_result" && typeof x.tool_use_id === "string") : null;
  if (!b) return null;
  const box = Array.isArray(ev.toolUseResult?.questions) ? ev.toolUseResult : null;
  const plan = ev.toolUseResult?.isAgent === false ? ev.toolUseResult.plan : null;
  if (typeof plan === "string" && plan.trim()) return { id: b.tool_use_id, role: "assistant", text: `[Plan the user approved]\n${plan.trim()}` };
  const given = Object.entries(box?.answers ?? {}).filter(([, a]) => typeof a === "string" && a.trim());
  if (given.length) return { id: b.tool_use_id, role: "user", text: given.map(([q, a]) => `[Claude asked] ${q}\n[The user answered] ${a}${box.annotations?.[q]?.notes ? ` (${box.annotations[q].notes})` : ""}`).join("\n\n") };
  const said = REFUSED.exec(messageText(b))?.[1].replace(/\n\nNote: The user's next message[\s\S]*$/, "").trim();
  return said ? { id: b.tool_use_id, role: "user", text: `[The user refused a step and said] ${said}` } : null;
};

export const IN_CALL = "said in a call";
