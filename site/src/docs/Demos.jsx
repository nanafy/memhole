import { useState } from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';
import Chapter, { Cmds, CopyBtn } from './Chapter';
import { Seg } from './Controls';
import { Line, Term, TYPE_MS } from './Term';

function Rising({ lines, run, from = 0, step = 0.1 }) {
  return lines.map((l, i) => (
    <div key={`${run}-${i}`} style={{ animation: `rise .45s ${(from + i * step).toFixed(2)}s ease both` }}><Line l={l} /></div>
  ));
}

const ASKS = [
  { k: 'dim', s: '2 SEP · CHAT 8' }, { k: 'u', s: "Write the release notes from this sprint's PRs." },
  { k: 'dim', s: '16 SEP · CHAT 9' }, { k: 'u', s: 'release notes again, from the merged PRs' },
  { k: 'dim', s: '30 SEP · CHAT 10' }, { k: 'u', s: 'can you do the release notes for this sprint' },
];
const BAND = 'mem: asked in 10 chats: "can you do the release notes for this sprint" · workflow release-notes drafted';
const FILE = '~/.claude/skills/release-notes/SKILL.md';
const DRAFT = [
  { k: 'dim', s: '---' }, { k: 'dim', s: 'name: release-notes' }, { k: 'dim', s: 'description: "Write the release notes from the sprint\'s merged PRs"' }, { k: 'dim', s: '---' },
  { k: 'a', s: '1. List the PRs merged since the last tag' },
  { k: 'a', s: '2. One line per PR, grouped by feature' },
  { k: 'a', s: '3. Breaking changes first' },
];
const ANSWER = {
  save: { k: 'ok', s: `mem: saved release-notes to ${FILE}` },
  no: { k: 'dim', s: 'mem: dropped the draft release-notes' },
};

export function RepeatsChapter({ c }) {
  const [said, setSaid] = useState(null);
  const [run, setRun] = useState(0);
  const press = (verb) => { setSaid(verb); setRun((r) => r + 1); };
  const open = said === null || said === 'view';
  const btn = (verb, label, dim) => (
    <button type="button" className={`x-ans${dim ? ' x-dim' : ''}`} onClick={() => press(verb)} disabled={!open}>{label}</button>
  );
  const aside = (
    <div className="x-recall">
      <Term title="claude · ~/ledger-web" right={<span style={{ color: 'var(--hot)' }}>{open ? 'OFFER' : said === 'save' ? 'SAVED' : 'DROPPED'}</span>} bodyStyle={{ minHeight: 230 }}>
        <Rising lines={ASKS} run={0} step={0.18} />
        {open ? (
          <div className="x-band">{btn('save', 'Save')}{btn('view', 'View')}{btn('no', 'No', true)}<span>{BAND}</span></div>
        ) : (
          <div style={{ marginTop: 12 }}><Rising lines={[ANSWER[said]]} run={run} /></div>
        )}
        {!open ? <button type="button" className="x-again" onClick={() => press(null)}>show the offer again</button> : null}
      </Term>
      <Term className={`t-win x-earlier${said === 'view' || said === 'save' ? ' x-shown' : ''}`} title={FILE} right={<span style={{ color: 'var(--hot)' }}>{said === 'save' ? 'SAVED' : 'DRAFT'}</span>}>
        <Rising lines={DRAFT} run={run} step={0.08} />
      </Term>
    </div>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} />;
}

const CHATS = [
  { id: 4211, p: '~/acme-api', t: 'Use SQLite for this project.' },
  { id: 4212, p: '~/acme-api', t: 'Got it. Staying on SQLite.' },
  { id: 4388, p: '~/life', t: 'The landlord agreed to €1,450.' },
  { id: 7001, p: '~/journal', t: 'Notes from a hard week.' },
  { id: 7002, p: '~/journal', t: 'Thinking about the move.' },
];
const EFFECT = [{ ids: [4211, 4212], st: 'rm' }, { ids: [4211], st: 'hide' }, { ids: [4211], st: 'priv' }, { ids: [7001, 7002], st: 'priv' }];

