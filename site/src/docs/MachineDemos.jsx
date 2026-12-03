import { useEffect, useRef, useState } from 'react';
import { useInView } from '../hooks/useInView';
import { useReducedMotion } from '../hooks/useReducedMotion';
import Chapter, { Cmds } from './Chapter';
import { Seg, Toggle } from './Controls';
import { Line, Term } from './Term';

const rise = (lines, run) => lines.map((l, i) => (
  <div key={`${run}-${i}`} style={{ animation: `rise .4s ${(i * 0.15).toFixed(2)}s ease both` }}><Line l={l} /></div>
));

function Box({ title, lit, children }) {
  return <Term className={`t-win x-box${lit ? ' x-lit' : ''}`} title={title} bodyStyle={{ minHeight: 96 }}>{children}</Term>;
}

const STEPS = [1600, 2400, 2400, 2200];

export function SyncChapter({ c }) {
  const cmds = c.blocks.find((b) => b.code).code;
  const reduced = useReducedMotion();
  const [ref, seen] = useInView({ threshold: 0.3 });
  const [step, setStep] = useState(-1);
  const [run, setRun] = useState(0);
  const timer = useRef(0);
  const play = () => {
    clearTimeout(timer.current);
    setRun((r) => r + 1);
    if (reduced) return setStep(3);
    const go = (i) => { if (i > 3) return; setStep(i); timer.current = setTimeout(() => go(i + 1), STEPS[i]); };
    go(0);
  };
  useEffect(() => { if (seen) play(); return () => clearTimeout(timer.current); }, [seen]);

  const srv = [];
  if (step >= 0) srv.push({ k: 'cmd', s: cmds[0].cmd }, { k: 'dim', s: `# ${cmds[0].note}` });
  if (step >= 1) srv.push({ k: 'cmd', s: cmds[1].cmd }, { k: 'dim', s: `# ${cmds[1].note}` }, { k: 'hl', s: 'token: msa_••••••••••••' });
  const login = (n) => (step >= n ? [{ k: 'cmd', s: cmds[2].cmd }, { k: 'ok', s: 'full copy · searches locally' }] : [{ k: 'dim', s: 'not signed in yet' }]);
  const wire = (on) => (on ? 'var(--hot)' : 'var(--line)');

  const aside = (
    <div ref={ref} className="x-sync">
      <div className="x-sync-srv"><Box title="server · sync" lit={step >= 0}>{rise(srv.length ? srv : [{ k: 'dim', s: 'waiting' }], run)}</Box></div>
      <div aria-hidden="true" className="x-wires">
        <i style={{ left: '50%', top: 0, height: '50%', borderLeftColor: wire(step >= 2) }} />
        <i style={{ left: '25%', right: '25%', top: '50%', borderLeft: 0, borderTop: `1.5px dashed ${wire(step >= 2)}` }} />
        <i style={{ left: '25%', top: '50%', height: '50%', borderLeftColor: wire(step >= 2) }} />
        <i style={{ left: '75%', top: '50%', height: '50%', borderLeftColor: wire(step >= 3) }} />
        {step >= 2 && !reduced ? <b style={{ left: '25%' }} /> : null}
        {step >= 3 && !reduced ? <b style={{ left: '75%' }} /> : null}
      </div>
      <Box title="sam · desktop" lit={step >= 2}>{rise(login(2), run)}</Box>
      <Box title="sam · laptop" lit={step >= 3}>{rise(login(3), run)}</Box>
      <div style={{ gridColumn: '1 / -1', marginTop: 14, display: 'flex', justifyContent: 'flex-end', fontFamily: 'var(--mono)', fontSize: 10.5 }}>
        <button type="button" className="t-btn" onClick={play}>REPLAY</button>
      </div>
    </div>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} />;
}

