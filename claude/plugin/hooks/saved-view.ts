import type { EngineInterface } from 'claude-code'
import { addNew, lastNo, offerButtons, offersFrom, setOffers, sortNew, undoNo, waitingOffers, type Have, type Offer } from './repeats-live'
import { memhole } from './run'

type Drawn = Parameters<EngineInterface['ui']['resolve']>[0]
type Row = { kind: string; name: string; scope: string; path: string; saved?: string; health?: string; disabled?: boolean; about?: string }

let rows: Row[] = []
let project = ''
let isLoading = false
let isLooking = false
let failed = ''
let armed: string | undefined
const receipts = new Set<number>()

function redraw($: EngineInterface, change: () => void) {
  change()
  $.ui.invalidate('ui.render')
}

const said = (err: unknown) => `mem: ${err instanceof Error ? err.message : String(err)}`

const unsorted = () => waitingOffers().filter(o => o.unsorted)
const sorting = () => waitingOffers().filter(o => o.sorting)

async function loadNew($: EngineInterface) {
  redraw($, () => { isLooking = true })
  let have: Have[] | undefined
  try {
    const due = await memhole($, ['repeats', 'due', '--now', '--project', project])
    addNew($, due)
    have = ((due as { have?: Have[] }).have ?? [])
  } catch (err) {
    $.ui.log(`mem: the new repeats were not read: ${String(err)}`, { to: 'debug' })
  } finally {
    redraw($, () => { isLooking = false })
  }
  if (!have) return
  const got = await sortNew($, have)
  if (got.drafted || got.unsure || got.empty) $.ui.toast(`mem: sorted ${got.drafted + got.unsure + got.empty}: ${got.drafted} drafted, ${got.unsure} unsure, ${got.empty} with no draft`)
}

export async function loadSaved($: EngineInterface, fresh = false) {
  redraw($, () => { isLoading = true; failed = ''; armed = undefined; if (fresh) receipts.clear() })
  try {
    project = await $.session.cwd()
    const got = (await memhole($, ['saved', '--project', project])) as { rows?: Row[]; waiting?: unknown }
    const all = got.rows ?? []
    const used = all.filter(r => !r.disabled)
    rows = [...used.filter(r => r.saved), ...used.filter(r => !r.saved), ...all.filter(r => r.disabled)]
    const listed = offersFrom({ list: got.waiting }), ids = new Set(listed.map(o => o.id))
    setOffers($, [...listed, ...(fresh ? sorting() : unsorted()).filter(o => !ids.has(o.id))])
  } catch (err) {
    failed = said(err)
    fresh = false
  } finally {
    redraw($, () => { isLoading = false })
  }
  if (fresh) void loadNew($)
}

async function open($: EngineInterface, row: Row) {
  redraw($, () => { armed = undefined })
  await memhole($, ['saved', 'open', row.path, '--project', project]).catch(err => $.ui.toast(said(err)))
}

async function toggle($: EngineInterface, row: Row) {
  redraw($, () => { armed = undefined })
  try {
    await memhole($, ['saved', row.disabled ? 'enable' : 'disable', row.path, '--project', project])
    $.ui.toast(row.disabled ? `mem: ${row.name} is in use again` : `mem: moved ${row.name} to the stash`)
    await loadSaved($)
  } catch (err) {
    $.ui.toast(said(err))
  }
}

function edit($: EngineInterface, row: Row) {
  redraw($, () => { armed = undefined })
  void $.prompt.fill({ text: `edit ${row.path}: `, mode: 'insert' })
}

async function remove($: EngineInterface, row: Row) {
  if (armed !== row.path) return redraw($, () => { armed = row.path })
  redraw($, () => { armed = undefined })
  try {
    await memhole($, ['saved', 'remove', row.path, '--yes', '--project', project])
    redraw($, () => { rows = rows.filter(r => r.path !== row.path) })
    $.ui.toast(`mem: removed ${row.path}`)
  } catch (err) {
    $.ui.toast(said(err))
  }
}

const kindWord = (kind: string) => (kind === 'workflow' ? 'skill' : kind)

const draftName = (o: Offer) => (o.sorting ? 'sorting...' : o.plain ? 'no draft' : o.unsorted ? 'not sorted' : o.name)
const asked = (o: Offer) => `${o.chats} chats${o.asks > o.chats ? `, ${o.asks} times` : ''}`