export function PrivacyChapter({ c }) {
  const cmds = c.blocks.find((b) => b.code).code;
  const [pick, setPick] = useState(-1);
  const [run, setRun] = useState(0);
  const [mode, setMode] = useState(false);
  const reduced = useReducedMotion();
  const cmd = cmds[pick], fx = EFFECT[pick];
  const hit = (r) => !!fx && fx.ids.includes(r.id);
  const typeS = cmd && !reduced ? (cmd.cmd.length * TYPE_MS) / 1000 : 0;
  const out = cmd ? [...(fx.st === 'rm' ? ['asks first · y'] : []), `# ${cmd.note}`] : ['pick a command'];
  const seen = CHATS.filter((r) => !hit(r) || (fx.st === 'priv' && mode)).length;

  const list = (
    <div className="x-cmds">
      {cmds.map((x, i) => (
        <button key={x.cmd} type="button" aria-pressed={i === pick} onClick={() => { setPick(i); setRun((n) => n + 1); }}>
          <span><span style={{ color: 'var(--acc)' }}>{i === pick ? '›' : '$'} </span>{x.cmd}</span>
          <span style={{ color: 'var(--mut)' }}># {x.note}</span>
        </button>
      ))}
    </div>
  );
  const right = <>
    <button type="button" className="t-btn" onClick={() => setPick(-1)}>UNDO</button>
    <button type="button" className="t-btn" aria-pressed={mode} onClick={() => setMode((m) => !m)} style={{ color: mode ? 'var(--hot)' : undefined }}>PRIVATE MODE {mode ? 'ON' : 'OFF'}</button>
  </>;
  const aside = (
    <Term title="terminal" right={right} bodyStyle={{ minHeight: 360 }}>
      <div key={run}>
        {cmd ? <Line l={{ k: 'cmd', s: cmd.cmd }} typing={!reduced} caret /> : <Line l={{ k: 'cmd', s: '' }} typing caret />}
        {out.map((s, i) => <div key={s} style={{ paddingLeft: 24, color: 'var(--dim)', animation: cmd ? `rise .35s ${(typeS + 0.15 + i * 0.2).toFixed(2)}s ease both` : 'none' }}>{s}</div>)}
      </div>
      <div style={{ margin: '14px 0 6px', color: 'var(--dim)' }}>── what search can see ──</div>
      {CHATS.map((r) => {
        const st = hit(r) ? fx.st : '';
        const tag = st === 'rm' ? 'deleted' : st === 'hide' ? 'kept, but never shown' : st === 'priv' ? `private · ${mode ? 'shown' : 'only shown'} in private mode` : '';
        return (
          <div key={r.id} className="x-chat" style={{ opacity: st === 'rm' ? 0.32 : st === 'hide' || (st === 'priv' && !mode) ? 0.5 : 1 }}>
            <span style={{ color: 'var(--hot)' }}>#{r.id}</span>
            <span style={{ minWidth: 0 }}>
              <span style={{ color: 'var(--dim)' }}>{r.p} · </span>
              <span style={{ textDecoration: st === 'rm' ? 'line-through' : 'none', filter: st === 'priv' && !mode ? 'blur(4px)' : 'none', transition: 'filter .4s' }}>{r.t}</span>
              {tag ? <span style={{ display: 'block', fontSize: 11, letterSpacing: '0.06em', color: st === 'priv' && mode ? 'var(--hot)' : 'var(--dim)' }}>{tag}</span> : null}
            </span>
          </div>
        );
      })}
      <div style={{ marginTop: 12, color: 'var(--peach)' }}>{seen} of {CHATS.length} chats show up in {mode ? 'private mode' : 'normal search'}</div>
    </Term>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} slots={{ code: <>{list}<CopyBtn lines={cmds} /></> }} />;
}

const FILES = [
  { n: 'standups.md', x: '17%', y: '16%' },
  { n: 'lease.pdf', pdf: true, x: '83%', y: '14%' },
  { n: 'ideas.txt', x: '15%', y: '80%' },
  { n: 'recipes.md', x: '85%', y: '78%' },
];

