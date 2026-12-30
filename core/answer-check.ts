import type { SearchGate } from "./visibility.ts";
import type { DocRow, SqliteBackend } from "./backend.ts";
import { ftsQuery, OVERFETCH, POOL } from "./search.ts";
import { isInside } from "./names.mjs";

export type AnswerCheck = {
  draft: string; revision?: string; days?: { day: number; id: number }[];
  since?: string; until?: string; singleHistory?: boolean;
};

type Evidence = DocRow & { ts: string };
const oneScope = (rows: DocRow[], known: string[]) => rows.every((r) => r.agent === rows[0].agent && r.machine === rows[0].machine) &&
  known.some((p) => rows.every((r) => r.project === p || isInside(r.project, p)));
const months = "january february march april may june july august september october november december".split(" ");

function explicitDate(text: string, year: number, month: string, day: number) {
  const ordinal = "\\d{1,2}(?:st|nd|rd|th)?";
  const join = "(?:\\s*(?:,\\s*(?:and)?|and|to|through|[-–])\\s*)";
  const list = ordinal + "(?:" + join + ordinal + ")*";
  const dates = new RegExp("\\b(?:" + month + "\\s+(" + list + ")|(" + list + ")\\s+(?:of\\s+)?" + month +
    ")\\b(?!-day)(?:,?\\s+((?:19|20)\\d{2})\\b)?", "gi");
  for (const match of text.matchAll(dates)) {
    if (match[3] && Number(match[3]) !== year) continue;
    if ((match[1] ?? match[2]).match(/\d+/g)?.some(d => Number(d) === day)) return true;
  }
  return false;
}

function datedActivity(text: string, year: number, month: string, day: number) {
  const clauses = text.split(/(?<=[.!?;])\s+|\n/).filter(s => explicitDate(s, year, month, day));
  if (!clauses.length) return "date not explicit";
  const uncertain = /\b(plan(?:ned|ning)? to|hope to|will|might|scheduled|cancel\w*|postpon\w*|skipped|missed|didn.t|did not|never|flew to|flight|tickets? for|booked|registered for)\b/i;
  return clauses.every(s => uncertain.test(s)) ? "completion unclear" : null;
}

function calendar(query: string, days: NonNullable<AnswerCheck["days"]>, rows: Evidence[], until: string) {
  const words = new Set(query.toLowerCase().match(/[a-z]+/g));
  const named = months.filter(m => words.has(m) && (m !== "may" || /\b(in|during|of|for|this)\s+may\b/i.test(query)));
  const years = new Set(query.match(/\b(?:19|20)\d{2}\b/g));
  if (named.length !== 1 || years.size > 1 || /\b(each|every|since|before|until|last|next|previous|between|across|years?|ever)\b/i.test(query))
    return { skipped: "Specify one month and year for the proposed days." };
  const end = new Date(Date.parse(until) - 1);
  const month = months.indexOf(named[0]);
  const year = years.size ? Number([...years][0]) : end.getUTCFullYear() - Number(month > end.getUTCMonth());
  const start = Date.UTC(year, month);
  const supported = new Set<number>();
  const rejected = [];
  for (const { day, id } of days) {
    const row = rows.find(r => r.id === id);
    const date = Date.UTC(year, month, day);
    const invalid = !Number.isInteger(day) || day < 1 || new Date(date).getUTCMonth() !== month;
    const why = !row ? "missing source" : invalid ? "invalid day" :
      Date.parse(row.ts) < start ? "reported before month" :
      Date.parse(row.ts) < date ? "reported before event" :
      datedActivity(row.text, year, named[0], day);
    if (why) rejected.push({ day, id, why });
    else supported.add(day);
  }
  return { year, month: named[0], candidate_days: [...supported].sort((a, b) => a - b), distinct: supported.size, rejected,
    review: "Verify each date belongs to the completed activity. Exclude travel, plans and cancellations. Respect corrections." };
}

const current = /\b(current(?:ly)?|now|at present|at the moment)\b/i;
const correction = /\b(correction|corrected|mistake|actually|incorrect|wrong|revised|recount|typo|down from|up from|dropped|lost|fell|declined|replaced|decreased|reduced|no longer|meant to say)\b/i;
const exclude = /\b(need|goal|hope|expect|want|will|aim|target|might|if|wish|plan|would|could|should|gained|added|new|extra|more|remaining|not|used to|had|yesterday|formerly|last week)\b/i;
const numbers = /(?<![\d.,$£€-])\b(?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)\b(?![%,.]\d|%|[-+])/g;
const integer = (s: string) => Number(s.replaceAll(",", ""));
const topic = (text: string) => new Set((text.toLowerCase().match(/[a-z]+/g) ?? []).map(w => w.replace(/s$/, "")));

