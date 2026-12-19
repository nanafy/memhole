import { useEffect, useRef, useState } from 'react';
import { SETUP_DEMO, TOOLS } from '../data/docs';
import { NAMES } from '../data/site';
import { useInView } from '../hooks/useInView';
import { useReducedMotion } from '../hooks/useReducedMotion';
import Chapter from './Chapter';
import { Line, Term, TYPE_MS } from './Term';

const QS = [];
let DONE = '';
SETUP_DEMO.forEach((l) => {
  if (l.k === 'q') QS.push({ q: l.s, opts: [] });
  else if (l.k === 'o') { const i = l.s.indexOf(': '); QS[QS.length - 1].opts.push({ key: l.s.slice(0, i), s: l.s.slice(i + 2) }); }
  else { QS[QS.length - 1].prompt = l.s; QS[QS.length - 1].def = l.a; }
});
if (!QS[QS.length - 1].prompt) DONE = QS.pop().q;
const TYPED = { none: 'none', apps: 'apps', all: 'all', no: 'no', yes: 'yes', forever: 'forever', days: '180', auto: 'auto', on: 'on', off: 'off', keep: '', add: '~/notes/vault' };
QS.forEach((q, i) => {
  q.choices = i === 0
    ? [...q.opts, ...['claude,codex', 'claude', 'codex'].map((v) => ({ key: v, s: '', val: v }))]
    : q.opts.map((o) => (o.key in TYPED ? { ...o, val: TYPED[o.key] } : o));
});
const KEY_OF = ['agents', 'tools', 'redactSecrets', 'keepToolDays', 'gpu', 'folders', 'folders'];

function config(a) {
  const folders = [...(a[5] === 'yes' ? ['~/mem'] : []), ...(a[6] ? [a[6]] : [])];
  return [
    ['agents', a[0] === undefined || a[0] === 'claude,codex' ? '"all"' : `["${a[0]}"]`],
    ['tools', { apps: '["mcp__*"]', all: '["*"]' }[a[1]] || '[]'],
    ['redactSecrets', a[2] === 'yes' ? 'true' : 'false'],
    ['keepToolDays', a[3] === undefined || a[3] === 'forever' ? '"forever"' : a[3]],
    ['gpu', `"${a[4] ?? 'auto'}"`],
    ['gpuAbove', '3000'],
    ['folders', folders.length ? `[${folders.map((f) => `"${f}"`).join(', ')}]` : '[]'],
  ];
}

const FRESH = { step: 0, ans: [], typing: '', auto: true, flash: '' };

