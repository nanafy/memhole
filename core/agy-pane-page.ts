export const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>memhole</title>
<script src="/preload.js"></script>
<style>
:root { color-scheme: light dark;
  --m-bg: #F4F2EE; --m-fg: #0E0D0C; --m-mut: #5F5B55; --m-line: rgba(14,13,12,.14); --m-line2: rgba(14,13,12,.28);
  --m-card: #FAF9F6; --m-acc: #B8480D; --m-on-acc: #FBFAF7; --m-hover: rgba(14,13,12,.05); }
@media (prefers-color-scheme: dark) { :root {
  --m-bg: #0B0C0F; --m-fg: #ECE9E3; --m-mut: #9C978F; --m-line: rgba(244,242,238,.14); --m-line2: rgba(244,242,238,.28);
  --m-card: #131419; --m-acc: #FF8F3F; --m-on-acc: #0B0C0F; --m-hover: rgba(244,242,238,.07); } }
:root { --bg: var(--background, var(--m-bg)); --fg: var(--foreground, var(--m-fg)); --mut: var(--muted-foreground, var(--m-mut));
  --line: var(--border, var(--m-line)); --line2: var(--m-line2); --card: var(--card-background, var(--m-card));
  --acc: var(--primary, var(--m-acc)); --on-acc: var(--primary-foreground, var(--m-on-acc)); --hover: var(--m-hover);
  --sans: var(--font-family, "Segoe UI Variable Text", "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif);
  --mono: "Cascadia Mono", Consolas, ui-monospace, "SF Mono", Menlo, monospace; }
* { box-sizing: border-box; }
body { margin: 0; font: 13.5px/1.45 var(--sans); background: var(--bg); color: var(--fg); -webkit-font-smoothing: antialiased; }
.wrap { max-width: 640px; margin: 0 auto; }
header { position: sticky; top: 0; z-index: 2; background: var(--bg); border-bottom: 1px solid var(--line); }
header .wrap { position: relative; display: flex; flex-direction: column; gap: 3px; padding: 12px 16px 11px; }
.bar1 { display: flex; align-items: center; gap: 10px; }
.dot { width: 12px; height: 12px; border-radius: 50%; background: var(--fg); flex: none; }
h1 { margin: 0; flex: 1; min-width: 0; font-size: 15px; line-height: 1.3; font-weight: 600; letter-spacing: -.005em; }
h1 span { font-weight: 400; color: var(--mut); }
#project, #looking { padding-left: 22px; font: 12px/1.4 var(--mono); color: var(--mut); overflow-wrap: anywhere; }
#looking { font-size: 11.5px; color: var(--acc); display: none; }
.slide { position: relative; height: 2px; overflow: hidden; }
.slide::after { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 30%; background: var(--acc); animation: slide 1.1s cubic-bezier(.4,0,.2,1) infinite; }
header .slide { position: absolute; left: 0; right: 0; bottom: -1px; display: none; }
.looking #looking, .looking header .slide { display: block; }
@keyframes slide { 0% { transform: translateX(-110%); } 100% { transform: translateX(360%); } }
@media (prefers-reduced-motion: reduce) { .slide::after { animation: none; left: 35%; } }
main { padding: 0 16px 8px; }
section { display: flex; flex-direction: column; gap: 8px; padding: 22px 0 4px; }
h2 { display: flex; align-items: baseline; gap: 8px; margin: 0; padding: 0 2px 2px; font-size: 15px; line-height: 1.3; font-weight: 600; }
h2 span { font: 12px var(--mono); color: var(--mut); }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 12px 10px 10px 14px; display: flex; flex-direction: column; gap: 5px; }
.top { display: flex; align-items: flex-start; gap: 10px; padding-right: 4px; }
.name { margin: 0; flex: 1; min-width: 0; font: 600 13px/1.4 var(--mono); overflow-wrap: anywhere; }
.kind { flex: none; font: 11px/1 var(--mono); color: var(--mut); border: 1px solid var(--line); border-radius: 3px; padding: 3px 6px 4px; margin-top: 1px; }
.does { margin: 0; padding-right: 4px; text-wrap: pretty; overflow-wrap: anywhere; }
.btns { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 5px; }
button { height: 32px; padding: 0 12px; border: 1px solid var(--line2); border-radius: 4px; background: transparent; color: var(--fg);
  font: 500 13px/1 var(--sans); cursor: pointer; }
button:hover { background: var(--hover); }
button:focus-visible { outline: 2px solid var(--acc); outline-offset: 2px; }
button.main { padding: 0 16px; border-color: var(--acc); background: var(--acc); color: var(--on-acc); font-weight: 600; }
button.main:hover { filter: brightness(1.1); }
button.why { margin-left: auto; padding: 0 8px; border-color: transparent; color: var(--mut); font: 500 12px/1 var(--mono); }
button.quiet { margin-left: auto; padding: 0 10px; border-color: transparent; color: var(--mut); }
button.why:hover, button.quiet:hover { color: var(--fg); }
button.warn { margin-left: auto; border-color: var(--acc); color: var(--acc); font-weight: 600; }
button.more { align-self: flex-start; padding: 0 4px; border: 0; font: 500 12px/1 var(--mono); text-decoration: underline; text-underline-offset: 4px; text-decoration-color: var(--line2); }
button.more:hover { background: transparent; color: var(--acc); }
.said { margin: 5px 4px 2px 0; padding-top: 10px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 5px; }
.meta { font: 11.5px/1.5 var(--mono); color: var(--mut); overflow-wrap: anywhere; }
.quote { margin: 0; text-wrap: pretty; overflow-wrap: anywhere; }
.loose { border: 1px solid var(--line); border-radius: 6px; padding: 9px 10px 9px 14px; display: flex; align-items: center; gap: 12px; }
.loose > div { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.undo { display: flex; align-items: center; gap: 10px; min-height: 42px; padding: 3px 4px 3px 14px; border: 1px dashed var(--line2); border-radius: 6px; }
.undo span { flex: 1; min-width: 0; font-size: 13px; color: var(--mut); overflow-wrap: anywhere; }
.undo b { color: var(--fg); font-weight: 500; }
.undo button { border-color: transparent; font-weight: 600; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--line2); }
.note { margin: 8px 2px 0; font-size: 12.5px; line-height: 1.5; color: var(--mut); text-wrap: pretty; }
.empty { margin: 0; padding: 14px; border: 1px dashed var(--line); border-radius: 6px; font-size: 13px; color: var(--mut); }
dl { margin: 4px 0 0; display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 12px; row-gap: 2px; font: 11.5px/1.5 var(--mono); }
dt { color: var(--mut); }
dd { margin: 0; overflow-wrap: anywhere; text-wrap: pretty; }
dd.hot { color: var(--acc); }
.busy { padding: 28px 0 36px; display: flex; flex-direction: column; gap: 12px; font: 12.5px var(--mono); }
.busy .slide { width: 160px; background: var(--line); }
.err { color: var(--acc); padding: 16px 0; margin: 0; overflow-wrap: anywhere; font: 12.5px/1.5 var(--mono); }
#toast { position: sticky; bottom: 12px; z-index: 3; margin: 8px 12px 12px; padding: 4px 4px 4px 14px; display: none; align-items: center; gap: 10px;
  background: var(--fg); color: var(--bg); border-radius: 6px; box-shadow: 0 8px 24px rgba(0,0,0,.18); }
#toast span { flex: 1; min-width: 0; padding: 6px 0; font: 12px/1.45 var(--mono); overflow-wrap: anywhere; }
#toast button { border: 0; color: var(--bg); font: 500 12px/1 var(--mono); opacity: .7; }
#toast button:hover { opacity: 1; background: transparent; }
</style></head>
<body>
<header><div class="wrap">
  <div class="bar1"><span class="dot"></span><h1>memhole <span>repeats</span></h1><button id="reload" title="Read the lists again">Reload</button></div>
  <div id="project" data-testid="project" title="Project folder"></div>
  <div id="looking" role="status">Looking for new repeats...</div>
  <div class="slide"></div>
</div></header>
<main id="main" class="wrap" data-testid="main"><div class="busy" role="status"><span>Reading your repeats...</span><div class="slide"></div></div></main>
<div class="wrap"><div id="toast" role="status"><span></span><button id="hide">Hide</button></div></div>
<script>
const CONFIG = __MEMHOLE_PANE__;
const SHOWN = 5;
let rows = [], offers = [], fresh = [], looking = false, failed = '', armed = '', lastNo = null, showAll = false;
const open = new Set();
const $ = (t, a = {}, ...kids) => { const e = document.createElement(t); for (const [k, v] of Object.entries(a)) k.startsWith('on') ? e.addEventListener(k.slice(2), v) : e.setAttribute(k, v); for (const k of kids) e.append(k); return e; };
const hideToast = () => { clearTimeout(toast.t); document.getElementById('toast').style.display = 'none'; };
const toast = (t) => { const e = document.getElementById('toast'); e.firstChild.textContent = t; e.style.display = 'flex'; clearTimeout(toast.t); toast.t = setTimeout(hideToast, 5000); };
async function call(action, body = {}) {
  const r = await fetch('/api/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': CONFIG.token }, body: JSON.stringify(body) });
  const got = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(got.error || ('HTTP ' + r.status));
  return got;
}
const kindWord = (k) => (k === 'workflow' ? 'skill' : k);
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const asked = (o) => plural(o.chats, 'chat') + (o.asks > o.chats ? ', ' + plural(o.asks, 'time') : '');
const RULE = /[\\\\/]rules[\\\\/]([a-z0-9-]+)\\.md$/;
const DRAFT = /[\\\\/](workflow|rule|note)[\\\\/]([a-z0-9-]+)\\.md$/;
function offersFrom(list) {
  return (list || []).flatMap((g) => {
    const rule = (RULE.exec(g.file || '') || [])[1];
    if (g.fix && rule) return [{ id: g.id, key: g.key, kind: 'rule', name: rule, about: g.about, chats: g.chats, asks: g.asks, text: g.text, replaces: g.file }];
    const [, kind, name] = DRAFT.exec(g.file || '') || [];
    return (g.mark || '').startsWith('offered') && kind && name ? [{ id: g.id, key: g.key, kind, name, about: g.about, unsure: !!g.unsure, chats: g.chats, asks: g.asks, text: g.text }] : [];
  });
}
async function load(first) {
  armed = ''; failed = '';
  try {
    const got = await call('list');
    const all = got.rows || [], used = all.filter((r) => !r.disabled);
    rows = [...used.filter((r) => r.saved), ...used.filter((r) => !r.saved), ...all.filter((r) => r.disabled)];
    offers = offersFrom(got.waiting);
  } catch (e) { failed = 'mem: ' + e.message; }
  draw();
  if (first && !failed) loadNew();
}
// The new repeats take a pass over every typed message, so they are read after the lists are on screen.
async function loadNew() {
  looking = true; draw();
  try {
    const due = await call('due'), have = new Set(offers.map((o) => o.id));
    fresh = (due.candidates || []).filter((g) => !have.has(g.id)).map((g) => ({ id: g.id, key: g.key, chats: g.chats, asks: g.asks, text: ((g.said || []).at(-1) || {}).text || '', unsorted: true }));
  } catch (e) { toast('mem: the new repeats were not read: ' + e.message); }
  looking = false; draw();
}
async function answer(o, verb) {
  if (verb === 'open') return call('answer', { key: o.key, verb }).catch((e) => toast('mem: ' + e.message));
  offers = offers.filter((x) => x.id !== o.id); fresh = fresh.filter((x) => x.id !== o.id); draw();
  try {
    const got = await call('answer', { key: o.key, verb });
    toast(verb === 'save' ? (o.replaces ? 'mem: updated the rule ' + o.name + ' in ' + got.file : 'mem: saved ' + o.name + ' to ' + got.file)
      : o.replaces ? 'mem: kept the rule ' + o.name + ' as it was' : o.unsorted ? 'mem: said no to "' + o.text.slice(0, 60) + '"' : 'mem: dropped the draft ' + o.name);
    lastNo = verb === 'no' && !o.replaces ? o : null;
    if (got.beam_due) call('beam').catch(() => {});
    if (verb === 'save') await load(false); else draw();
  } catch (e) {
    if (o.unsorted) fresh.unshift(o); else offers.unshift(o);
    toast('mem: ' + e.message + '; the offer is back'); draw();
  }
}
async function undoNo() {
  const o = lastNo;
  try { await call('undo', { id: o.id }); lastNo = null; toast('mem: took back the No to "' + (o.name || o.text.slice(0, 60)) + '"'); await load(true); }
  catch (e) { toast('mem: ' + e.message + '; the No stays'); }
}
async function fileAct(r, action) {
  armed = '';
  try {
    if (action === 'open') return void (await call('open', { path: r.path }));
    await call(action, { path: r.path });
    toast(action === 'remove' ? 'mem: removed ' + r.path : action === 'on' ? 'mem: ' + r.name + ' is in use again' : 'mem: moved ' + r.name + ' to the stash');
    await load(false);
  } catch (e) { toast('mem: ' + e.message); draw(); }
}
// Edit hands the file to the agent's chat: the line goes to the clipboard, and the person pastes it and says what to change.
async function edit(r) {
  armed = ''; draw();
  const line = 'edit ' + r.path + ': ';
  try { await navigator.clipboard.writeText(line); toast('mem: copied. Paste it into ' + CONFIG.agent + ' and say what to change.'); }
  catch { toast(line); }
}
const button = (label, on, cls = '') => $('button', cls ? { class: cls, onclick: on } : { onclick: on }, label);
const head = (name, kind) => $('div', { class: 'top' }, $('h3', { class: 'name' }, name), $('span', { class: 'kind' }, kind));
const stat = (k, v, hot) => [$('dt', {}, k), $('dd', hot ? { class: 'hot' } : {}, v)];
function fileCard(r) {
  const b = [];
  if (!r.disabled) b.push(button('Open', () => fileAct(r, 'open')), button('Edit', () => edit(r)));
  b.push(button(r.disabled ? 'On' : 'Off', () => fileAct(r, r.disabled ? 'on' : 'off')));
  b.push(armed === r.path ? button('Delete it for good?', () => fileAct(r, 'remove'), 'warn') : button('Remove', () => { armed = r.path; draw(); }, 'quiet'));
  // saved.ts writes "N ask(s) since, this does not stop it" or "no asks since"; only the first is a warning.
  const facts = [...stat('applies', r.scope), ...(r.saved ? stat('saved', r.saved) : []), ...(r.health ? stat('health', r.health, !/^no asks/.test(r.health)) : [])];
  return $('article', { class: 'card', 'data-testid': 'file' }, head(r.name, kindWord(r.kind)),
    ...(r.about ? [$('p', { class: 'does' }, r.about)] : []), $('dl', {}, ...facts), $('div', { class: 'btns' }, ...b));
}
function draftCard(o) {
  if (o.unsorted) return $('article', { class: 'loose', 'data-testid': 'draft' },
    $('div', {}, $('p', { class: 'quote' }, '\\u201c' + o.text + '\\u201d'), $('span', { class: 'meta' }, 'not sorted, ' + asked(o))), button('No', () => answer(o, 'no')));
  const isOpen = open.has(o.id);
  return $('article', { class: 'card', 'data-testid': 'draft' }, head(o.name, kindWord(o.kind)), ...(o.about ? [$('p', { class: 'does' }, o.about)] : []),
    $('div', { class: 'btns' }, button('Save', () => answer(o, 'save'), 'main'), button('View', () => answer(o, 'open')), button('No', () => answer(o, 'no')),
      $('button', { class: 'why', 'aria-expanded': String(isOpen), onclick: () => { isOpen ? open.delete(o.id) : open.add(o.id); draw(); } }, isOpen ? 'Hide why \\u25b4' : 'Why \\u25be')),
    ...(isOpen ? [$('div', { class: 'said' }, $('span', { class: 'meta' }, 'Asked in ' + asked(o)), $('p', { class: 'quote' }, '\\u201c' + o.text + '\\u201d'))] : []));
}
const empty = (text) => $('p', { class: 'empty' }, text);
function section(title, count, ...kids) { return $('section', {}, $('h2', {}, title, $('span', {}, count)), ...kids); }
function draw() {
  document.getElementById('project').textContent = CONFIG.project || '';
  document.body.classList.toggle('looking', looking);
  const main = document.getElementById('main'); main.replaceChildren();
  if (failed) return main.append($('p', { class: 'err' }, failed));
  const drafts = offers.filter((o) => !o.unsure), unsure = [...offers.filter((o) => o.unsure), ...fresh];
  const on = rows.filter((r) => !r.disabled), off = rows.filter((r) => r.disabled);
  const undo = lastNo ? [$('div', { class: 'undo' }, $('span', {}, 'You said no to \\u201c', $('b', {}, lastNo.name || lastNo.text), '\\u201d'), button('Undo', undoNo))] : [];
  const shown = showAll ? drafts : drafts.slice(0, SHOWN);
  const more = drafts.length > SHOWN ? [button(showAll ? 'Show fewer' : 'Show ' + (drafts.length - SHOWN) + ' more', () => { showAll = !showAll; draw(); }, 'more')] : [];
  main.append(section('Drafts', drafts.length + ' waiting', ...(lastNo && !lastNo.unsure && !lastNo.unsorted ? undo : []),
    ...(drafts.length ? shown.map(draftCard) : [empty('Nothing waits for your answer.')]), ...more));
  const sorted = unsure.filter((o) => !o.unsorted), loose = unsure.filter((o) => o.unsorted);
  if (unsure.length || (lastNo && (lastNo.unsure || lastNo.unsorted))) main.append(section('Unsure', String(unsure.length),
    ...(lastNo && (lastNo.unsure || lastNo.unsorted) ? undo : []), ...sorted.map(draftCard),
    ...(loose.length ? [$('p', { class: 'note' }, 'Not sorted yet. To sort these, ask ' + CONFIG.agent + " to run memhole's repeats skill.")] : []), ...loose.map(draftCard)));
  main.append(section('In use', String(on.length), ...(on.length ? on.map(fileCard) : [empty('Nothing is in use.')])));
  main.append(section('Stash', String(off.length), ...(off.length ? off.map(fileCard) : [empty('Nothing is in the stash.')])));
}
document.getElementById('reload').addEventListener('click', () => load(true));
document.getElementById('hide').addEventListener('click', hideToast);
load(true);
</script>
</body></html>
`;
