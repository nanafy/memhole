import { S } from './style';
import Terminal from './Terminal';

const mono = "font-family:'Fragment Mono',monospace;";

export default function Window({ v: w, onOpen }) {
  return (
    <div data-w={w.i} onClick={w.open && onOpen} style={S(`position:absolute;left:0;top:0;width:${w.width};visibility:hidden;pointer-events:auto;cursor:${w.cursor};backface-visibility:hidden;-webkit-backface-visibility:hidden`)}>
      {w.isCli && <Terminal title={w.title} date={w.date} dateColor={w.dateColor} fs={w.fs} lines={w.lines} caret={w.caret} showFooter={w.showFooter} />}

      {w.isDec && (
        <div style={S("border-radius:6px;background:var(--inv);color:var(--iink);border:1px solid var(--iline);padding:20px 22px 15px;box-shadow:0 30px 70px -30px var(--shc)")}>
          <div style={S(mono + "display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:10.5px;letter-spacing:0.14em;color:var(--imut)")}>
            <span style={S("display:flex;align-items:center;gap:8px")}><span style={S("width:8px;height:8px;background:#FF8F3F")} />DECISION</span>
            <span>{w.date}</span>
          </div>
          <div style={S(`margin-top:16px;font-weight:600;font-size:${w.qfs};line-height:1.12;letter-spacing:-0.03em;text-wrap:balance`)}>{w.q}</div>
          <div style={S(mono + "margin-top:18px;padding-top:11px;border-top:1px solid var(--iline);display:flex;justify-content:space-between;gap:10px;font-size:10.5px;color:var(--imut)")}><span>you · ~/{w.proj}</span><span>{w.time}</span></div>
        </div>
      )}

      {w.isCommit && (
        <div className="hv-card" style={S(mono + "border-radius:12px;background:var(--card);border:1px solid var(--cline);box-shadow:0 24px 60px -30px var(--shc);padding:12px 16px 13px;transition:border-color .2s")}>
          <div style={S("display:flex;justify-content:space-between;gap:10px;font-size:10.5px;letter-spacing:0.1em;color:var(--cmut)")}><span>GIT COMMIT · ~/{w.proj}</span><span>{w.date}</span></div>
          <div style={S("margin-top:9px;display:flex;align-items:center;gap:10px;font-size:13px;color:var(--cink)")}>
            <span style={S("flex:none;width:11px;height:11px;border-radius:50%;border:2px solid #FF8F3F")} />
            <span style={S("flex:none;color:var(--cacc)")}>{w.sha}</span>
            <span style={S("min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap")}>{w.msg}</span>
          </div>
        </div>
      )}

      {w.isPr && (
        <div className="hv-card" style={S("border-radius:12px;background:var(--card);border:1px solid var(--cline);box-shadow:0 24px 60px -30px var(--shc);padding:15px 18px;transition:border-color .2s")}>
          <div style={S(mono + "display:flex;justify-content:space-between;gap:10px;font-size:10.5px;letter-spacing:0.1em;color:var(--cmut)")}><span>PULL REQUEST · ~/{w.proj}</span><span>{w.date}</span></div>
          <div style={S("margin-top:11px;font-weight:600;font-size:18px;line-height:1.22;letter-spacing:-0.025em;color:var(--cink);text-wrap:balance")}><span style={S(mono + "font-weight:400;font-size:14px;letter-spacing:0;color:var(--cmut)")}>{w.num} </span>{w.t}</div>
          <div style={S(mono + "margin-top:13px;display:flex;align-items:center;gap:10px;font-size:11px")}>
            <span style={S("padding:4px 10px;border-radius:999px;background:#FF8F3F;color:#0E0D0C;letter-spacing:0.12em")}>{w.st}</span>
            <span style={S("color:var(--cmut)")}>{w.diff}</span>
          </div>
        </div>
      )}

      {w.isCal && (
        <div style={S("border-radius:12px;overflow:hidden;background:var(--card);border:1px solid var(--cline);box-shadow:0 24px 60px -30px var(--shc);text-align:center")}>
          <div style={S(mono + "padding:9px 0;background:var(--hot);color:var(--hink);font-size:11px;letter-spacing:0.18em")}>{w.wd} · {w.mon}</div>
          <div style={S("padding:12px 0 0;font-weight:300;font-size:72px;line-height:1;letter-spacing:-0.05em;color:var(--cink)")}>{w.day}</div>
          <div style={S(mono + "padding:8px 14px 16px;font-size:10.5px;line-height:1.5;color:var(--cmut)")}>{w.ev}</div>
        </div>
      )}

      {w.isMsg && (
        <div style={S("display:flex;flex-direction:column;align-items:flex-start;gap:8px")}>
          <div style={S(mono + "font-size:10.5px;letter-spacing:0.12em;color:var(--mut)")}>YOU · {w.date} · {w.time}</div>
          <div style={S("padding:14px 18px;border-radius:22px 22px 22px 6px;background:var(--hot);color:var(--hink);font-weight:500;font-size:18px;line-height:1.32;letter-spacing:-0.015em;text-wrap:pretty;box-shadow:0 24px 60px -30px var(--shc)")}>{w.t}</div>
          {w.hasReply && (
            <div style={S("align-self:flex-end;max-width:90%;display:grid;grid-template-columns:14px minmax(0,1fr);gap:6px;padding:11px 15px;border-radius:18px 18px 6px 18px;background:var(--card);border:1px solid var(--cline);color:var(--cink);font-size:14px;line-height:1.45;box-shadow:0 24px 60px -30px var(--shc)")}><span style={S("color:#FF8F3F")}>●</span><span>{w.reply}</span></div>
          )}
        </div>
      )}

      {w.isMoment && (
        <div style={S("border-radius:8px;background:var(--card);border:1px solid var(--cline);box-shadow:0 30px 70px -28px var(--shc);padding:12px 12px 18px")}>
          <div style={S("border-radius:4px;background:var(--inv);color:var(--iink);padding:14px 16px 16px;height:164px;display:flex;flex-direction:column;justify-content:space-between")}>
            <div style={S(mono + "display:flex;justify-content:space-between;gap:8px;font-size:10.5px;letter-spacing:0.14em;color:var(--imut)")}><span>{w.wd} {w.date}</span><span>~/{w.proj}</span></div>
            <div style={S("font-weight:300;font-size:66px;line-height:0.9;letter-spacing:-0.055em")}>{w.time}</div>
          </div>
          <div style={S("margin:14px 4px 0;font-weight:500;font-size:16.5px;line-height:1.36;letter-spacing:-0.015em;color:var(--cink);text-wrap:pretty")}>“{w.q}”</div>
        </div>
      )}

      {w.isWall && (
        <div style={S("position:relative;border-radius:16px;background:rgba(17,27,51,0.55);border:1px solid rgba(230,233,240,0.14);padding:28px 34px 34px")}>
          <div style={S(mono + "display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:22px;font-size:11px;letter-spacing:0.14em;color:#9AA3B5")}><span>~/LEDGER-WEB · 2026</span><span style={S("display:flex;align-items:center;gap:8px")}><span style={S("width:9px;height:9px;border-radius:2px;background:#FF8F3F")} />RELEASE NOTES</span></div>
          <div style={S(`display:flex;flex-direction:${w.wallDir};gap:${w.wallGap}`)}>
            {w.months.map(m => (
              <div key={m.name} style={S("width:428px")}>
                <div style={S("margin-bottom:12px;font-weight:600;font-size:22px;letter-spacing:-0.03em;color:#E6E9F0")}>{m.name}</div>
                <div style={S(mono + "display:grid;grid-template-columns:repeat(7,56px);gap:6px;margin-bottom:8px;font-size:10px;letter-spacing:0.1em;color:#6F7889")}>{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i}>{d}</span>)}</div>
                <div style={S("display:grid;grid-template-columns:repeat(7,56px);grid-auto-rows:52px;gap:6px")}>
                  {m.cells.map((c, i) => (
                    <div key={i} data-hot={c.hot} style={S(mono + `border-radius:7px;padding:6px 7px;display:flex;flex-direction:column;justify-content:space-between;background:${c.bg};border:1px solid ${c.bd}`)}>
                      <span style={S(`font-size:11px;color:${c.col}`)}>{c.d}</span>
                      <span style={S(`font-size:9px;line-height:1;letter-spacing:1px;color:${c.dc}`)}>{c.dots}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {w.isPill && (
        <div style={S("display:flex;justify-content:center")}>
          <div style={S(mono + "display:flex;align-items:center;gap:10px;padding:10px 16px;border-radius:999px;background:#0B0C0F;border:1.5px solid #FF8F3F;box-shadow:0 0 0 4px rgba(255,143,63,0.16),0 0 54px rgba(255,143,63,0.55);font-size:13px;color:#EDE9E2;white-space:nowrap")}><span style={S("color:#FF8F3F")}>›</span>{w.t}</div>
        </div>
      )}

      {w.hasTag && (
        <>
          <div data-tag="a" style={S(mono + "position:absolute;left:0;bottom:calc(100% + 12px);display:flex;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;border:1px solid rgba(255,143,63,0.7);background:#0B0C0F;font-size:12.5px;letter-spacing:0.14em;color:#FF8F3F;white-space:nowrap;opacity:0;pointer-events:none")}><span style={S("width:7px;height:7px;border-radius:50%;background:#FF8F3F")} />{w.tagA}</div>
          <div data-tag="b" style={S(mono + "position:absolute;left:0;bottom:calc(100% + 12px);display:flex;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;border:1px solid #FF8F3F;background:#FF8F3F;font-size:12.5px;letter-spacing:0.14em;color:#0B0C0F;white-space:nowrap;opacity:0;pointer-events:none")}>{w.tagB}</div>
        </>
      )}

      {w.hang && <div style={S("position:absolute;left:50%;top:-14px;width:12px;height:30px;margin-left:-6px;border-radius:3px;background:var(--fg)")} />}
      <div data-glow="1" style={S(`position:absolute;inset:-1px;border-radius:${w.rad};border:1.5px solid #FF8F3F;box-shadow:0 0 0 4px rgba(255,143,63,0.16),0 0 60px rgba(255,143,63,0.45);opacity:0;pointer-events:none;transition:opacity .4s`)} />
    </div>
  );
}
