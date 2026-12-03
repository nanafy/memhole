import { useCallback, useEffect, useRef, useState } from 'react';
import { CHAPTERS, DOCS_SECTIONS, INTRO, SIDE_GROUPS } from '../data/docs';
import { CODEX_COMMANDS, INSTALL_COMMANDS, REPO_URL } from '../data/site';
import { useClipboard } from '../hooks/useClipboard';
import { useInView } from '../hooks/useInView';
import { useReducedMotion } from '../hooks/useReducedMotion';
import Chapter, { CopyBtn } from './Chapter';
import { DEMO_CHAPTERS } from './Demos';
import { GUIDE_CHAPTERS } from './GuideDemos';
import { FIRST_QUERY, SEARCH_CHAPTERS } from './SearchDemos';
import { MACHINE_CHAPTERS } from './MachineDemos';
import Hole from './Hole';
import { ConfigKeys, Extras, Platforms, SettingsTable } from './Mocks';
import { IDLE, SCRIPTS } from './scripts';
import Search from './Search';
import { Played, Term, usePlay } from './Term';
import { paintZone } from './zones';

const pad2 = (i) => String(i).padStart(2, '0');
const cl = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (t) => t * t * (3 - 2 * t);
const SHORT = Object.fromEntries(SIDE_GROUPS.flatMap((g) => g.items).filter((it) => it.href[0] === '#').map((it) => [it.href.slice(1), it.t]));
const shortOf = (id) => SHORT[id] || DOCS_SECTIONS.find((s) => s.id === id).title;

function PlayTerm({ id, title, copy, minHeight }) {
  const [ref, seen] = useInView({ threshold: 0.3 });
  const play = usePlay(SCRIPTS[id], seen);
  return (
    <div ref={ref}>
      <Term
        title={title} bodyStyle={{ minHeight }}
        right={<>
          <button type="button" className="t-btn" onClick={play.replay}>REPLAY</button>
          {copy ? <CopyBtn lines={copy} className="t-btn" /> : null}
        </>}
      >
        <Played script={SCRIPTS[id]} idle={IDLE[id]} play={play} />
      </Term>
    </div>
  );
}

