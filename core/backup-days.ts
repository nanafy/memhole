import { existsSync } from "node:fs";

export const BACKUP_DAYS = 7;
const two = (n: number) => String(n).padStart(2, "0");
export const dayAt = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const firstDay = (now: number) => { const d = new Date(now); d.setDate(d.getDate() - (BACKUP_DAYS - 1)); return dayAt(d.getTime()); };
export const dayOf = (content: unknown) => { const day = (content as { day?: unknown } | null)?.day; return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null; };
export const keptInBackups = (index: string) => (existsSync(index + ".backup-folder") ? `The backups of this index can keep the removed text for ${BACKUP_DAYS} days, and longer while no newer backups take their place. memhole restore from <folder> --at <day> restores that day's newest whole backup.` : "");
export const withKept = (text: string, index: string) => { const kept = /^(Nothing |No part )/.test(text) ? "" : keptInBackups(index); return kept ? `${text}\n${kept}` : text; };
