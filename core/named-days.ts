const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const NTH = "(?:st|nd|rd|th)?", DAYS = `(\\d{1,2})${NTH}\\b(?: ?(?:-|–|to|and|or|&) ?(\\d{1,2})${NTH}\\b)?`, YEAR = "(?:,? *(?:of )?(20\\d\\d)\\b)?";
const WITHIN = "(?:in|during|early|late|mid|(?:end|start|beginning|middle|rest) of)[ -]";
type Found = { year?: string; month: string; days?: (string | undefined)[] };
const FORMS: [RegExp, (m: RegExpMatchArray) => Found][] = [
  [/\b(20\d\d)-(\d\d)-(\d\d)\b/g, (m) => ({ year: m[1], month: m[2], days: [m[3]] })],
  [new RegExp(`\\b${MONTH} ${DAYS}${YEAR}`, "gi"), (m) => ({ year: m[4], month: m[1], days: [m[2], m[3]] })],
  [new RegExp(`\\b${DAYS} (?:of )?${MONTH}${YEAR}`, "gi"), (m) => ({ year: m[4], month: m[3], days: [m[1], m[2]] })],
  [new RegExp(`\\b${WITHIN}${MONTH}(?!\\.?,? *(?:of )?\\d)`, "gi"), (m) => ({ month: m[1] })],
  [new RegExp(`(?<!\\d${NTH}(?: of)? )\\b${MONTH},? (?:of )?(20\\d\\d)\\b`, "gi"), (m) => ({ month: m[1], year: m[2] })],
];
const OPEN_ENDED = new RegExp(`\\b(?:since|after|until|till|before|by)\\s+(?:the\\s+)?(?:${WITHIN})?$`, "i");
const DAY_MS = 86_400_000, LONGEST = 100 * DAY_MS;

export function namedDays(query: string, now: number): { since: string; until: string } | null {
  const thisYear = new Date(now).getUTCFullYear();
  const years = [...new Set(query.match(/\b20\d\d\b/g))].map(Number).filter((y) => y <= thisYear && y > thisYear - 10);
  const elsewhere = /\blast year\b/i.test(query) ? thisYear - 1 : /\bthis year\b/i.test(query) ? thisYear : years.length === 1 ? years[0] : undefined;
  const dates: { at: number; own: boolean; year: number; start: (y: number) => number; end: (y: number) => number }[] = [];
  for (const [form, read] of FORMS) for (const m of query.matchAll(form)) {
    const { year, month: name, days = [] } = read(m), before = query.slice(0, m.index);
    if (OPEN_ENDED.test(before)) return null;
    if (/^ma(?:y|r|rch)$/.test(name) && days.length && !year && !/\d(?:st|nd|rd|th)\b| of /.test(m[0]) && !/\b(?:on|from|to|between)\s+$/i.test(before)) continue;
    const month = /^\d/.test(name) ? +name - 1 : MONTHS.indexOf(name.slice(0, 3).toLowerCase()), named = days.flatMap((d) => d ? [+d] : []);
    if (month < 0 || month > 11 || named.some((d) => d < 1 || d > 31)) continue;
    const first = Math.min(...named, 31), last = Math.max(...named, 0), start = (y: number) => Date.UTC(y, month, named.length ? first : 1);
    dates.push({ at: m.index, own: !!year, year: year ? +year : elsewhere ?? (start(thisYear) > now + DAY_MS ? thisYear - 1 : thisYear),
      start, end: (y) => named.length ? Date.UTC(y, month, last + 1) : Date.UTC(y, month + 1, 1) });
  }
  dates.sort((a, b) => a.at - b.at).forEach((d, i) => {
    const p = dates[i - 1];
    if (p && d.start(d.year) < p.start(p.year)) { if (!p.own) p.year--; else if (!d.own) d.year++; }
  });
  const from = Math.min(...dates.map((d) => d.start(d.year))), to = Math.max(...dates.map((d) => d.end(d.year)));
  if (!dates.length || to - from > LONGEST) return null;
  return { since: new Date(from - DAY_MS / 2).toISOString(), until: new Date(to + 1.5 * DAY_MS).toISOString() };
}
