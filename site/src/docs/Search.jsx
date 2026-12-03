import { useEffect, useMemo, useRef, useState } from 'react';
import { CHAPTERS, DOCS_SECTIONS, INDEX_KEYS, SETTINGS, TOOLS } from '../data/docs';

const titleOf = (id) => DOCS_SECTIONS.find((s) => s.id === id).title;
const plain = (s) => s.replace(/`/g, '');

function buildIndex() {
  const I = DOCS_SECTIONS.map((s, i) => ({ t: s.title, sub: `Chapter ${String(i).padStart(2, '0')}`, kind: 'CHAPTER', id: s.id }));
  TOOLS.forEach((t, i) => I.push({ t: t.n, sub: t.d, kind: 'TOOL', id: 'tools', tool: i }));
  SETTINGS.forEach((s) => I.push({ t: s.key, sub: s.what, kind: 'SETTING', id: 'settings-ref', set: s.key }));
  INDEX_KEYS.forEach((k) => I.push({ t: k.key, sub: k.what, kind: 'CONFIG KEY', id: 'configuration' }));
  CHAPTERS.forEach(({ id, blocks }) => blocks.forEach((b) => {
    (b.code || b.examples || []).forEach((c) => {
      const cmd = typeof c === 'string' ? c : c.cmd;
      I.push({ t: cmd, sub: (typeof c === 'string' ? '' : c.note) || titleOf(id), kind: 'COMMAND', id });
    });
    if (b.p) I.push({ t: titleOf(id), sub: plain(b.p), kind: 'TEXT', id });
    (b.list || []).forEach((x) => I.push({ t: titleOf(id), sub: plain(x), kind: 'TEXT', id }));
  }));
  return I;
}

function find(I, query) {
  const q = query.trim().toLowerCase();
  if (!q) return I.filter((r) => r.kind === 'CHAPTER').slice(1);
  const seen = new Set();
  return I.map((r) => {
    const t = r.t.toLowerCase();
    return { r, sc: t.startsWith(q) ? 3 : t.includes(q) ? 2 : r.sub.toLowerCase().includes(q) ? 1 : 0 };
  })
    .filter((x) => x.sc)
    .sort((a, b) => b.sc - a.sc)
    .map((x) => x.r)
    .filter((r) => !seen.has(r.t + '|' + r.sub) && seen.add(r.t + '|' + r.sub))
    .slice(0, 8);
}

export default function Search({ onGo, onClose }) {
  const index = useMemo(buildIndex, []);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef(null);
  const hits = find(index, q);
  useEffect(() => { input.current?.focus(); }, []);

  const onKey = (e) => {
    if (e.key === 'Escape') onClose();
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length) {
      e.preventDefault();
      setSel((s) => (s + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length);
    } else if (e.key === 'Enter' && hits[sel]) {
      e.preventDefault();
      onGo(hits[sel]);
    }
  };

  return (
    <div className="s-veil" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Search the docs" style={{ width: 'min(620px,100%)', color: 'var(--text)' }} onClick={(e) => e.stopPropagation()}>
        <div className="s-box">
          <span className="mono" style={{ fontSize: 16, color: '#B8480D' }}>›</span>
          <input
            ref={input} value={q} placeholder="Search the docs" spellCheck="false" autoComplete="off" aria-label="Search the docs"
            onChange={(e) => { setQ(e.target.value); setSel(0); }} onKeyDown={onKey}
          />
          <span className="mono" style={{ flex: 'none', fontSize: 10.5, letterSpacing: '0.12em', color: '#5F5B55' }}>
            {hits.length} {hits.length === 1 ? 'HIT' : 'HITS'}
          </span>
        </div>
        <div className="s-list">
          {hits.map((r, i) => (
            <a
              key={r.kind + r.t + r.sub} href={`#${r.id}`} className="s-hit"
              style={{ background: i === sel ? 'rgba(255,143,63,0.12)' : 'transparent' }}
              onMouseEnter={() => setSel(i)} onClick={(e) => { e.preventDefault(); onGo(r); }}
            >
              <span className="mono" style={{ fontSize: 13.5, overflowWrap: 'anywhere' }}>{r.t}</span>
              <span className="mono" style={{ fontSize: 10, letterSpacing: '0.14em', color: 'var(--hot)' }}>{r.kind}</span>
              <span style={{ gridColumn: '1 / -1', fontSize: 13, lineHeight: 1.45, color: '#A8A49C', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.sub}</span>
            </a>
          ))}
          {!hits.length ? <div className="mono" style={{ padding: 16, fontSize: 12.5, color: 'var(--dim)' }}>Nothing matches. Try setup, sync or repeats.</div> : null}
          <div className="mono" style={{ padding: '9px 16px', fontSize: 10.5, letterSpacing: '0.1em', color: 'var(--dim)' }}>↑↓ MOVE · ↵ OPEN · ESC CLOSE</div>
        </div>
      </div>
    </div>
  );
}
