export function Toggle({ label, on, set, pulse }) {
  return (
    <div className="x-toggle">
      <span>{label}</span>
      <button type="button" aria-pressed={on} aria-label={label} onClick={() => set(!on)} className={pulse ? 'x-pulse' : ''}><i /></button>
      <span style={{ color: 'var(--mut)' }}>{on ? 'on' : 'off · the default'}</span>
    </div>
  );
}

export function Seg({ label, values, value, pick }) {
  return (
    <div className="x-seg">
      <span className="x-seg-l">{label}</span>
      {values.map((v) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => pick(v)}>{String(v)}</button>
      ))}
    </div>
  );
}