function report(row: Evidence, unit: string) {
  const reports = [];
  for (const s of row.text.split(/(?<=[.?!])\s+|[;\n]/)) {
    if (s.endsWith("?") || !current.test(s) || !/\b(I|my|we|our)\b/i.test(s) || !topic(s).has(unit)) continue;
    if (exclude.test(s) || /\d[.:/]\d/.test(s)) continue;
    const values = [...s.matchAll(numbers)];
    if (values.length !== 1) continue;
    const value = integer(values[0][0]);
    if (!Number.isSafeInteger(value)) continue;
    const rounded = /\b(roughly|close to|nearly|almost|approximately|around|about)\s*$/i.test(s.slice(0, values[0].index));
    reports.push({ id: row.id, value, rounded, date: row.ts.slice(0, 10), path: row.path, ts: row.ts });
  }
  return reports.length === 1 ? reports[0] : undefined;
}

function compatible(value: number, estimate: number) {
  const zeros = String(estimate).match(/0*$/)![0].length;
  return Math.abs(value - estimate) * 2 <= 10 ** zeros;
}

function counts(query: string, draft: string, rows: Evidence[], known: string[]) {
  const match = /^how many ([a-z -]+?) (?:do I|does my [a-z -]+?) (?:currently )?have\b/i.exec(query);
  if (!match || !current.test(query) || !/\b(conflict\w*|contradic\w*|inconsisten\w*|incompatible|different (?:accounts|people|users)|one consistent history|don.t fit)\b/i.test(draft)) return;
  const unit = [...topic(match[1])].at(-1);
  const terms = [...topic(query)].filter(t => !/^(how|many|do|doe|i|my|have|on|in|at|the|moment|present|currently|current|now)$/.test(t));
  if (!unit || terms.length < 2 || !oneScope(rows, known)) return;
  const related = rows.filter(r => {
    const tokens = topic(r.text);
    return terms.every(t => tokens.has(t));
  });
  if (related.some(r => correction.test(r.text))) return;
  const reports = related.flatMap(r => report(r, unit) ?? []);
  const pairs = reports.filter(r => r.rounded).flatMap(b => reports.filter(a =>
    !a.rounded && a.path !== b.path && a.ts !== b.ts && a.date === b.date && compatible(a.value, b.value)
  ).map(a => ({ a, b })));
  if (pairs.length !== 1) return;
  const { a, b } = pairs[0];
  const spoken = (draft.match(numbers) ?? []).map(integer);
  if (!spoken.includes(a.value) || !spoken.includes(b.value) || compatible(spoken[0], b.value)) return;
  const later = reports.filter(r => r.date > b.date && r.value === spoken[0]);
  if (later.length !== 1 || [a.path, b.path].includes(later[0].path)) return;
  const describe = ({ id, value, rounded, date }: typeof a) => ({ id, value, rounded, date });
  return { compatible: [describe(a), describe(b)], conflicting: describe(later[0]),
    review: "Show the dated pair alongside the separate report. Verify account and corrections before calling any value current." };
}