export function SetupChapter({ c }) {
  const reduced = useReducedMotion();
  const [ref, seen] = useInView({ threshold: 0.3 });
  const [su, setSu] = useState({ ...FRESH, auto: false });
  const timers = useRef([]);
  const later = (fn, ms) => timers.current.push(setTimeout(fn, ms));
  const stop = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const done = su.step >= QS.length;

  const start = () => {
    stop();
    if (reduced) return setSu({ ...FRESH, step: QS.length, ans: QS.map((q) => q.def), auto: false });
    setSu(FRESH);
    later(() => setSu((s) => (s.auto && s.step === 0 && s.typing === '' ? { ...s, go: QS[0].def } : s)), 2600);
  };
  const pick = (val, manual) => setSu((s) => (s.typing !== '' || s.go !== undefined || s.step >= QS.length ? s : { ...s, go: val, auto: manual ? false : s.auto }));
  useEffect(() => {
    if (su.go === undefined) return;
    const val = su.go, qi = su.step;
    setSu((s) => ({ ...s, go: undefined, typing: val || '⏎' }));
    later(() => {
      setSu((s) => {
        const ans = s.ans.slice(); ans[qi] = val;
        return { ...s, step: qi + 1, ans, typing: '', flash: KEY_OF[qi] };
      });
      later(() => setSu((s) => ({ ...s, flash: '' })), 1100);
      later(() => setSu((s) => (s.auto && s.step < QS.length && s.typing === '' ? { ...s, go: QS[s.step].def } : s)), 2400);
    }, (val || ' ').length * TYPE_MS + 700);
  }, [su.go]);
  useEffect(() => { if (seen) start(); return stop; }, [seen]);

  const lines = [];
  QS.forEach((q, i) => {
    if (i > su.step) return;
    const cur = i === su.step;
    lines.push(<div key={`q${i}`} className="x-q" style={{ color: cur ? 'var(--text)' : 'var(--dim)' }}>{q.q}</div>);
    if (cur) {
      q.choices.forEach((o) => {
        if (o.val === undefined) lines.push(<div key={`i${i}${o.key}`} className="x-info">{o.key}: {o.s}</div>);
        else {
          const def = o.val === q.def;
          lines.push(
            <button key={`o${i}${o.key}`} type="button" className={`x-opt${def ? ' x-def' : ''}`} onClick={() => pick(o.val, true)}>
              <span className="x-key">{o.key}</span>{o.s ? <><span style={{ color: 'var(--dim)' }}>: </span>{o.s}</> : null}
            </button>,
          );
        }
      });
    }
    const typed = cur ? su.typing : su.ans[i] === '' ? '⏎' : su.ans[i];
    lines.push(
      <div key={`p${i}`} className="x-prompt">
        {q.prompt}
        <span key={typed} className="t-typed" style={{ color: 'var(--text)', width: cur && typed ? `${typed.length}ch` : 'auto', animation: cur && typed && !reduced ? `type ${typed.length * TYPE_MS}ms steps(${typed.length}) both` : 'none' }}>{typed}</span>
        {cur ? <span className="t-caret" /> : null}
      </div>,
    );
  });
  if (done) lines.push(<div key="done" className="x-q" style={{ color: 'var(--text)' }}><span style={{ color: 'var(--hot)' }}>✓ </span>{DONE}</div>);

  const aside = (
    <div ref={ref}>
      <Term
        title="memhole setup" bodyStyle={{ padding: 0 }}
        right={<><span style={{ color: 'var(--hot)', whiteSpace: 'nowrap' }}>{done ? 'SAVED' : `QUESTION ${su.step + 1} / ${QS.length}`}</span><button type="button" className="t-btn" onClick={start}>RESTART</button></>}
      >
        <div className="x-setup">
          <div className="x-asks"><div>{lines}</div></div>
          <div className="x-cfg">
            <div style={{ letterSpacing: '0.04em' }}>{NAMES.home}/config.json</div>
            <div style={{ marginTop: 10 }}>{'{'}</div>
            <div style={{ paddingLeft: 14 }}>"index": {'{'}</div>
            {config(su.ans).map(([k, v], i, all) => (
              <div key={k} className="x-cfg-row" style={{ background: su.flash === k ? 'rgba(255,143,63,0.24)' : 'transparent' }}>
                <span style={{ color: 'var(--peach)' }}>"{k}"</span>: <span style={{ color: 'var(--text)' }}>{v}</span>{i < all.length - 1 ? ',' : ''}
              </div>
            ))}
            <div style={{ paddingLeft: 14 }}>{'}'}</div>
            <div>{'}'}</div>
            <div style={{ marginTop: 14, fontSize: 11 }}>{done ? '' : su.auto ? 'Click an answer, or let it take the defaults.' : 'Your answers, as they get saved.'}</div>
          </div>
        </div>
      </Term>
    </div>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} />;
}

