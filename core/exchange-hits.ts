import { scanIdentifiers } from "./about.ts";
import type { DocRow, SqliteBackend } from "./backend.ts";
import { gather } from "./excerpt.ts";
import type { ExchangeMessage, RankedExchange, Ranking } from "./exchanges.ts";
import { WINDOW, sentenceSpans } from "./sentences.ts";
import { settingNumber } from "./settings.ts";

export type Turn = [id: number, role: string, text: string, ts?: string];
export type HitExchange = { place?: number; ts: string | null; match?: number; turns: Turn[]; identifiers?: string[] };
export type ChatHit = {
  source: string; agent: string; project: string; path: string; session?: string; machine?: string; subagent?: string;
  exchanges: HitExchange[];
};
export type Label = (row: DocRow) => Omit<ChatHit, "exchanges" | "source" | "agent" | "project" | "path"> & { role: string };

const lines = (place: number, mine: boolean) => mine ? Math.max(4, 9 - 1.2 * place) : Math.max(2, 60 / 2 ** place);
const PER_MESSAGE = 4, PER_ASIDE = 3, IDENTIFIERS = 4;
const HOLDS_IT = 0.3, OWN = 0.2;
const LATER = 20;
const SAYS_IT = 0.3;

export const nearness = (m: ExchangeMessage, mine = false): number => m.near + HOLDS_IT * m.words + (mine && m.own ? OWN : 0);

export function chatHits(be: SqliteBackend, found: RankedExchange[], { words, mine }: Pick<Ranking, "words" | "mine">, label: Label, later = false): ChatHit[] {
  const line = settingNumber("snippetChars", WINDOW) / 4;
  const picked = found.map((x, i) => {
    const all = x.messages(), place = later ? LATER : i, room = lines(place, mine), best = [...all].sort((a, b) => nearness(b, mine) - nearness(a, mine)).slice(0, Math.floor(room / (mine ? PER_ASIDE : PER_MESSAGE)) || 1);
    const asked = all[0].opens ? all[0] : undefined, ended = mine ? undefined : all.filter((m) => !m.opens).at(-1);
    return { x, place, best, room: room * line, shown: all.filter((m) => best.includes(m) || m === asked || m === ended) };
  });
  const shown = picked.flatMap((p) => p.shown), rows = be.hydrateDocs(shown.map((m) => m.id)), passages = be.chunkTexts(shown.flatMap((m) => m.passages.map((p) => p.chunk)));
  const parts = [...words].filter(([, w]) => w > 0).map(([term, w]) => { const word = term.replace(/[" ]/g, ""); return { word, w, start: /^\p{L}{7,}$/u.test(word) ? word.slice(0, 6) : "" }; }), sum = parts.reduce((s, p) => s + p.w, 0) || 1;
  const share = (text: string) => { const low = text.toLowerCase(); return parts.reduce((s, { word, w, start }) => s + (low.includes(word) ? w : start && low.includes(start) ? w / 2 : 0), 0) / sum; };
  const cut = (m: ExchangeMessage, text: string, width: number): string => {
    if (text.length <= width) return text;
    const ranked = m.passages.flatMap(({ chunk, near, sentences }) => {
      const passage = passages.get(chunk) ?? "", at = passage ? text.indexOf(passage) : -1;
      return at < 0 ? [] : sentenceSpans(passage).map(([a, b], i) => ({ span: [at + a, at + b] as [number, number], score: (sentences[i] ?? near) + SAYS_IT * share(passage.slice(a, b)) }));
    }).sort((a, b) => b.score - a.score);
    return ranked.length ? gather(text, ranked.map((r) => r.span), width) : `${text.slice(0, width)}…`;
  };
  const chats = new Map<string, ChatHit & { order: number[] }>();
  for (let { x, place, best, room, shown } of picked) {
    const here = shown.filter((m) => rows.has(m.id));
    if (!here.length) continue;
    const texts = new Map<number, string>(), nearest = here.filter((m) => best.includes(m)).sort((a, b) => rows.get(a.id)!.text.length - rows.get(b.id)!.text.length);
    nearest.forEach((m, i) => { const text = cut(m, rows.get(m.id)!.text, Math.round(room / (nearest.length - i))); texts.set(m.id, text); room -= text.length; });
    for (const m of here) if (!texts.has(m.id)) texts.set(m.id, cut(m, rows.get(m.id)!.text, line));
    const first = rows.get(here[0].id)!, { role: _, ...labels } = label(first), seen = new Set(scanIdentifiers([...texts.values()].join("\n"), Infinity));
    const unseen = [...new Set(best.flatMap((m) => scanIdentifiers(rows.get(m.id)?.text ?? "")))].filter((i) => !seen.has(i)).slice(0, IDENTIFIERS);
    const turns = here.map((m): Turn => { const row = rows.get(m.id)!, turn: Turn = [m.id, label(row).role, texts.get(m.id)!]; if (row.ts && row.ts.slice(0, 10) !== first.ts?.slice(0, 10)) turn.push(row.ts); return turn; });
    const match = best.find((m) => texts.has(m.id))?.id, longest = turns.reduce((a, b) => (b[2].length > a[2].length ? b : a))[0];
    const chat = JSON.stringify([x.chat, first.project, first.agent, first.machine]), hit = chats.get(chat) ?? { source: first.source, agent: first.agent, project: first.project, path: first.path, ...labels, exchanges: [], order: [] };
    const i = hit.order.filter((e) => e < x.exchange).length;
    hit.order.splice(i, 0, x.exchange);
    hit.exchanges.splice(i, 0, { ...(later ? {} : { place: place + 1 }), ts: first.ts, ...(match !== undefined && match !== longest ? { match } : {}), turns, ...(unseen.length ? { identifiers: unseen } : {}) });
    chats.set(chat, hit);
  }
  return [...chats.values()].map(({ order: _, ...hit }) => hit);
}
