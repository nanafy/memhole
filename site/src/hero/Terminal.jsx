import { useState } from 'react'
import { S } from './style';
import { memoryLabel, memoryTone } from '../../../core/mem-status.mjs'

const mono = "font-family:'Fragment Mono',monospace;";

function MemoryFooter({ date }) {
  const [time] = useState(() => date.match(/\d\d:\d\d/)?.[0] || new Date())
  return (
    <div className="mem-footer">
      <span style={{ color: memoryTone("indexing").hex }}>{memoryLabel("indexing")}</span>
      <span style={{ color: memoryTone("done").hex }}>{memoryLabel("done", time)}</span>
    </div>
  )
}

export default function Terminal({ title, date, dateColor = "#8E8A83", fs = "12.5px", lines, caret = 0, showFooter }) {
  return (
    <div className="hv-cli" style={S("position:relative;border-radius:12px;border:1px solid rgba(237,233,226,0.16);background:#0B0C0F;overflow:hidden;box-shadow:0 30px 70px -30px var(--shc);transition:border-color .2s")}>
      <div style={S(mono + "display:flex;align-items:center;gap:10px;padding:9px 13px;border-bottom:1px solid rgba(237,233,226,0.08);font-size:10.5px;letter-spacing:0.06em;color:#8E8A83")}>
        <span style={S("display:flex;gap:5px")}>
          {[0, 1, 2].map(i => <span key={i} style={S("width:7px;height:7px;border-radius:50%;background:#3A3835")} />)}
        </span>
        <span style={S("flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis")}>{title}</span>
        <span style={S(`color:${dateColor}`)}>{date}</span>
      </div>
      <div style={S(mono + `padding:12px 14px 14px;font-size:${fs};line-height:1.65`)}>
        {lines.map((l, i) => (
          <div key={i} data-l="1" data-ty={l.typed ? "1" : "0"} data-tx={l.t} style={S(`display:grid;grid-template-columns:16px minmax(0,1fr);gap:4px;padding:1px 4px;margin:0 -4px;border-radius:4px;background:${l.bg};color:${l.color};transition:opacity .35s,transform .35s`)}>
            <span style={S(`color:${l.symColor}`)}>{l.sym}</span>
            <span style={S("text-wrap:pretty;overflow-wrap:anywhere")}><span data-h /><span data-r>{l.t}</span></span>
          </div>
        ))}
        {showFooter ? <MemoryFooter date={date} /> : (
          <div style={S(`margin-top:4px;width:8px;height:14px;background:#FF8F3F;animation:blink 1s steps(1) infinite;opacity:${caret}`)} />
        )}
      </div>
    </div>
  );
}