export function SharedChapter({ c }) {
  const [on, setOn] = useState(false);
  const aside = (
    <div>
      <div className="x-tiles">
        {[1, 2, 3, 4].map((n) => (
          <Box key={n} title={`terminal ${n}`} lit={on}>
            <div><span style={{ color: 'var(--hot)' }}>$ </span>claude</div>
            <div style={{ color: on ? 'var(--peach)' : 'var(--text)', transition: 'color .4s' }}>{on ? '→ shared search server' : '● search models loaded'}</div>
          </Box>
        ))}
      </div>
      <div aria-hidden="true" className="x-drop" style={{ borderColor: on ? 'var(--hot)' : 'transparent' }} />
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <div className={`x-pill${on ? ' x-lit' : ''}`}><span style={{ color: 'var(--hot)' }}>›</span>{on ? 'shared search server · models load once' : '4 terminals · models loaded 4 times'}</div>
      </div>
    </div>
  );
  const code = c.blocks.find((b) => b.code).code;
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} slots={{ code: <><Toggle label="sharedServer" on={on} set={setOn} /><Cmds lines={code} /></> }} />;
}

const SIZES = [500, 1000, 3000, 5000, 10000, 20000, 50000, 100000];
const GPU_ABOVE = 3000;
const fmt = (s) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const num = (n) => n.toLocaleString('en-US');

export function GpuChapter({ c }) {
  const [mode, setMode] = useState('auto');
  const [i, setI] = useState(3);
  const [run, setRun] = useState(0);
  const reduced = useReducedMotion();
  const n = SIZES[i], gpu = mode === 'on' || (mode === 'auto' && n > GPU_ABOVE);
  const cpuS = n / 6, lo = 15 + n / 100, hi = 30 + n / 100, max = Math.max(cpuS, hi);
  const bars = [
    { name: 'GPU', sec: hi, time: fmt(lo) === fmt(hi) ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`, note: 'about 100 chunks a second on an RTX 3060, after 15-30 s to start', on: gpu },
    { name: 'CPU', sec: cpuS, time: fmt(cpuS), note: 'about 6 chunks a second', on: !gpu },
  ];
  const verdict = mode === 'off' ? 'off: everything runs on the CPU and nothing gets downloaded.'
    : mode === 'on' ? 'on: the GPU does every job.'
      : gpu ? `auto: over ${num(GPU_ABOVE)} chunks, so the GPU does it.` : `auto: ${num(GPU_ABOVE)} chunks or fewer, so it stays on the CPU.`;

  const controls = (
    <div className="x-segs">
      <Seg label="gpu" values={['auto', 'on', 'off']} value={mode} pick={(v) => { setMode(v); setRun((r) => r + 1); }} />
      <label className="x-seg">
        <span className="x-seg-l">chunks</span>
        <input type="range" min="0" max={SIZES.length - 1} value={i} onChange={(e) => { setI(+e.target.value); setRun((r) => r + 1); }} className="x-range" />
        <span>{num(n)}</span>
      </label>
    </div>
  );
  const aside = (
    <Term title="indexing" right={<span>{num(n)} chunks</span>} bodyStyle={{ minHeight: 300 }}>
      <div key={run} style={{ animation: 'rise .35s ease both' }}><span style={{ color: 'var(--hot)' }}>$ </span>memhole setup --gpu {mode}</div>
      <div style={{ color: 'var(--dim)' }}>indexing {num(n)} chunks</div>
      {bars.map((b) => (
        <div key={b.name} style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, color: b.on ? 'var(--text)' : 'var(--dim)' }}>
            <span>{b.name} <span style={{ color: 'var(--hot)' }}>{b.on ? '← runs this job' : ''}</span></span><span>≈ {b.time}</span>
          </div>
          <div className="x-bar">
            <div key={run} style={{ width: `${Math.max(3, (b.sec / max) * 100).toFixed(1)}%`, background: b.on ? 'var(--hot)' : 'rgba(237,233,226,0.28)', animation: reduced ? 'none' : `grow ${(0.6 + 2.8 * (b.sec / max)).toFixed(2)}s cubic-bezier(.3,0,.2,1) both` }} />
          </div>
          <div style={{ marginTop: 4, fontSize: 11.5, color: 'var(--dim)' }}>{b.note}</div>
        </div>
      ))}
      <div style={{ marginTop: 18, color: 'var(--peach)' }}>→ {verdict}</div>
      <div style={{ color: 'var(--dim)' }}>{gpu ? 'The first time, it downloads about 350 MB.' : ''}</div>
    </Term>
  );
  return <Chapter id={c.id} blocks={c.blocks} aside={aside} slots={{ controls }} />;
}

export const MACHINE_CHAPTERS = { sync: SyncChapter, 'shared-server': SharedChapter, gpu: GpuChapter };
