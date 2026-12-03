export type MarkList = "hidden" | "private.turns" | "private.sessions" | "private.projects";

export class Model {
  made = new Set<string>();
  removed = new Set<string>();
  indexOnly = new Set<string>();
  attempted = new Set<string>();
  dropped = new Set<string>();
  notes = new Map<string, Set<string>>();
  retired = new Set<string>();
  private marks = new Map<string, Map<string, { add: boolean; at: number }>>();

  make(hash: string) { this.made.add(hash); }
  remove(hash: string, indexOnly = false) { this.removed.add(hash); if (indexOnly) this.indexOnly.add(hash); }
  drop(hash: string) { this.dropped.add(hash); }
  setNotes(machine: string, hashes: string[]) { this.notes.set(machine, new Set(hashes)); }
  retire(machine: string) { this.retired.add(machine); }
  mark(list: MarkList, value: string, add: boolean, at: number) {
    const m = this.marks.get(list) ?? new Map();
    const last = m.get(value);
    if (last && at === last.at) throw new Error(`two marks of ${list} ${value} at ${at}: every action must take its own millisecond`);
    if (!last || at > last.at) m.set(value, { add, at });
    this.marks.set(list, m);
  }
  forget(list: MarkList, value: string) { this.marks.get(list)?.delete(value); }
  unremove(hash: string) { this.removed.delete(hash); this.indexOnly.delete(hash); }
  survive(list: MarkList, value: string, add: boolean) {
    const m = this.marks.get(list) ?? new Map();
    m.set(value, { add, at: m.get(value)?.at ?? 0 });
    this.marks.set(list, m);
  }
  values(list: MarkList): string[] { return [...(this.marks.get(list)?.keys() ?? [])]; }
  marked(list: MarkList): string[] {
    return [...(this.marks.get(list) ?? [])].filter(([, v]) => v.add).map(([k]) => k).sort();
  }
  expectedChats(): string[] {
    return [...this.made].filter((h) => !this.removed.has(h) && !this.attempted.has(h) && !this.dropped.has(h)).sort();
  }
}
