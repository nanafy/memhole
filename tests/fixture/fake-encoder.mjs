export const EMBED_DIM = 768;

const tokenize = (s) => s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

function h32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function fakeEmbed(text) {
  const v = new Float32Array(EMBED_DIM);
  for (const tok of tokenize(text)) {
    const hh = h32(tok);
    v[hh % EMBED_DIM] += hh & 1 ? 1 : -1;
  }
  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < EMBED_DIM; i++) v[i] /= norm;
  return v;
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < EMBED_DIM; i++) s += a[i] * b[i]; return s; };

export const fakeEncoder = {
  async embedQuery(q) { return fakeEmbed(q); },
  async embedDocs(docs) { return docs.map(fakeEmbed); },
  async rerank(query, docs) {
    const qv = fakeEmbed(query);
    return docs.map((d, i) => ({ i, s: dot(qv, fakeEmbed(d)) })).sort((a, b) => b.s - a.s).map((r) => r.i);
  },
};