const advice = /\b(recommend\w*|suggest\w*|ideas|advice|tips)\b/i;
const goal = /\b(as (?:an? |someone (?:who|with) )|I(?: am|'m) (?:an? )?(?:aspiring|beginner|professional|new to|learning to|training (?:to|for))|my goal is to|I(?:'m| am) trying to (?:learn|improve|master|become)|I want to (?:master|become))\b/i;
const excluded = /\b(role.?play|pretend|imagine|fictional|hypothetical|suppose|example|write a|story about|no longer|used to|on behalf of|my (?:friend|colleague|client|partner|brother|sister|son|daughter)|gave up|cancel\w*|changed my mind|stopped|quit|instead|avoid|alternative[s]? to|apart from|without|not|never|anymore|unsubscrib\w*|no more|no access|can.t|don.t|won.t|wouldn.t|cannot|other than)\b/i;
const contains = (text: string, name: string) => new RegExp("(?<!\\w)" + name.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&") + "(?!\\w)", "i").test(text);

function dropped(query: string, draft: string, revision: string, rows: Evidence[]) {
  if (excluded.test(query) || excluded.test(revision) || /\b(unsafe|damage|allerg\w*|only|limit|but|wrong)\b/i.test(revision)) return;
  const named = draft.match(/(?<!\w)(?:[@#]\w+|[A-Z][a-z]*[A-Z0-9]\w*|[A-Z]\w+(?:[ -][A-Z]\w+)+)\b|["“][^"”\n]+["”]/g) ?? [];
  const found = new Set<string>();
  for (const token of new Set(named)) {
    const name = token.replace(/^["“]|["”]$/g, "");
    if (name.length < 3 || name.length > 100 || contains(query, name)) continue;
    const mentions = rows.filter(r => contains(r.text, name));
    if (!mentions.length || mentions.some(r => excluded.test(r.text))) continue;
    if (contains(revision, name)) return;
    found.add(name);
  }
  if (found.size) return { names: [...found].slice(0, 10), review: "Revision dropped user-mentioned names. Keep relevant examples unless superseded or unsuitable." };
}

function anchors(text: string) {
  const words = [];
  for (const m of text.matchAll(/(?<![\w-])[A-Z][A-Za-z0-9-]{2,}(?![\w-])/g)) {
    let i = m.index - 1;
    while (i >= 0 && /\s/.test(text[i])) i--;
    if (i >= 0 && !".?!:".includes(text[i])) words.push(m[0]);
  }
  return words;
}

function findGoal(query: string, draft: string, rows: Evidence[], lookup: (terms: string) => Evidence[]) {
  if (excluded.test(query) || excluded.test(draft) || rows.some(r => goal.test(r.text))) return;
  const known = new Set(rows.filter(r => advice.test(r.text) && !excluded.test(r.text)).flatMap(r => anchors(r.text)));
  const shared = [...new Set(anchors(draft).filter(t => known.has(t)))];
  if (!shared.length || shared.length > 8) return;
  const matches = lookup(shared.join(" ")).filter(r => shared.some(t => contains(r.text, t)));
  const targets = matches.filter(r => goal.test(r.text) && advice.test(r.text) && !excluded.test(r.text));
  if (targets.length !== 1) return;
  const target = targets[0];
  if (matches.some(r => r.ts >= target.ts && excluded.test(r.text))) return;
  return target;
}

export function checkAnswer(be: SqliteBackend, query: string, ids: number[], check: AnswerCheck,
  gate: SearchGate, since: string | undefined, until: string) {
  const read = (keys: number[]) => {
    const allowed = gate.visible(keys);
    return [...be.hydrateDocs(keys.filter(id => allowed.has(id)), true).values()].filter((r): r is Evidence =>
      r.source === "transcript" && r.role === "user" && !!r.ts && Number.isFinite(Date.parse(r.ts)) &&
      (!since || r.ts >= since) && r.ts < until);
  };
  const rows = read(ids), known = be.projects(gate);
  const first = rows[0];
  const lookup = (terms: string, start = since) => {
    if (!first || !oneScope(rows, known)) return [];
    const limit = POOL * OVERFETCH;
    const chunks = be.bm25(ftsQuery(terms), limit, {
      source: "transcript", projectKeys: [...new Set(rows.map(r => r.project))], agent: first.agent, since: start, until, gate,
    });
    if (chunks.length === limit) return [];
    return read([...new Set(be.chunkDocs(chunks).values())]).filter(r => oneScope([...rows, r], known));
  };
  const recommend = advice.test(query);
  const extra = recommend && check.singleHistory && rows.length === ids.length
    ? findGoal(query, check.draft, rows, lookup) : undefined;
  const results = rows.map(({ id, ts }) => ({ id, ts }));
  if (extra) results.push({ id: extra.id, ts: extra.ts });
  const dates = check.days ? calendar(query, check.days, rows, until)
    : /\b(how many|number of) days\b/i.test(query) ? { skipped: "Supply check.days with a source id for each completed day." } : undefined;
  const related: number[] = [];
  if (dates?.month && check.until && (!dates.distinct || dates.rejected.length)) {
    const day = new Date(Date.parse(until) - 1).toISOString().slice(0, 10) + "T00:00:00.000Z";
    const terms = [...topic(query)].filter(t => t.length > 3 && t !== dates.month && !/^(many|number|during|this|spend|spent)$/.test(t));
    for (const row of lookup(dates.month, since && since > day ? since : day)) {
      const tokens = topic(row.text);
      if (ids.includes(row.id) || !terms.some(t => tokens.has(t))) continue;
      related.push(row.id);
      results.push({ id: row.id, ts: row.ts });
      if (related.length === 5) break;
    }
  }
  return {
    results, not_found: ids.length - rows.length,
    calendar: dates,
    related: related.length ? { ids: related, review: "Zoom these additional reports from the cutoff day. Check history and activity before counting. Cite the verified ids and check again." } : undefined,
    counts: counts(query, check.draft, rows, known),
    dropped: recommend && check.revision !== undefined ? dropped(query, check.draft, check.revision, rows) : undefined,
    possible_goal: extra && { id: extra.id, review: "Use memory_zoom on this id. Check whether the user's earlier goal still fits the request." },
  };
}
