import type { EngineInterface, Register, RenderElement } from 'claude-code'
import { memhole } from './run'
import { loadSaved, savedTree } from './saved-view'

type On = Parameters<Register>[0]

export type Hit = { id: number; ts: string | null; project: string; role: string | null; text: string }

type View =
  | { kind: 'busy'; query: string }
  | { kind: 'hits'; query: string; hits: Hit[] }
  | { kind: 'zoom'; query: string; hits: Hit[]; id: number; text: string }
  | { kind: 'failed'; query: string; text: string }
  | { kind: 'saved' }

const PANE = 'mem'
const SNIPPET_CHARS = 160

let view: View | undefined

function show($: EngineInterface, next: View) {
  view = next
  $.ui.invalidate('ui.render')
}

export function hitsFrom(answer: unknown): Hit[] {
  const list = Array.isArray(answer) ? answer : (answer as { results?: unknown })?.results
  return Array.isArray(list) ? list.filter((h): h is Hit => typeof h?.id === 'number' && typeof h?.text === 'string') : []
}

async function search($: EngineInterface, query: string) {
  show($, { kind: 'busy', query })
  try {
    show($, { kind: 'hits', query, hits: hitsFrom(await memhole($, ['--k', '10', '--', query])) })
  } catch (err) {
    show($, { kind: 'failed', query, text: String(err) })
  }
}

async function zoom($: EngineInterface, from: { query: string; hits: Hit[] }, id: number) {
  try {
    const zoomed = (await memhole($, ['zoom', String(id)])) as { turns?: { id: number; role: string | null; ts: string | null; text: string }[] }
    const text = (zoomed.turns ?? []).map(t => `${t.id === id ? '>' : ' '} ${t.id} ${t.role ?? ''} ${t.ts?.slice(0, 16) ?? ''}\n${t.text}`).join('\n\n')
    show($, { kind: 'zoom', query: from.query, hits: from.hits, id, text })
  } catch (err) {
    show($, { kind: 'failed', query: from.query, text: String(err) })
  }
}

const insert = ($: EngineInterface, id: number) => void $.prompt.fill({ text: `@mem:${id} `, mode: 'insert' })

const oneLine = (text: string) => text.replace(/\s+/g, ' ').slice(0, SNIPPET_CHARS)

const COMMANDS = ['memhole', 'mem']

export const registerPane = (on: On) => {
  on('session.start', async ($, e, next) => {
    for (const name of COMMANDS) {
      const description = name === 'memhole'
        ? 'Search memory: /memhole <words>, or /memhole alone for the selected text; /memhole repeats shows your drafts and saved files'
        : 'The old name of /memhole, kept until 2.0.0'
      await $.command.register({ name, description })
    }
    return next(e)
  })

  for (const command of COMMANDS) on('command.run', { command }, async ($, e) => {
    const word = e.args.trim()
    if (word === 'saved') return { text: 'memhole: this is /memhole repeats now' }
    if (word === 'repeats') {
      show($, { kind: 'saved' })
      void loadSaved($, true)
      await $.ui.open({ id: PANE, title: 'memhole repeats', focus: true })
      return { text: 'memhole: your drafts, and the files you saved, on and off' }
    }
    const query = word || (await $.ui.selection())?.text.trim() || ''
    if (!query) return { text: 'memhole: type /memhole <words>, or select some text and type /memhole.' }
    void search($, query)
    await $.ui.open({ id: PANE, title: 'memhole', focus: true })
    return { text: `memhole: searching "${oneLine(query)}"` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => paneTree($, e) as RenderElement)
}

function paneTree($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0] & { viewport?: { rows: number } }) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const rows = Math.max(4, (e.viewport?.rows ?? 24) - 3)
  if (!view) return h(Text, { dimColor: true }, 'Type /memhole <words> to search.')
  if (view.kind === 'saved') return savedTree($, e)
  if (view.kind === 'busy') return h(Text, { dimColor: true }, `Searching "${oneLine(view.query)}"...`)
  if (view.kind === 'failed') return h(Text, { color: 'red' }, `mem: ${view.text}`)
  if (view.kind === 'zoom') {
    const back = view
    return h(
      Box,
      { flexDirection: 'column' },
      h(Box, { flexDirection: 'row', gap: 1 },
        h(Button, { key: 'back', label: 'Back', hotkey: 'b', onPress: () => show($, { kind: 'hits', query: back.query, hits: back.hits }) }),
        h(Button, { key: 'insert-zoom', label: `Insert @mem:${view.id}`, hotkey: 'i', onPress: () => insert($, back.id) }),
      ),
      h(Text, {}, view.text.split('\n').slice(0, rows - 1).join('\n')),
    )
  }
  const list = view
  if (list.hits.length === 0) return h(Text, { dimColor: true }, `No hits for "${oneLine(list.query)}".`)
  return h(
    Box,
    { flexDirection: 'column' },
    h(Text, { dimColor: true }, `${list.hits.length} hits for "${oneLine(list.query)}"`),
    ...list.hits.slice(0, Math.floor(rows / 2)).map(hit =>
      h(Box, { key: `hit-${hit.id}`, flexDirection: 'column' },
        h(Box, { flexDirection: 'row', gap: 1 },
          h(Button, { key: `zoom-${hit.id}`, label: 'Zoom', onPress: () => void zoom($, list, hit.id) }),
          h(Button, { key: `insert-${hit.id}`, label: 'Insert', dimColor: true, onPress: () => insert($, hit.id) }),
          h(Text, { dimColor: true }, `${hit.id} ${hit.ts?.slice(0, 10) ?? ''} ${hit.project}`),
        ),
        h(Text, {}, oneLine(hit.text)),
      ),
    ),
  )
}
