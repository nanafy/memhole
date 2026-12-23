import { settingNumber } from "./settings.ts";

export const DEEP_K = 20;
export const NORMAL_K = 8;
export const SENTENCE_K = 30;

export function depthK(depth: string | undefined, k: number | undefined, sentences = false): number {
  return k ?? (depth === "normal" ? settingNumber("normalResults", NORMAL_K) : settingNumber("deepResults", sentences ? SENTENCE_K : DEEP_K));
}

export const DEEP_DIRECTIVE =
  "This is ONE pass, NOT the answer. RETRIEVE FIRST, JUDGE LAST: collect every candidate the question could mean, " +
  "and decide which ones fit only when you hold them all. Then go on:\n" +
  "(1) Search each new name, event or object you just read as its own short query.\n" +
  "(2) memory_zoom a hit that lists several things before you search again.\n" +
  "(3) Call memory_timeline with several short queries for how something changed, or for mentions this search buried.\n" +
  "(4) With a file, command or app in hand, search source='tool'; for a PDF, source='document'.\n" +
  "Stop when a search adds nothing new. Never answer after a single search.";

export function deepResponse<T>(results: T[], note?: string): { depth: "deep"; keep_going: string; results: T[] } {
  return { depth: "deep", keep_going: note ? `${note}\n${DEEP_DIRECTIVE}` : DEEP_DIRECTIVE, results };
}

export const SINCE_TOP_K = 5;

const DAY = 86_400_000;

export function sinceTopNote(today: Date, topTs: string, count: number, until?: string): string {
  const day = today.toISOString().slice(0, 10);
  const top = topTs.slice(0, 10);
  const age = Math.max(0, Math.floor((today.getTime() - Date.parse(topTs)) / DAY));
  const head = `Today is ${day}. Your top hit is from ${top}, ${age} day${age === 1 ? "" : "s"} ago.`;
  const stop = until === undefined ? "" : ` This search left out every turn from ${until} on, so a later change would not show here.`;
  if (count === 0) return `${head} This search found no later turn on this topic.${stop}`;
  return `${head}${stop} These ${count} hit${count === 1 ? "" : "s"} on the same topic came after it, newest first; ` +
    "in_results means the hit is already in results above. Read them with the results as a chain of decisions " +
    "in date order, and reason from that chain what is true now: what was decided, what a later turn changed, " +
    "and what still holds. The newest hit is not the truth because it is newest: a later turn can be a guess, a " +
    "question, a proposal that was declined, a change that was undone, or an agent repeating an old fact. Weigh who " +
    "said it and whether it was done or confirmed, then answer from the current state.";
}
