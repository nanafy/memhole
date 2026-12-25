import { useEffect, useState } from 'react';
import { INDEX_KEYS, SETTINGS } from '../data/docs';
import { NAMES, skill } from '../data/site';
import { Term } from './Term';

const OFFER = 'mem: asked in 10 chats: "release notes for this sprint" · workflow release-notes drafted';
const PILL = { padding: '0 6px', borderRadius: 4, border: '1px solid rgba(237,233,226,0.3)' };

function Badge({ n, at }) {
  const on = at === n - 1;
  return <span className="t-badge" style={{ background: on ? 'var(--hot)' : 'var(--night)', color: on ? 'var(--night)' : 'var(--hot)', transform: `scale(${on ? 1.35 : 1})` }}>{n}</span>;
}

const ROW = { display: 'flex', alignItems: 'center', gap: 10 };

export function Extras({ at }) {
  return (
    <Term title="claude · ~/acme-api" right={<span>2.1.287</span>}>
      <div style={ROW}>
        <span style={{ minWidth: 0 }}><span style={{ color: 'var(--hot)' }}>› </span>what did we decide in <span style={{ padding: '1px 6px', borderRadius: 5, background: 'rgba(255,143,63,0.18)', color: 'var(--hot)' }}>@{NAMES.addon}:4211</span>?</span>
        <Badge n={3} at={at} />
      </div>
      <div style={{ ...ROW, alignItems: 'flex-start', marginTop: 8 }}>
        <span style={{ minWidth: 0, color: 'var(--dim)' }}>⎿ memory_search · &quot;sqlite&quot;<span style={{ display: 'block', textDecoration: 'line-through', opacity: 0.7 }}>Allow memory_search? (y/n)</span></span>
        <Badge n={1} at={at} />
      </div>
      <div style={{ marginTop: 8 }}>● On 4 Mar you said to stay on SQLite.</div>
      <div style={{ ...ROW, marginTop: 2, paddingLeft: 16, fontSize: 11, color: 'var(--dim)' }}>
        <span>{NAMES.plugin} · memory: 1 search, 1 zoom</span>
        <Badge n={5} at={at} />
      </div>
      <div style={{ ...ROW, marginTop: 12 }}><span><span style={{ color: 'var(--hot)' }}>› </span>/{NAMES.addon} sqlite</span><Badge n={4} at={at} /></div>
      <div style={{ marginTop: 6, padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(237,233,226,0.16)', fontSize: 12, lineHeight: 1.7, color: '#C9C5BE' }}>
        <div><span style={{ color: 'var(--hot)' }}>1 </span>4 Mar · Use SQLite for this project.</div>
        <div><span style={{ color: 'var(--dim)' }}>2 </span>4 Mar · Got it. Staying on SQLite.</div>
        <div><span style={{ color: 'var(--dim)' }}>3 </span>12 Jun · Cap it at 8 sockets.</div>
      </div>
      <div style={{ ...ROW, alignItems: 'flex-start', marginTop: 14, fontSize: 12 }}>
        <span style={{ minWidth: 0 }}><span style={PILL}>Save</span> <span style={PILL}>View</span> <span style={{ ...PILL, color: 'var(--dim)' }}>No</span> {OFFER}</span>
        <Badge n={6} at={at} />
      </div>
      <div style={{ marginTop: 2 }}><span style={{ color: 'var(--hot)' }}>› </span><span className="t-caret" /></div>
      <div style={{ ...ROW, flexWrap: 'wrap', margin: '16px -18px -18px', padding: '9px 18px', borderTop: '1px solid rgba(237,233,226,0.08)', background: '#08090B', fontSize: 11, color: 'var(--dim)' }}>
        <span style={{ marginLeft: 'auto', display: 'inline-grid' }}>
          <span style={{ gridArea: '1 / 1', animation: 'swapA 4s infinite' }}>{NAMES.addon}: indexing</span>
          <span style={{ gridArea: '1 / 1', color: 'var(--hot)', animation: 'swapB 4s infinite' }}>{NAMES.addon} ✓</span>
        </span>
        <Badge n={2} at={at} />
      </div>
    </Term>
  );
}

const GREY = { color: 'var(--dim)' };

export function ConfigKeys() {
  return (
    <Term title={`${NAMES.home}/config.json`} right={<span>CONFIG SETUP</span>} bodyStyle={{ fontSize: 12.5 }}>
      <div style={GREY}># Your {skill('setup')} answers. You can edit them by hand too.</div>
      <div style={{ ...GREY, marginTop: 8 }}>{'{'}</div>
      <div style={{ ...GREY, paddingLeft: 14 }}>&quot;index&quot;: {'{'}</div>
      {INDEX_KEYS.map((k, i) => (
        <div key={k.key} style={{ paddingLeft: 28, marginTop: 6 }}>
          <div style={{ overflowWrap: 'anywhere' }}>
            <span style={{ color: 'var(--peach)' }}>&quot;{k.key}&quot;</span><span style={GREY}>: </span>{k.def}<span style={GREY}>{i < INDEX_KEYS.length - 1 ? ',' : ''}</span>
          </div>
          <div style={{ fontFamily: 'Sora, sans-serif', fontSize: 12.5, lineHeight: 1.5, color: '#A8A49C', textWrap: 'pretty' }}>{k.what}</div>
          <div style={{ ...GREY, fontSize: 11.5, overflowWrap: 'anywhere' }}>{k.values}</div>
        </div>
      ))}
      <div style={{ ...GREY, paddingLeft: 14 }}>{'}'}</div>
      <div style={GREY}>{'}'}</div>
    </Term>
  );
}

const GROUPS = {
  paths: ['home', 'configPath', 'dbPath', 'claudeHome', 'projectsDir', 'codexHome', 'piHome', 'piSessionsDir', 'opencodeDb', 'antigravityHome', 'historyFile'],
  models: ['embedUrl', 'llamaServerBin', 'embedModelPath', 'onnxCacheDir', 'embedBackend', 'embedModel'],
  search: ['server', 'searchFast', 'sharedServer', 'deepResults', 'normalResults', 'snippetChars', 'aboutLines', 'checkpointLevel'],
  sync: ['syncServer', 'syncNotes', 'syncTools'],
  testing: ['tracePath', 'sweepWindow'],
};

function setters(s) {
  if (s.envOnly) return [{ cmd: `${s.env}=${s.def}`, note: 'environment only' }];
  const val = s.def === 'off' ? 'on' : s.def === 'on' ? 'off' : /^\(/.test(s.def) ? '<value>' : s.def;
  return [{ cmd: `memhole config ${s.key} ${val}`, note: 'save one' }, { cmd: `memhole config ${s.key} default`, note: 'back to the default' }];
}

export function SettingsTable({ picked }) {
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('all');
  const [open, setOpen] = useState('');
  useEffect(() => {
    if (!picked?.set) return;
    setQ(picked.set); setOpen(picked.set); setGroup('all');
  }, [picked]);
  const needle = q.trim().toLowerCase();
  const rows = SETTINGS.filter((s) => (group === 'all' || GROUPS[group].includes(s.key))
    && (!needle || `${s.key} ${s.env} ${s.what} ${s.def}`.toLowerCase().includes(needle)));
  return (
    <div id="settings-ref" style={{ marginTop: 'clamp(56px,8vh,96px)' }}>
      <h3 style={{ margin: 0, fontWeight: 600, fontSize: 'clamp(28px,3vw,40px)', lineHeight: 1.05, letterSpacing: '-0.04em' }}>Setting explanations</h3>
      <Term title="memhole config" right={<span style={{ color: 'var(--hot)' }}>{rows.length} OF {SETTINGS.length}</span>} style={{ marginTop: 22 }} bodyStyle={{ fontSize: 12.5 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '0 8px' }}>
          <span style={{ color: 'var(--hot)' }}>$</span><span>memhole config</span>
          <input className="x-q-in" style={{ flex: 1, minWidth: 120 }} value={q} placeholder="filter" aria-label="Filter settings" spellCheck="false" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
        </div>
        <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {['all', ...Object.keys(GROUPS)].map((g) => (
            <button key={g} type="button" className="x-flag x-group" aria-pressed={g === group} onClick={() => setGroup(g)}>{g}</button>
          ))}
        </div>
        <div className="c-head"><span>SETTING · ENV</span><span>DEFAULT</span><span>WHAT</span></div>
        {rows.map((s) => {
          const on = open === s.key;
          return (
            <div key={s.key} style={{ borderTop: '1px solid rgba(237,233,226,0.08)', background: on ? 'rgba(255,143,63,0.06)' : 'transparent' }}>
              <button type="button" className="c-row" aria-expanded={on} onClick={() => setOpen(on ? '' : s.key)}>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                  <span style={{ color: 'var(--peach)', overflowWrap: 'anywhere' }}><span style={{ color: 'var(--hot)' }}>{on ? '−' : '+'} </span>{s.key}</span>
                  <span style={{ ...GREY, fontSize: 11.5, overflowWrap: 'anywhere' }}>{s.env}</span>
                </span>
                <span style={{ overflowWrap: 'anywhere' }}>{s.def}</span>
                <span style={{ fontFamily: 'Sora, sans-serif', fontSize: 13.5, lineHeight: 1.55, color: '#C9C5BE', textWrap: 'pretty' }}>
                  {s.what}{s.envOnly ? <span style={GREY}> · environment only</span> : null}
                </span>
              </button>
              {on ? (
                <div style={{ padding: '0 4px 12px', display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {setters(s).map((x) => <div key={x.cmd} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><span style={{ color: 'var(--hot)' }}>$ </span>{x.cmd}<span style={GREY}>{`  # ${x.note}`}</span></div>)}
                </div>
              ) : null}
            </div>
          );
        })}
        {rows.length ? null : <div style={{ padding: '14px 4px', ...GREY }}>nothing matches that filter</div>}
      </Term>
    </div>
  );
}

const PLATFORMS = [
  { t: 'Windows x64', ok: true, os: 'win', arch: 'x86' }, { t: 'Linux x64', ok: true, os: 'linux', arch: 'x86' },
  { t: 'Linux arm64', ok: true, os: 'linux', arch: 'arm' }, { t: 'macOS on Apple Silicon', ok: true, os: 'mac', arch: 'arm' },
  { t: 'macOS on Intel', ok: false, os: 'mac', arch: 'x86' }, { t: 'Windows on ARM', ok: false, os: 'win', arch: 'arm' },
];

function readerOs() {
  const ua = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /win/i.test(ua) ? 'win' : /mac|iphone|ipad/i.test(ua) ? 'mac' : /linux|x11|android/i.test(ua) ? 'linux' : '';
}

async function readerArch() {
  try { return (await navigator.userAgentData?.getHighEntropyValues(['architecture']))?.architecture || ''; } catch { return ''; }
}

export function Platforms() {
  const [os, setOs] = useState('');
  const [arch, setArch] = useState('');
  useEffect(() => { setOs(readerOs()); readerArch().then(setArch); }, []);
  return (
    <div className="mono d-rows" style={{ fontSize: 14, lineHeight: 1.7 }}>
      {PLATFORMS.map((p) => (
        <div key={p.t} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 0', color: p.ok ? 'var(--fg)' : 'var(--mut)' }}>
          <span style={{ width: 18, color: p.ok ? 'var(--hot)' : 'var(--mut)' }}>{p.ok ? '✓' : '✕'}</span>
          <span style={{ flex: 1 }}>{p.t}</span>
          <span style={{ fontSize: 10.5, letterSpacing: '0.14em', color: 'var(--hot)' }}>{os && p.os === os && (!arch || p.arch === arch) ? 'YOUR OS' : ''}</span>
        </div>
      ))}
    </div>
  );
}