export function savedTree($: EngineInterface, e: Drawn) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const field = (key: string, label: string, value: string, dim = false) =>
    h(Box, { key, flexDirection: 'row', gap: 1 },
      h(Box, { width: 7, flexShrink: 0 }, h(Text, { dimColor: true }, label)),
      h(Box, { flexGrow: 1, flexShrink: 1 }, h(Text, { wrap: 'wrap', dimColor: dim }, value)))
  if (isLoading) return h(Text, { dimColor: true }, 'Reading your repeats...')
  if (failed) return h(Text, { color: 'red' }, failed)
  const all = waitingOffers(), no = lastNo()
  const isUnsure = (o: Offer) => !!o.unsure || !!o.plain
  const drafts = all.filter(o => !isUnsure(o)), unsure = all.filter(isUnsure)
  const on = rows.filter(r => !r.disabled), off = rows.filter(r => r.disabled)
  const fileRow = (r: Row) => {
    const i = rows.indexOf(r)
    return h(Box, { key: `row-${i}`, flexDirection: 'column', marginBottom: 1 },
      h(Text, { bold: true, dimColor: r.disabled }, r.name),
      field(`kind-${i}`, 'Kind', kindWord(r.kind)),
      ...(r.about ? [field(`about-${i}`, 'Does', r.about)] : []),
      field(`scope-${i}`, 'For', r.scope),
      ...(r.saved ? [field(`saved-${i}`, 'Saved', r.saved)] : []),
      ...(r.health ? [field(`health-${i}`, 'Health', r.health)] : []),
      h(Box, { key: `buttons-${i}`, flexDirection: 'row', gap: 1 },
        ...(r.disabled ? [] : [
          h(Button, { key: `open-${i}`, label: 'Open', onPress: () => void open($, r) }),
          h(Button, { key: `edit-${i}`, label: 'Edit', dimColor: true, onPress: () => edit($, r) }),
        ]),
        h(Button, { key: `toggle-${i}`, label: r.disabled ? 'On' : 'Off', dimColor: true, onPress: () => void toggle($, r) }),
        h(Button, { key: `remove-${i}`, label: armed === r.path ? 'Delete it for good?' : 'Remove', dimColor: armed !== r.path, onPress: () => void remove($, r) }),
      ),
    )
  }
  const section = (key: string, title: string) => h(Text, { key, bold: true, underline: true }, title)
  const draftCard = (o: Offer) => {
    const hasFile = !o.sorting && !o.plain && !o.unsorted
    const open = receipts.has(o.id)
    return h(Box, { key: `offer-${o.id}`, flexDirection: 'column', marginBottom: 1 },
      ...(hasFile ? [
        h(Text, { bold: true }, o.name),
        field(`kind-${o.id}`, 'Kind', kindWord(o.kind)),
        ...(o.about ? [field(`about-${o.id}`, 'Does', o.about)] : []),
      ] : [
        h(Text, { wrap: 'wrap', dimColor: true }, `"${o.text}"`),
        field(`state-${o.id}`, 'Draft', draftName(o), true),
      ]),
      ...(hasFile && !open ? [] : [field(`asked-${o.id}`, 'Asked', asked(o), true)]),
      ...(hasFile && open ? [field(`ask-${o.id}`, 'Ask', `"${o.text}"`, true)] : []),
      h(Box, { key: `buttons-${o.id}`, flexDirection: 'row', gap: 1 },
        ...offerButtons($, e, o, () => void loadSaved($)),
        ...(hasFile ? [h(Button, { key: `why-${o.id}`, label: open ? 'Hide why' : 'Why', dimColor: true, onPress: () => redraw($, () => { if (open) receipts.delete(o.id); else receipts.add(o.id) }) })] : []),
      ),
    )
  }
  return h(
    Box,
    { flexDirection: 'column' },
    section('drafts', `Drafts · ${drafts.length}`),
    ...(drafts.length ? [] : [h(Text, { dimColor: true }, 'Nothing waits for your answer.')]),
    ...(no ? [h(Box, { key: 'undo-no', flexDirection: 'column', marginBottom: 1 },
      h(Text, { wrap: 'wrap', dimColor: true }, `You said no to "${no.text}"`),
      h(Button, { key: 'undo-no-button', label: 'Undo', onPress: () => void undoNo($).then(back => { if (back) void loadSaved($, true) }) }))] : []),
    ...drafts.map(draftCard),
    ...(isLooking ? [h(Text, { dimColor: true }, 'Looking for new repeats...')] : []),
    ...(unsure.length ? [
      section('unsure', `Unsure · ${unsure.length}`),
      h(Box, { key: 'unsure-note', marginBottom: 1 }, h(Text, { dimColor: true, wrap: 'wrap' }, "Review the judge's draft where available, or dismiss the repeat.")),
      ...unsure.map(draftCard),
    ] : []),
    section('in-use', `In use · ${on.length}`),
    ...(on.length ? [] : [h(Text, { dimColor: true }, 'Nothing is in use.')]),
    ...on.map(fileRow),
    section('stash', `Stash · ${off.length}`),
    ...(off.length ? [] : [h(Text, { dimColor: true }, 'Nothing is in the stash.')]),
    ...off.map(fileRow),
  )
}
