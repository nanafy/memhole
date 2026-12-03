import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';

export const TYPE_MS = 42;

export function Term({ title, right, children, bodyStyle, className = 't-win', style }) {
  return (
    <div className={className} style={style}>
      <div className="t-bar">
        <span className="t-dots"><i /><i /><i /></span>
        <span className="t-title">{title}</span>
        {right}
      </div>
      <div className="t-body" style={bodyStyle}>{children}</div>
    </div>
  );
}

const SYM = { cmd: '$', u: '›', a: '●', t: '⎿', ok: '✓' };

export function Line({ l, typing, caret }) {
  const k = l.k, s = l.s || '';
  const hl = k === 'hl' || k === 'h';
  const style = {
    color: k === 't' || k === 'dim' || k === 'rule' ? 'var(--dim)' : k === 'hl' ? 'var(--hot)' : k === 'h' ? 'var(--peach)' : 'var(--text)',
    background: hl ? 'rgba(255,143,63,0.14)' : 'transparent',
    padding: hl ? '1px 6px' : 0,
    margin: hl ? '2px -6px' : k === 'rule' ? '6px 0 2px' : 0,
    animation: typing || k === 'cmd' || k === 'u' ? 'none' : 'rise .35s ease both',
  };
  let body;
  if (k === 'bar') body = <span className="t-track"><span style={{ animation: `fill ${l.dur}ms cubic-bezier(.3,0,.2,1) both` }} /></span>;
  else if (typing) body = <span className="t-typed" style={{ width: `${s.length}ch`, animation: s.length ? `type ${s.length * TYPE_MS}ms steps(${s.length}) both` : 'none' }}>{s}</span>;
  else body = <span className="t-plain">{k === 'rule' ? `── ${s} ──` : s}</span>;
  return (
    <div className="t-line" style={style}>
      <span style={{ color: k === 'a' ? 'var(--text)' : k === 't' ? 'var(--dim)' : 'var(--hot)' }}>{SYM[k] || ''}</span>
      <span style={{ minWidth: 0 }}>
        {body}
        {l.note ? <span style={{ color: 'var(--dim)', whiteSpace: 'pre-wrap' }}>{`  # ${l.note}`}</span> : null}
        {caret ? <span className="t-caret" /> : null}
      </span>
    </div>
  );
}

const lineMs = (l) => (l.k === 'cmd' || l.k === 'u' ? l.s.length * TYPE_MS + 450 : l.k === 'bar' ? l.dur + 250 : 320);

export function usePlay(script, start) {
  const reduced = useReducedMotion();
  const [state, setState] = useState({ n: 0, done: false, run: 0 });
  const timer = useRef(0);
  const play = () => {
    clearTimeout(timer.current);
    if (reduced) return setState((s) => ({ n: script.length, done: true, run: s.run + 1 }));
    setState((s) => ({ n: 0, done: false, run: s.run + 1 }));
    const go = (i) => {
      if (i >= script.length) return setState((s) => ({ ...s, done: true }));
      setState((s) => ({ ...s, n: i + 1 }));
      timer.current = setTimeout(() => go(i + 1), lineMs(script[i]));
    };
    timer.current = setTimeout(() => go(0), 400);
  };
  useEffect(() => {
    if (start) play();
    return () => clearTimeout(timer.current);
  }, [start]);
  return { ...state, reduced, replay: play };
}

export function Played({ script, idle, play }) {
  const { n, done, run, reduced } = play;
  return (
    <div key={run}>
      {script.slice(0, n).map((l, i) => {
        const live = i === n - 1 && !done;
        const typed = (l.k === 'cmd' || l.k === 'u') && !reduced;
        return <Line key={i} l={l} typing={typed && live} caret={live && typed} />;
      })}
      {done ? <Line l={{ k: idle, s: '' }} typing caret /> : null}
    </div>
  );
}
