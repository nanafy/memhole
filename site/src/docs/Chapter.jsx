import { Fragment } from 'react';
import { useClipboard } from '../hooks/useClipboard';
import { DOCS_SECTIONS, REQUIREMENTS, TOOLS } from '../data/docs';

const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]+$/i;

export function Rich({ text }) {
  return text.split('`').map((part, i) => {
    if (!(i % 2)) return part;
    const code = <code key={i} className="d-code">{part}</code>;
    return EMAIL.test(part) ? <a key={i} href={`mailto:${part}`}>{code}</a> : code;
  });
}

const Breakable = ({ text }) => text.split(/(?<=:)(?=\S)/).map((part, i) => <Fragment key={i}>{i ? <wbr /> : null}{part}</Fragment>);

const cmdOf = (c) => (typeof c === 'string' ? c : c.cmd);

export function CopyBtn({ lines, className = 'd-copy' }) {
  const { status, copy } = useClipboard(lines.map(cmdOf).join('\n'));
  return <button type="button" className={className} onClick={copy}>{status === 'copied' ? 'COPIED' : status === 'failed' ? 'COPY FAILED' : 'COPY'}</button>;
}

export function Cmds({ lines }) {
  return (
    <div className="d-cmds">
      {lines.map((c) => (
        <div key={cmdOf(c)}>
          <span style={{ color: 'var(--acc)' }}>$ </span>{cmdOf(c)}
          {c.note ? <span style={{ color: 'var(--mut)' }}>{`  # ${c.note}`}</span> : null}
        </div>
      ))}
      <CopyBtn lines={lines} />
    </div>
  );
}

const ROW = { padding: '8px 0', fontFamily: 'var(--mono)', fontSize: 12.5, lineHeight: 1.6, color: 'var(--fg)', overflowWrap: 'anywhere' };

function Block({ b, lead, hover }) {
  if (b.p) return <p className={lead ? 'd-lead' : 'd-note'}><Rich text={b.p} /></p>;
  if (b.code) return <Cmds lines={b.code} />;
  if (b.examples) {
    return (
      <div style={{ marginTop: 26 }}>
        <div className="d-label">EXAMPLES</div>
        <div className="d-rows" style={{ marginTop: 8 }}>
          {b.examples.map((x) => (
            <div key={x.cmd} style={ROW}>
              <span style={{ color: 'var(--acc)' }}>$ </span>{x.cmd}
              {x.note ? <span style={{ color: 'var(--mut)' }}>{`  # ${x.note}`}</span> : null}
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (b.list) {
    return (
      <ol className="d-rows" style={{ margin: '22px 0 0', padding: 0, listStyle: 'none' }}>
        {b.list.map((x, i) => (
          <li
            key={x} onMouseEnter={() => hover?.set(i)} onMouseLeave={() => hover?.set(-1)}
            style={{ display: 'grid', gridTemplateColumns: '30px minmax(0,1fr)', gap: 8, margin: '0 -10px', padding: 10, borderRadius: 6, background: hover?.at === i ? 'var(--code)' : 'transparent', fontSize: 15, lineHeight: 1.5, transition: 'background .2s' }}
          >
            <span className="mono" style={{ fontSize: 11.5, paddingTop: 3, color: 'var(--acc)' }}>{String(i + 1).padStart(2, '0')}</span>
            <span style={{ textWrap: 'pretty' }}><Rich text={x} /></span>
          </li>
        ))}
      </ol>
    );
  }
  if (b.tools) {
    return (
      <div className="d-rows" style={{ marginTop: 26 }}>
        {TOOLS.map((t) => (
          <div key={t.n} className="d-tool">
            <span className="mono" style={{ fontSize: 12.5, lineHeight: 1.6, color: 'var(--acc)' }}>{t.n}</span>
            <span style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--mut)', textWrap: 'pretty' }}>{t.d}</span>
          </div>
        ))}
      </div>
    );
  }
  if (b.reqs) {
    return (
      <div className="d-rows" style={{ marginTop: 28 }}>
        {REQUIREMENTS.map((q) => (
          <div key={q.t} style={{ padding: '16px 0' }}>
            <div style={{ fontWeight: 600, fontSize: 20, lineHeight: 1.3, letterSpacing: '-0.02em' }}>{q.t}</div>
            <div style={{ marginTop: 6, fontSize: 15, lineHeight: 1.6, color: 'var(--mut)', textWrap: 'pretty' }}>{q.d}</div>
          </div>
        ))}
      </div>
    );
  }
  return null;
}

export default function Chapter({ id, blocks, aside, slots = {}, hover, after }) {
  const n = DOCS_SECTIONS.findIndex((s) => s.id === id), sec = DOCS_SECTIONS[n];
  const firstP = blocks.findIndex((b) => b.p);
  return (
    <section id={id} className="d-ch">
      <div className={aside ? 'd-grid d-two' : 'd-grid'}>
        <div className="d-text">
          <div className="d-kick">{String(n).padStart(2, '0')}{sec.group ? ` · ${sec.group}` : ''}</div>
          <h2 className="d-h2"><Breakable text={sec.title} /></h2>
          {blocks.map((b, i) => {
            const kind = Object.keys(b)[0];
            return <Fragment key={i}>{slots[kind] ?? <Block b={b} lead={i === firstP} hover={hover} />}</Fragment>;
          })}
        </div>
        {aside ? <div className="d-float" data-float="1">{aside}</div> : null}
      </div>
      {after}
    </section>
  );
}