function HeroCopy() {
  const { status, copy } = useClipboard(INSTALL_COMMANDS.join('\n'));
  return (
    <button type="button" className="d-install" onClick={copy}>
      <span style={{ flex: 1, minWidth: 0, padding: '13px 6px 13px 18px', display: 'flex', flexDirection: 'column', overflowX: 'auto' }}>
        {INSTALL_COMMANDS.map((c) => <span key={c} style={{ whiteSpace: 'pre' }}><span style={{ color: 'var(--hot)' }}>$ </span>{c}</span>)}
      </span>
      <span style={{ flex: 'none', minWidth: 84, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 16px', borderLeft: '1px solid rgba(237,233,226,0.08)', fontSize: 11, letterSpacing: '0.12em', color: status === 'copied' ? 'var(--hot)' : 'var(--dim)' }}>
        {status === 'copied' ? 'COPIED' : status === 'failed' ? 'FAILED' : 'COPY'}
      </span>
    </button>
  );
}

function asideOf(id, hx) {
  if (id === 'install') return <PlayTerm id="install" title="terminal · first install" copy={INSTALL_COMMANDS} minHeight={318} />;
  if (id === 'codex') return <PlayTerm id="codex" title="terminal" copy={CODEX_COMMANDS} minHeight={220} />;
  if (id === 'continuity') return <PlayTerm id="continuity" title="claude · ~/acme-api" minHeight={300} />;
  if (id === 'claude-extras') return <Extras at={hx} />;
  if (id === 'configuration') return <ConfigKeys />;
  if (id === 'requirements') return <Platforms />;
  return null;
}

export default function DocsPage() {
  const reduced = useReducedMotion();
  const [active, setActive] = useState('introduction');
  const [meterHover, setMeterHover] = useState(false);
  const [searching, setSearching] = useState(false);
  const [hx, setHx] = useState(-1);
  const [picked, setPicked] = useState(null);
  const [q, setQ] = useState(FIRST_QUERY);
  const query = { q, setQ };
  const bar = useRef(null);
  const pointer = useRef({ mx: 0, my: 0, fall: 0 });

  const scrollTo = useCallback((id, jump = reduced) => {
    const el = document.getElementById(id);
    if (!el) return;
    history.replaceState(null, '', `#${id}`);
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - (id === 'settings-ref' ? 90 : 0), behavior: jump ? 'auto' : 'smooth' });
  }, [reduced]);

  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) scrollTo(id, true);
  }, []);

  useEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = 0;
      const vh = window.innerHeight, sy = window.scrollY, max = document.documentElement.scrollHeight - vh;
      if (bar.current) bar.current.style.transform = `scaleX(${(max > 0 ? cl(sy / max) : 0).toFixed(4)})`;
      pointer.current.fall = cl(sy / vh);
      const secs = DOCS_SECTIONS.map((s) => document.getElementById(s.id)).filter(Boolean);
      let ci = 0;
      secs.forEach((el, i) => { if (el.getBoundingClientRect().top <= vh * 0.5) ci = i; });
      if (max > 0 && sy >= max - 2) ci = secs.length - 1;
      const cur = secs[ci], nxt = secs[ci + 1];
      paintZone(document.documentElement, cur.id, nxt?.id, nxt ? smooth(cl((vh - nxt.getBoundingClientRect().top) / (vh * 0.5))) : 0);
      setActive(cur.id);
      if (window.innerWidth < 1000 || reduced) return;
      const { mx, my } = pointer.current;
      document.querySelectorAll('[data-float]').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.bottom < -120 || r.top > vh + 120) return;
        const p = cl((r.top + r.height / 2 - vh / 2) / vh, -1, 1);
        el.style.transform = `perspective(1800px) translate3d(0,${(p * 44).toFixed(1)}px,0) rotateX(${(p * -3 - my * 2).toFixed(2)}deg) rotateY(${(-3 + mx * 4).toFixed(2)}deg)`;
      });
    };
    const tick = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const onMove = (e) => {
      pointer.current.mx = e.clientX / window.innerWidth - 0.5;
      pointer.current.my = e.clientY / window.innerHeight - 0.5;
      tick();
    };
    const onResize = () => {
      if (window.innerWidth < 1000) document.querySelectorAll('[data-float]').forEach((el) => { el.style.transform = ''; });
      tick();
    };
    window.addEventListener('scroll', tick, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('mousemove', onMove, { passive: true });
    tick();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', tick);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('mousemove', onMove);
    };
  }, [reduced]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key?.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching((s) => !s);
      } else if (e.key === '/' && !/input|textarea/i.test(e.target?.tagName || '')) {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const ai = Math.max(0, DOCS_SECTIONS.findIndex((s) => s.id === active));
  const goResult = (r) => {
    setSearching(false);
    setPicked({ ...r, at: Date.now() });
    setTimeout(() => scrollTo(r.id), 20);
  };

  return (
    <div style={{ position: 'relative', minHeight: '100vh', color: 'var(--fg)' }}>
      <div ref={bar} className="d-bar" />
      <header className="d-head">
        <a href="/" style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 12, color: 'var(--fg)' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700, fontSize: 20, letterSpacing: '-0.04em' }}>
            memhole<span style={{ display: 'inline-block', width: 9, height: 18, background: 'var(--hot)' }} />
          </span>
          <span className="mono" style={{ fontSize: 11, letterSpacing: '0.16em', color: 'var(--mut)' }}>DOCS</span>
        </a>
        <span className="d-crumb d-wide">/ {pad2(ai)} · {shortOf(active)}</span>
        <button type="button" className="mono hv" onClick={() => setSearching(true)} style={{ marginLeft: 'auto', flex: 'none', display: 'flex', alignItems: 'center', gap: 10, fontSize: 11.5, letterSpacing: '0.12em', color: 'var(--fg)' }}>
          <span>SEARCH</span><span className="d-key">⌘K</span>
        </button>
        <a href={REPO_URL} className="d-wide" style={{ flex: 'none', fontSize: 14, color: 'var(--fg)' }}>Get memhole →</a>
      </header>

      <nav className="d-meter" aria-label="Chapters" onMouseEnter={() => setMeterHover(true)} onMouseLeave={() => setMeterHover(false)}>
        {DOCS_SECTIONS.map((s, i) => {
          const cur = i === ai;
          return (
            <a key={s.id} href={`#${s.id}`} onClick={(e) => { e.preventDefault(); scrollTo(s.id); }}>
              <span style={{ fontWeight: cur ? 600 : 400, opacity: cur || meterHover ? 1 : 0 }}>{pad2(i)}{meterHover ? `  ${shortOf(s.id)}` : ''}</span>
              <span style={{ width: cur ? 9 : 14, height: cur ? 18 : 1.5, background: cur ? 'var(--hot)' : 'var(--mut)' }} />
            </a>
          );
        })}
      </nav>

      <section id="introduction" className="d-hero">
        <Hole pointer={pointer} reduced={reduced} />
        <div style={{ position: 'relative', maxWidth: 'min(760px,100%)' }}>
          <div className="mono" style={{ fontSize: 12, letterSpacing: '0.14em', color: 'var(--mut)' }}>GETTING STARTED</div>
          <h1 style={{ margin: '18px 0 0', fontWeight: 600, fontSize: 'clamp(56px,9vw,136px)', lineHeight: 0.92, letterSpacing: '-0.055em' }}>
            <span style={{ display: 'inline-block', background: 'var(--hot)', color: '#0E0D0C', padding: '0.06em 0.07em 0.1em' }}>Quickstart</span>
          </h1>
          <p style={{ margin: '30px 0 0', maxWidth: '30em', fontSize: 'clamp(17px,1.4vw,20px)', lineHeight: 1.55, color: 'var(--mut)', textWrap: 'pretty' }}>{INTRO}</p>
          <HeroCopy />
        </div>
        <a href="#install" className="mono" style={{ position: 'absolute', left: '50%', bottom: 28, transform: 'translateX(-50%)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, fontSize: 11, letterSpacing: '0.14em', color: 'var(--mut)', whiteSpace: 'nowrap' }}>
          <span>SCROLL TO FALL IN</span><span style={{ animation: 'nudge 1.8s ease-in-out infinite' }}>↓</span>
        </a>
      </section>

      {CHAPTERS.map((c) => {
        const Demo = DEMO_CHAPTERS[c.id] || MACHINE_CHAPTERS[c.id] || GUIDE_CHAPTERS[c.id] || SEARCH_CHAPTERS[c.id];
        return Demo ? <Demo key={c.id} c={c} picked={picked} query={query} /> : (
          <Chapter
            key={c.id} id={c.id} blocks={c.blocks} aside={asideOf(c.id, hx)}
            hover={c.id === 'claude-extras' ? { at: hx, set: setHx } : undefined}
            after={c.id === 'configuration' ? <SettingsTable picked={picked} /> : null}
          />
        );
      })}

      <footer style={{ position: 'relative', maxWidth: 1560, margin: '0 auto', padding: 'clamp(80px,14vh,160px) clamp(20px,6vw,96px) 56px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
        <div aria-hidden="true" style={{ width: 96, height: 96, borderRadius: '50%', background: '#000', boxShadow: '0 0 0 1.5px rgba(255,143,63,0.55),0 0 50px 12px rgba(255,143,63,0.45),0 0 160px 50px rgba(255,143,63,0.2)' }} />
        <div style={{ marginTop: 48, fontWeight: 600, fontSize: 'clamp(34px,4.6vw,68px)', lineHeight: 1, letterSpacing: '-0.045em' }}>Runs on <span style={{ color: 'var(--hot)' }}>your machine.</span></div>
        <div className="mono" style={{ marginTop: 36, display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '12px 28px', fontSize: 12.5 }}>
          <a href="/" style={{ color: 'var(--mut)' }}>← memhole home</a>
          <a href={`${REPO_URL}#readme`} style={{ color: 'var(--hot)' }}>Full README on GitHub →</a>
        </div>
      </footer>

      {searching ? <Search onGo={goResult} onClose={() => setSearching(false)} /> : null}
    </div>
  );
}
