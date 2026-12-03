import { INJECTED, NOTIFICATION } from "./markers.mjs";

export type Kind = "conversation" | "injected" | "notification";

export function classify(text: string, isMeta?: boolean): Kind {
  if (isMeta === true) return "injected";
  for (const m of NOTIFICATION) if (text.startsWith(m)) return "notification";
  for (const m of INJECTED) if (text.startsWith(m)) return "injected";
  return "conversation";
}

export const LEGACY_SKILL_TITLES = [
  "# Update Config Skill",
  "# Claude in Chrome browser automation",
];

export const KIND_SQL = `CASE
  ${NOTIFICATION.map((m) => `WHEN instr(text, ${q(m)}) = 1 THEN 'notification'`).join("\n  ")}
  ${INJECTED.map((m) => `WHEN instr(text, ${q(m)}) = 1 THEN 'injected'`).join("\n  ")}
  ELSE 'conversation' END`;

function q(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}