const TOOL_DEMO = {
  memory_search: [['u', 'Add a users table. Use the database we agreed on.'], ['t', 'memory_search · "database we agreed on"'], ['h', '4 Mar · you · "Use SQLite for this project. Don\'t switch to Postgres without asking me."'], ['a', 'Adding it in SQLite. On 4 Mar you said not to switch to Postgres without asking.']],
  memory_timeline: [['u', 'How did our deploy plan change?'], ['t', 'memory_timeline'], ['h', '4 Mar · you · Deploy on Friday.'], ['h', '6 Mar · you · Move the deploy to Monday.']],
  memory_rerank: [['u', 'Why do deploys keep failing?'], ['t', 'memory_search × 3 · "deploy" · "ECONNRESET" · "keep-alive"'], ['t', 'memory_rerank · "why do deploys keep failing?"'], ['h', '12 Jun · you · "the ECONNRESET came from the keep-alive pool. Cap it at 8 sockets."']],
  memory_zoom: [['t', 'memory_zoom 106781 · 2 before · 2 after'], ['dim', 'you · The terminal window opens blank about one time in five.'], ['h', 'claude · It waits for the font now.'], ['dim', 'you · Opened it twenty times. No blank window.']],
  memory_about: [['u', 'What do we know about checkout.ts:127?'], ['t', 'memory_about · apps/web/checkout.ts:127'], ['dim', '127  return round(subtotal + tax(lines))'], ['a', '2 chats and 3 commits touch this line. The last chat moved the rounding here.']],
  memory_stats: [['t', 'memory_stats'], ['dim', '48,213 messages · 1,245 chats indexed'], ['dim', 'sync · up to date']],
  memory_refresh: [['t', 'memory_refresh'], ['a', 'This chat is indexed. You can search it now.']],
  memory_setup: [['u', 'Make tool output searchable too.'], ['t', 'memory_setup · tools apps'], ['a', "Done. Output from connected apps is searchable with source 'tool'."]],
  memory_config: [['u', 'Make search a bit faster.'], ['t', 'memory_config searchFast on'], ['a', 'Saved. Each search gets 10-25 ms faster and uses about 100 MB more.']],
  memory_private: [['u', 'This one is personal. Keep it out of search.'], ['t', 'memory_private'], ['a', 'This chat is private now. It only shows in private mode.']],
  memory_forget: [
    ['u', 'Forget the part about my trip.'],
    ['t', 'memory_forget · about ["trip"]'],
    ['t', 'memory_forget · preview selected part'],
    ['a', 'This removes one part and keeps the chat open. It cannot be undone. Go ahead?'],
    ['u', 'Yes.'],
    ['t', 'memory_forget · remove selected part'],
  ],
  memory_repeats: [['u', 'What do I keep asking you for?'], ['t', 'memory_repeats'], ['h', '3 chats · 2 Sep to 30 Sep · "Write the release notes from this sprint\'s PRs."'], ['a', 'Release notes, three sprints in a row. Save it as a skill?']],
  memory_repeats_mark: [['u', 'Yes, save it.'], ['t', 'memory_repeats_mark · saved · ~/.claude/skills/release-notes/SKILL.md'], ['a', 'Saved. Next sprint just say "release notes".']],
};
const CYCLE_MS = 5200;

export function ToolsChapter({ c, picked }) {
  const [ref, seen] = useInView({ threshold: 0.3 });
  const reduced = useReducedMotion();
  const [tool, setTool] = useState(0);
  const [auto, setAuto] = useState(true);
  const [run, setRun] = useState(0);
  const choose = (i) => { setTool(i); setAuto(false); setRun((r) => r + 1); };
  useEffect(() => { if (picked?.tool !== undefined) choose(picked.tool); }, [picked]);
  useEffect(() => {
    if (!seen || !auto || reduced) return undefined;
    const t = setInterval(() => { setTool((i) => (i + 1) % TOOLS.length); setRun((r) => r + 1); }, CYCLE_MS);
    return () => clearInterval(t);
  }, [seen, auto, reduced]);
  const live = seen && auto && !reduced;

  const list = (
    <div className="x-tools">
      {TOOLS.map((t, i) => (
        <button key={t.n} type="button" className="d-tool" aria-pressed={i === tool} onClick={() => choose(i)}>
          <span className="mono" style={{ fontSize: 12.5, lineHeight: 1.6, color: i === tool ? 'var(--acc)' : 'var(--fg)' }}>{t.n}</span>
          <span style={{ fontSize: 13.5, lineHeight: 1.5, color: i === tool ? 'var(--fg)' : 'var(--mut)', textWrap: 'pretty' }}>{t.d}</span>
          {i === tool ? <i key={run} style={{ animation: live ? `fill ${CYCLE_MS}ms linear both` : 'none' }} /> : null}
        </button>
      ))}
    </div>
  );
  const name = TOOLS[tool].n;
  const aside = (
    <div ref={ref}>
      <Term title="claude · ~/acme-api" right={<span style={{ color: 'var(--hot)' }}>{name}</span>} bodyStyle={{ minHeight: 250 }}>
        {TOOL_DEMO[name].map(([k, s], i) => (
          <div key={`${run}-${i}`} style={{ animation: `rise .4s ${(i * 0.35).toFixed(2)}s ease both` }}><Line l={{ k, s }} /></div>
        ))}
      </Term>
    </div>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} slots={{ tools: list }} />;
}

export const GUIDE_CHAPTERS = { setup: SetupChapter, tools: ToolsChapter };