export function NotesChapter({ c }) {
  const [dropped, setDropped] = useState([]);
  const aside = (
    <div>
      <div className="x-well">
        <i className="x-glow" /><i className="x-ring" /><i className="x-hole" />
        <span className="x-well-l">~/mem</span>
        {FILES.map((f, i) => {
          const d = dropped.includes(i);
          return (
            <button
              key={f.n} type="button" aria-label={`Drop ${f.n} in ~/mem`} disabled={d}
              onClick={() => setDropped((ds) => [...ds, i])}
              className="x-file" style={{ left: d ? '50%' : f.x, top: d ? '46%' : f.y, opacity: d ? 0 : 1, transform: d ? 'translate(-50%,-50%) scale(0.05) rotate(220deg)' : 'translate(-50%,-50%)', animationDelay: `${i * 0.6}s` }}
            ><i />{f.n}</button>
          );
        })}
      </div>
      <Term title="terminal" right={<button type="button" className="t-btn" onClick={() => setDropped([])}>RESET</button>} style={{ marginTop: 8 }}>
        <Line l={{ k: 'cmd', s: 'memhole folders' }} />
        {['~/notes/vault', '~/mem'].map((s) => <div key={s} style={{ paddingLeft: 24, color: 'var(--dim)' }}>{s}</div>)}
        {dropped.map((i) => (
          <div key={i} style={{ paddingLeft: 24, animation: 'rise .4s .7s ease both' }}>
            <span style={{ color: 'var(--hot)' }}>✓ </span>{FILES[i].n}{FILES[i].pdf ? ' · search it with source document' : ' · searchable'}
          </div>
        ))}
        {dropped.length ? null : <div style={{ paddingLeft: 24, color: 'var(--dim)' }}>click a file to drop it in ~/mem</div>}
      </Term>
    </div>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} />;
}

const SECRETS = [
  ['DATABASE_URL=', 'postgres://app@localhost/acme', ''],
  ['ANTHROPIC_API_KEY=', 'sk-ant-api03-Xq7…f2AA', 'anthropic-api-key'],
  ['GITHUB_TOKEN=', 'ghp_7kDq…f2Lm', 'github-pat'],
];
const SAVED = [
  { t: 'Read src/db.ts', age: 12, tool: true },
  { t: 'Bash npm test', age: 95, tool: true },
  { t: 'Read README.md', age: 240, tool: true },
  { t: 'Bash git log', age: 410, tool: true },
  { t: 'chat · ~/acme-api', age: 500 },
  { t: 'note · vault/standups.md', age: 700 },
];
const KEEP = ['forever', 365, 180, 90, 30];

export function ToolOutputChapter({ c }) {
  const [redact, setRedact] = useState(false);
  const [keep, setKeep] = useState('forever');
  const controls = (
    <div className="x-segs">
      <Seg label="redactSecrets" values={[false, true]} value={redact} pick={setRedact} />
      <Seg label="keepToolDays" values={KEEP} value={keep} pick={setKeep} />
    </div>
  );
  const aside = (
    <Term title="tool output · saved" right={<span>~/acme-api</span>} bodyStyle={{ minHeight: 330 }}>
      <div style={{ color: 'var(--dim)' }}>⎿ Bash · cat .env.local · new tool output</div>
      {SECRETS.map(([k, v, rule]) => (
        <div key={k} style={{ paddingLeft: 24, overflowWrap: 'anywhere' }}>
          <span style={{ color: 'var(--dim)' }}>{k}</span>
          <span style={{ color: redact && rule ? 'var(--hot)' : 'var(--text)', transition: 'color .3s' }}>{redact && rule ? `[REDACTED:${rule}]` : v}</span>
        </div>
      ))}
      <div style={{ margin: '14px 0 6px', color: 'var(--dim)' }}>── keepToolDays {keep === 'forever' ? '"forever"' : keep} ──</div>
      {SAVED.map((r) => {
        const gone = r.tool && keep !== 'forever' && r.age > keep;
        return (
          <div key={r.t} className="x-saved" style={{ opacity: gone ? 0.4 : 1 }}>
            <span style={{ color: 'var(--dim)' }}>{r.age} days</span>
            <span style={{ textDecoration: gone ? 'line-through' : 'none', overflowWrap: 'anywhere' }}>{r.t}</span>
            <span style={{ color: gone ? 'var(--dim)' : r.tool ? 'var(--text)' : 'var(--peach)' }}>{!r.tool ? 'never deleted' : gone ? 'deleted' : 'kept'}</span>
          </div>
        );
      })}
    </Term>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} slots={{ controls }} />;
}

export const DEMO_CHAPTERS = { repeats: RepeatsChapter, privacy: PrivacyChapter, notes: NotesChapter, 'tool-output': ToolOutputChapter };
