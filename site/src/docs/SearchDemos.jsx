import { useEffect, useRef, useState } from 'react';
import { DOCS_SECTIONS } from '../data/docs';
import { useInView } from '../hooks/useInView';
import { useReducedMotion } from '../hooks/useReducedMotion';
import Chapter from './Chapter';
import { Term } from './Term';

const MEM = [
  { id: 4211, d: '4 Mar', iso: '2026-03-04', p: 'acme-api', ag: 'claude', who: 'you', t: "Use SQLite for this project. Don't switch to Postgres without asking me." },
  { id: 4475, d: '20 May', iso: '2026-05-20', p: 'acme-api', ag: 'claude', who: 'claude', t: 'The auth test is flaky because it shares a token with the seed script. Gave it its own fixture.' },
  { id: 4388, d: '2 May', iso: '2026-05-02', p: 'life', ag: 'claude', who: 'you', t: 'The landlord agreed to €1,450 if we sign for two years. It is in his email.' },
  { id: 4702, d: '29 May', iso: '2026-05-29', p: 'acme-api', ag: 'claude', who: 'you', t: 'Last session before leave. Write down where everything is.' },
  { id: 4920, d: '3 Jun', iso: '2026-06-03', p: 'tidepool', ag: 'codex', who: 'codex', t: 'The 429s come from the payment API, not us. Added a retry with backoff, three attempts at most.' },
  { id: 5120, d: '12 Jun', iso: '2026-06-12', p: 'acme-api', ag: 'claude', who: 'you', t: 'Fixed it: the ECONNRESET came from the keep-alive pool. Cap it at 8 sockets.' },
  { id: 6033, d: '18 Aug', iso: '2026-08-18', p: 'acme-api', ag: 'codex', who: 'you', t: 'Always pnpm in this repo. npm lockfiles break our CI.' },
  { id: 5302, d: '21 Aug', iso: '2026-08-21', p: 'tidepool', ag: 'claude', who: 'you', t: "Priya's last day. Write down how deploys work before she goes." },
  { id: 6120, d: '2 Sep', iso: '2026-09-02', p: 'acme-api', ag: 'codex', who: 'codex', t: 'Codex rollout files are JSONL: one event per line, newest file last.' },
  { id: 5544, d: '18 Sep', iso: '2026-09-18', p: 'ledger-web', ag: 'claude', who: 'you', t: "Write the release notes from this sprint's PRs." },
  { id: 106781, d: '14 Oct', iso: '2026-10-14', p: 'memory-search', ag: 'claude', who: 'claude', t: 'The blank terminal window came from the renderer starting before the font loaded. It waits for the font now.' },
  { id: 3907, d: '9 Jan', iso: '2026-01-09', p: 'life', ag: 'claude', who: 'you', t: 'My sister is gluten-free now, and she hates cilantro. Remember for dinners.' },
];
const ZOOM = [
  ['you', 'The terminal window opens blank about one time in five.'],
  ['claude', 'The renderer starts before the font has loaded, so the first frame has nothing to draw.'],
  ['claude', 'The blank terminal window came from the renderer starting before the font loaded. It waits for the font now.', true],
  ['you', 'Opened it twenty times. No blank window.'],
  ['claude', 'Committed: wait for the font before the first frame.'],
];
const SYN = {
  database: ['sqlite', 'postgres'], db: ['sqlite', 'postgres'], sql: ['sqlite', 'postgres'], agree: ['said'], agreed: ['said'],
  package: ['pnpm', 'npm'], manager: ['pnpm', 'npm'], lockfile: ['pnpm', 'lockfiles'], rent: ['landlord', '€1,450'], lease: ['landlord', 'years'],
  landlord: ['€1,450'], money: ['€1,450'], deploy: ['econnreset', 'keep-alive', 'deploys'], fail: ['econnreset', '429s', 'flaky'],
  failing: ['econnreset', '429s', 'flaky'], error: ['econnreset', '429s'], crash: ['econnreset'], network: ['econnreset', 'keep-alive', 'sockets'],
  timeout: ['econnreset', '429s'], diet: ['gluten-free', 'cilantro'], food: ['gluten-free', 'cilantro', 'dinners'], dinner: ['dinners', 'gluten-free'],
  allergy: ['gluten-free'], flaky: ['fixture', 'token'], test: ['fixture', 'flaky'], ci: ['lockfiles', 'flaky'], changelog: ['release', 'notes'],
  screen: ['window', 'blank', 'renderer'], font: ['renderer'], rollout: ['jsonl'], format: ['jsonl', 'event'], retry: ['backoff'], rate: ['429s'],
  limit: ['429s'], vacation: ['leave'], handover: ['write', 'deploys'], fix: ['fixed', 'fixture'],
};
const STOP = new Set('a an and are as at be but by did do does for from had has have how i if in is it me my of on or our so that the this to was we were what when where which who why will with you your agree agreed decide decided'.split(' '));
const WORD = /[a-z0-9€][a-z0-9€,.'-]*[a-z0-9]|[a-z0-9€]/g;
const toks = (s) => s.toLowerCase().match(WORD) || [];
const stem = (w) => (w.length > 4 ? w.replace(/'s$/, '').replace(/(ing|ed|es|s)$/, '') : w);
const synOf = (t) => SYN[t] || SYN[stem(t)] || [];

function searchMem(q, f = {}) {
  const qt = [...new Set(toks(q).filter((t) => !STOP.has(t)))];
  const ex = new Set(qt.map(stem)), syn = new Set(qt.flatMap(synOf));
  let hits = MEM.map((m) => {
    const ws = toks(m.t), has = new Set([...ws, ...ws.map(stem)]);
    let e = 0, s = 0;
    qt.forEach((t) => {
      if (has.has(stem(t)) || has.has(t)) e++;
      else if (synOf(t).some((x) => has.has(x) || has.has(stem(x)))) s++;
    });
    return { m, e, s, score: e * 2 + s * 1.6 };
  }).filter((h) => h.score > 0);
  if (f.agent) hits = hits.filter((h) => h.m.ag === 'codex');
  hits.sort((a, b) => (f.recent ? b.m.iso.localeCompare(a.m.iso) : b.score - a.score || b.m.iso.localeCompare(a.m.iso)));
  return { hits, ex, syn };
}

function Marked({ t, ex, syn }) {
  const out = [];
  let last = 0;
  t.replace(/[A-Za-z0-9€][A-Za-z0-9€,.'-]*[A-Za-z0-9]|[A-Za-z0-9€]/g, (wd, i) => {
    if (i > last) out.push(t.slice(last, i));
    const lw = wd.toLowerCase(), st = stem(lw), e = ex.has(st) || ex.has(lw), s = !e && (syn.has(lw) || syn.has(st));
    out.push(e || s ? <span key={i} className={e ? 'x-same' : 'x-near'}>{wd}</span> : wd);
    last = i + wd.length;
    return wd;
  });
  if (last < t.length) out.push(t.slice(last));
  return out;
}

const FLAGS = [{ id: 'k', t: '--k 5' }, { id: 'agent', t: '--agent codex' }, { id: 'recent', t: '--sort recent' }, { id: 'json', t: '--json' }];
const NOFLAGS = { k: false, agent: false, recent: false, json: false };
const RUNS = [
  { q: 'how did we fix the blank terminal window', f: { k: true } },
  { zoom: true },
  { q: 'rollout format', f: { agent: true, recent: true } },
  { keepQ: true, f: { json: true } },
];

const asJson = (h) => JSON.stringify({ id: h.m.id, source: 'transcript', agent: h.m.ag, project: h.m.p, role: h.m.who === 'you' ? 'user' : 'assistant', ts: h.m.iso, text: h.m.t });

export function PlaygroundChapter({ c, query }) {
  const [flags, setFlags] = useState(NOFLAGS);
  const [zoom, setZoom] = useState(false);
  const [run, setRun] = useState(0);
  const bump = () => setRun((r) => r + 1);
  const examples = c.blocks.find((b) => b.examples).examples;
  const go = (i) => {
    const x = RUNS[i];
    if (x.q !== undefined) query.setQ(x.q);
    if (!x.zoom) setFlags((f) => ({ ...NOFLAGS, ...(x.keepQ ? f : {}), ...x.f }));
    setZoom(!!x.zoom);
    bump();
  };
  const { hits: all, ex, syn } = searchMem(query.q, flags);
  const hits = all.slice(0, flags.k ? 5 : 8);

  const list = (
    <div style={{ marginTop: 26 }}>
      <div className="d-label">EXAMPLES · CLICK ONE TO RUN IT</div>
      <div className="x-cmds" style={{ marginTop: 8 }}>
        {examples.map((x, i) => (
          <button key={x.cmd} type="button" onClick={() => go(i)}>
            <span><span style={{ color: 'var(--acc)' }}>$ </span>{x.cmd}{x.note ? <span style={{ color: 'var(--mut)' }}>{`  # ${x.note}`}</span> : null}</span>
          </button>
        ))}
      </div>
    </div>
  );
  const aside = (
    <Term title="memhole · sample memories" right={<span style={{ color: 'var(--hot)' }}>{zoom ? '1 HIT IN FULL' : `${hits.length} ${hits.length === 1 ? 'HIT' : 'HITS'}`}</span>} bodyStyle={{ minHeight: 440, maxHeight: 600, overflowY: 'auto' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '0 8px' }}>
        <span style={{ color: 'var(--hot)' }}>$</span>
        {zoom ? <span style={{ overflowWrap: 'anywhere' }}>memhole zoom 106781 --before 2 --after 2</span> : (
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            memhole "<input
              className="x-q-in" value={query.q} aria-label="Search the sample memories" spellCheck="false" autoComplete="off"
              style={{ width: `${Math.max(3, query.q.length + 1)}ch` }} onChange={(e) => { query.setQ(e.target.value); setZoom(false); bump(); }}
            />"<span style={{ color: 'var(--peach)' }}>{FLAGS.filter((f) => flags[f.id]).map((f) => ` ${f.t}`).join('')}</span>
          </span>
        )}
      </div>
      <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {FLAGS.map((f) => (
          <button key={f.id} type="button" className="x-flag" aria-pressed={flags[f.id]} onClick={() => { setFlags((s) => ({ ...s, [f.id]: !s[f.id] })); setZoom(false); bump(); }}>{f.t}</button>
        ))}
      </div>
      <div className="x-head">
        {zoom ? '#106781 · 14 Oct · ~/memory-search · 2 before · 2 after'
          : hits.length ? `${hits.length} of ${MEM.length} sample memories · ${flags.recent ? 'newest first' : 'best match first'}` : 'No hits in the sample. Try sqlite, deploys, rent or pnpm.'}
      </div>
      <div key={run} style={{ animation: 'rise .35s ease both' }}>
        {zoom ? ZOOM.map(([who, t, hit]) => (
          <div key={t} className={hit ? 'x-zoom x-zhit' : 'x-zoom'}><span style={{ color: 'var(--dim)' }}>{who} · </span>{t}</div>
        )) : flags.json ? (
          <div style={{ marginTop: 10, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{`[\n${hits.map((h) => `  ${asJson(h)}`).join(',\n')}${hits.length ? '\n' : ''}]`}</div>
        ) : hits.map((h) => (
          <div key={h.m.id} style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px', fontSize: 11.5, color: 'var(--dim)' }}>
              <span style={{ color: 'var(--hot)' }}>#{h.m.id}</span><span>{h.m.d} · ~/{h.m.p} · {h.m.ag}</span>
              <span style={{ color: h.e ? 'var(--peach)' : 'var(--dim)' }}>{h.e && h.s ? 'same words + meaning' : h.e ? 'same words' : 'same meaning'}</span>
            </div>
            <div style={{ marginTop: 2, textWrap: 'pretty' }}><span style={{ color: 'var(--dim)' }}>{h.m.who} · </span><Marked t={h.m.t} ex={ex} syn={syn} /></div>
          </div>
        ))}
      </div>
    </Term>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} slots={{ examples: list }} />;
}

const cut = (t) => (t.length > 46 ? `${t.slice(0, 44)}…` : t);
const STAGES = [600, 2600, 3900];

export function RetrievalChapter({ c, query }) {
  const reduced = useReducedMotion();
  const [ref, seen] = useInView({ threshold: 0.3 });
  const [stage, setStage] = useState(0);
  const [run, setRun] = useState(0);
  const timers = useRef([]);
  const play = () => {
    timers.current.forEach(clearTimeout);
    setRun((r) => r + 1);
    if (reduced) return setStage(3);
    setStage(0);
    timers.current = STAGES.map((ms, i) => setTimeout(() => setStage(i + 1), ms));
  };
  useEffect(() => { if (seen) play(); return () => timers.current.forEach(clearTimeout); }, [seen]);

  const { hits } = searchMem(query.q);
  const lane = (name, pick, by) => {
    const rows = hits.filter(pick).sort(by).slice(0, 4);
    return (
      <div style={{ minWidth: 0 }}>
        <div className="x-lane">{name}</div>
        {rows.length ? rows.map((h, i) => (
          <div key={`${run}-${h.m.id}`} className="x-lane-row" style={{ animation: `rise .4s ${(i * 0.22).toFixed(2)}s ease both` }}>{h.m.d} · {cut(h.m.t)}</div>
        )) : <div className="x-lane-row" style={{ color: '#6A665F' }}>nothing</div>}
      </div>
    );
  };
  const extra = (
    <div style={{ marginTop: 22, fontFamily: 'var(--mono)', fontSize: 12.5, color: 'var(--mut)' }}>
      The query is the one from <a href="#memhole" style={{ color: 'var(--fg)', textDecoration: 'underline', textUnderlineOffset: 3 }}>{String(DOCS_SECTIONS.findIndex((x) => x.id === 'memhole')).padStart(2, '0')}</a>. Change it there.
    </div>
  );
  const aside = (
    <div ref={ref}>
      <Term title="how a search runs" right={<button type="button" className="t-btn" onClick={play}>REPLAY</button>} bodyStyle={{ minHeight: 360 }}>
        <div><span style={{ color: 'var(--hot)' }}>› </span>{query.q || '…'}</div>
        {stage >= 1 ? (
          <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 14 }}>
            {lane('SAME MEANING', (h) => h.s > 0, (a, b) => b.s - a.s)}
            {lane('SAME WORDS', (h) => h.e > 0, (a, b) => b.e - a.e)}
          </div>
        ) : null}
        {stage >= 2 ? (
          <div key={run}>
            <div style={{ margin: '18px 0 4px', color: 'var(--dim)', animation: 'rise .4s ease both' }}>── a small model puts the best hits on top ──</div>
            {hits.slice(0, 3).map((h, i) => (
              <div key={h.m.id} className={i ? 'x-top' : 'x-top x-first'} style={{ animation: `rise .45s ${(i * 0.25).toFixed(2)}s ease both` }}>
                <span style={{ color: 'var(--hot)' }}>{i + 1}</span>
                <span style={{ minWidth: 0 }}><span style={{ fontSize: 11.5, color: 'var(--dim)' }}>{h.m.d} · ~/{h.m.p}</span><span style={{ display: 'block', textWrap: 'pretty' }}>{h.m.t}</span></span>
              </div>
            ))}
            {hits.length ? null : <div style={{ marginTop: 8, color: 'var(--dim)' }}>no hits for this query</div>}
          </div>
        ) : null}
        <div style={{ marginTop: 14, fontSize: 11, letterSpacing: '0.12em', color: 'var(--hot)', opacity: stage >= 3 ? 1 : 0, transition: 'opacity .5s' }}>WORD FOR WORD · NO AI REWRITES THEM</div>
      </Term>
    </div>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} slots={{ link: extra }} />;
}

export const FIRST_QUERY = 'database we agreed on';

export const SEARCH_CHAPTERS = { memhole: PlaygroundChapter, retrieval: RetrievalChapter };
