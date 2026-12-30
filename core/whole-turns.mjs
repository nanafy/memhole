const turnsOf = ({ ts, turns }) => turns.map(([id, role, text, own]) => ({ id, role, text, ts: own ?? ts }));

export function shownMessages(reply) {
  const hits = Array.isArray(reply) ? reply : reply?.conversations ?? reply?.results;
  return Array.isArray(hits) ? hits.flatMap((h) => (h?.exchanges ? h.exchanges.flatMap(turnsOf) : h?.turns ? turnsOf(h) : h?.id != null ? [h] : [])) : [];
}

/** @param {{ match?: number, turns: any[] }} x */
export const nearestTurn = ({ match, turns }) => match ?? turns.reduce((a, b) => (b[2].length > a[2].length ? b : a))[0];

export function bestFirst(reply) {
  const hits = Array.isArray(reply) ? reply : reply?.results;
  if (reply?.whole || !Array.isArray(hits)) return shownMessages(reply).reverse();
  const nearest = (x) => { const id = nearestTurn(x); return turnsOf(x).find((t) => t.id === id); };
  return hits.flatMap((h, i) => h?.exchanges ? h.exchanges.map((x) => ({ place: x.place, message: { ...nearest(x), project: h.project } })) : shownMessages([h]).map((message) => ({ place: i + 1, message })))
    .sort((a, b) => a.place - b.place).map((x) => x.message);
}
