import type { EngineInterface, Register, SessionMessage } from 'claude-code'
import { registerPane } from './pane'
import { checkRepeats, notePrompt } from './repeats-live'

const READ_TOOLS = /^mcp__plugin_memhole_memhole__memory_(search|rerank|zoom|about|repeats|stats)$/
const PRIVATE_TOOL = /^mcp__plugin_memhole_memhole__memory_private$/
const MARK_TOOL = /^mcp__plugin_memhole_memhole__memory_repeats_mark$/

const CHAIN_TOOLS = /^mcp__plugin_memhole_memhole__memory_(search|zoom|about)$/
const CHAIN_TOOLS_EVER = /^mcp__plugin_(?:memhole_memhole|mem_memory-search)__memory_(search|zoom|about)$/

const KEEP_HITS =
  'This conversation used memory_search, memory_zoom or memory_about. For each result it relied ' +
  'on, keep the hit id, its date and the fact it supported in the summary, word for word. Never ' +
  'replace a hit with a paraphrase: the next turn zooms the id to read it again.'

const SEARCH_TOOL = 'mcp__plugin_memhole_memhole__memory_search'

export const USE_FIRST = {
  id: 'memhole:use-first',
  scope: 'session',
  text: [
    'Before you answer a question or start a task, call the memory_search tool on its topic and read the hits. Skip this only for a greeting or a one-word reply.',
    'Memory holds every past session, so the answer may already be there. Search the web or the code after memory, never before.',
    'If memory_search is not in your tool list, load it with ToolSearch first.',
  ].join('\n'),
} as const

const HANDLE = /@mem:(?:(\d+)\b|"([^"]+)")/g
const MAX_HANDLES = 3

export type Handle = { kind: 'zoom'; id: string } | { kind: 'search'; query: string }

const PAST_WORK = /\b(last time|earlier|previously|we did|we tried|we had|we found|we decided|we figured|you said|remember when|used to|yesterday|last (week|session|night)|did we|have we|didn't we)\b/i

let turnCalls = { searches: 0, zooms: 0, other: 0 }
let isPastWork = false

const CHECKPOINT_SKILL = /^(memhole:)?checkpoint$/

let isStale = false
let refreshing: Promise<unknown> | undefined
let label: string | undefined

function setLabel($: EngineInterface, text: string) {
  label = text
  $.ui.invalidate('ui.render')
}

const STILL_RUNNING = 75
const INSTALLING = 3
const RETRY_MS = 30_000

function reason(ran: { stdout: string; stderr: string; exitCode: number | null }): string {
  try {
    const said = JSON.parse(ran.stdout) as { error?: unknown }
    if (typeof said?.error === 'string') return said.error
  } catch {  }
  return ran.stderr.trim() || `exit ${ran.exitCode}`
}

function refresh($: EngineInterface): Promise<unknown> {
  if (refreshing) return refreshing
  isStale = false
  setLabel($, 'mem: indexing')
  const sweep = $.session.id().then(chat => $.process.run(['node', `${$.plugin.root}/scripts/entry.mjs`, 'request-sweep', '--wait', '--timeout', '570', '--chat', chat], {
    cwd: $.plugin.root,
    timeoutMs: 600_000,
  }))
    .then(
      async ran => {
        if (ran.exitCode === STILL_RUNNING) return void $.clock.after(RETRY_MS, () => void refresh($))
        if (ran.exitCode === INSTALLING) {
          setLabel($, 'mem: installing')
          return void $.clock.after(RETRY_MS, () => void refresh($))
        }
        const at = new Date(await $.clock.now()).toTimeString().slice(0, 5)
        setLabel($, ran.exitCode === 0 ? `mem ✓ ${at}` : 'mem: index failed')
        if (ran.exitCode === 0) void checkRepeats($)
        if (ran.exitCode === 0) {
          dropDue = ran.stdout.includes('"drop":true')
          if (dropDue) void dropCopies($)
        }
      },
      () => setLabel($, 'mem: index failed'),
    )
    .finally(() => {
      refreshing = undefined
      if (isStale) void refresh($)
    })
  refreshing = sweep
  return sweep
}

export function handles(text: string): Handle[] {
  const found = new Map<string, Handle>()
  for (const [whole, id, query] of text.matchAll(HANDLE)) {
    if (found.size === MAX_HANDLES) break
    found.set(whole, id ? { kind: 'zoom', id } : { kind: 'search', query: (query ?? '').trim() })
  }
  return [...found.values()].filter(h => h.kind === 'zoom' || h.query)
}

async function resolveHandle($: EngineInterface, handle: Handle): Promise<string> {
  const args = handle.kind === 'zoom' ? ['zoom', handle.id] : ['--k', '5', '--', handle.query]
  const typed = handle.kind === 'zoom' ? `@mem:${handle.id}` : `@mem:"${handle.query}"`
  const ran = await $.process.run(['node', `${$.plugin.root}/scripts/entry.mjs`, 'memhole', ...args], {
    cwd: $.plugin.root,
    timeoutMs: 60_000,
    env: { MEMHOLE_TRAIL_CHAT: await $.session.id() },
  })
  if (ran.exitCode !== 0) return `mem: ${typed} did not resolve: ${reason(ran)}`
  return `mem: the person typed ${typed}; memhole returned:

${ran.stdout.trim()}`
}

export function memoryLine(calls: typeof turnCalls, pastWork: boolean): string | undefined {
  const total = calls.searches + calls.zooms + calls.other
  if (total === 0) return pastWork ? 'history not consulted' : undefined
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : (one.endsWith('h') ? 'es' : 's')}`
  const parts = [count(calls.searches, 'search'), count(calls.zooms, 'zoom')]
  if (calls.other) parts.push(`${calls.other} other`)
  return `memory: ${parts.join(', ')}`
}

const DELETED = '[removed]'
const DROP_NOTE = 'memhole: take out the forgotten text'
let dropping = false
let applied: string[] | undefined
let askedAgain = false
let dropDue = false

async function liveDrop($: EngineInterface, verb: 'match' | 'done', stdin: string) {
  return $.process.run(['node', `${$.plugin.root}/scripts/entry.mjs`, 'live-drop', await $.session.id(), verb], {
    cwd: $.plugin.root,
    timeoutMs: 120_000,
    stdin,
  })
}

export async function withoutCopies($: EngineInterface, messages: readonly SessionMessage[]): Promise<{ messages: readonly SessionMessage[]; events?: string[] } | undefined> {
  let found: { texts: number[]; calls: string[]; events?: string[] }
  try {
    const ran = await liveDrop($, 'match', JSON.stringify({
      texts: messages.map(m => m.text),
      ids: messages.map(m => [...m.toolUses, ...(m.toolResults ?? [])].map(t => t.tool_use_id)),
    }))
    if (ran.exitCode !== 0) return undefined
    found = JSON.parse(ran.stdout)
  } catch { return undefined }
  const events = found.events?.length ? found.events : undefined
  const texts = new Set(found.texts), calls = new Set(found.calls)
  if (!texts.size && !calls.size) return { messages, events }
  return { events, messages: messages.map((m, i) => {
    const uses = m.toolUses.some(u => calls.has(u.tool_use_id))
    const results = (m.toolResults ?? []).some(r => calls.has(r.tool_use_id))
    if (!texts.has(i) && !uses && !results) return m
    return {
      role: m.role,
      text: texts.has(i) ? DELETED : m.text,
      toolUses: m.toolUses.map(u => calls.has(u.tool_use_id)
        ? { tool_use_id: u.tool_use_id, tool: u.tool, input: {}, text: DELETED, ...(u.isError ? { isError: true as const } : {}) }
        : u),
      ...(m.toolResults ? {
        toolResults: m.toolResults.map(r => calls.has(r.tool_use_id) ? { tool_use_id: r.tool_use_id, isError: r.isError, text: DELETED } : r),
      } : {}),
    }
  }) }
}

async function dropCopies($: EngineInterface) {
  if (dropping) return void (askedAgain = true)
  dropping = true
  askedAgain = false
  applied = undefined
  try {
    await $.command.run({ command: 'compact', args: DROP_NOTE })
    if (applied) {
      await liveDrop($, 'done', JSON.stringify({ events: applied }))
    }
  } catch {  } finally {
    dropping = false
  }
  if (askedAgain && dropDue) void dropCopies($)
}

function compactInstructions(messages: readonly SessionMessage[], instructions?: string) {
  const searched = messages.some(m => m.toolUses.some(u => CHAIN_TOOLS_EVER.test(u.tool)))
  if (!searched) return instructions
  return instructions ? `${instructions}\n\n${KEEP_HITS}` : KEEP_HITS
}

export const register: Register = on => {
  registerPane(on)

  on('tool.check', { tool: READ_TOOLS }, async ($, e, next) => {
    const decided = await next(e)
    const byMode = decided.decision === 'ask' && decided.rule === undefined && decided.hook === undefined
    return byMode ? { decision: 'allow', reason: 'mem: reads the local index only' } : decided
  })

  on('tool.check', { tool: PRIVATE_TOOL }, async ($, e, next) => {
    const decided = await next(e)
    const byMode = decided.decision === 'ask' && decided.rule === undefined && decided.hook === undefined
    return byMode ? { decision: 'allow', reason: 'mem: marks this chat private and deletes nothing' } : decided
  })

  on('tool.check', { tool: MARK_TOOL }, async ($, e, next) => {
    const decided = await next(e)
    const byMode = decided.decision === 'ask' && decided.rule === undefined && decided.hook === undefined
    return byMode ? { decision: 'allow', reason: 'mem: records a verdict in repeats.json and touches no chat' } : decided
  })

  on('tool.describe', { tool: new RegExp(`${CHAIN_TOOLS.source}|${PRIVATE_TOOL.source}`) }, async ($, e, next) => {
    const described = await next(e)
    return { ...described, isDeferred: false }
  })

  on('turn.start', ($, e, next) => {
    turnCalls = { searches: 0, zooms: 0, other: 0 }
    isPastWork = PAST_WORK.test(e.text)
    return next(e)
  })

  on('tool.call', { tool: READ_TOOLS }, ($, e, next) => {
    if (e.tool.endsWith('memory_search')) turnCalls.searches++
    else if (e.tool.endsWith('memory_zoom')) turnCalls.zooms++
    else turnCalls.other++
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    isStale = true
    $.clock.after(0, () => void refresh($))
    const done = await next(e)
    const line = e.reason === 'answer' ? memoryLine(turnCalls, isPastWork) : undefined
    return line ? { ...done, text: line } : done
  })

  on('tool.call', { tool: SEARCH_TOOL }, async ($, e, next) => {
    if (isStale || refreshing) await refresh($)
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    notePrompt(e)
    const typed = handles(e.text)
    if (!typed.length) return next(e)
    const blocks = await Promise.all(
      typed.map(handle => resolveHandle($, handle).catch(err => `mem: a handle did not resolve: ${String(err)}`)),
    )
    return next({ ...e, context: [...(e.context ?? []), ...blocks] })
  })

  on('ui.render', { component: 'SessionMode' }, ($, e, next) =>
    label ? next({ ...e, props: { ...e.props, modes: [...e.props.modes, label] } }) : next(e),
  )

  on('skill.prompt', { skill: CHECKPOINT_SKILL }, async ($, e, next) => {
    const done = await next(e)
    const ran = await $.process.run(
      ['node', `${$.plugin.root}/scripts/entry.mjs`, 'checkpoint-facts', await $.session.cwd(), await $.session.id()],
      { cwd: $.plugin.root, timeoutMs: 20_000 },
    ).catch(() => undefined)
    return ran?.exitCode === 0 && ran.stdout.trim() ? { text: `${ran.stdout.trim()}

${done.text}` } : done
  })

  on('prompt.compose', async ($, e, next) => {
    const { sections } = await next(e)
    return sections.some(s => s.id === USE_FIRST.id) ? { sections } : { sections: [...sections, USE_FIRST] }
  })

  on('session.compact', async ($, e, next) => {
    const ours = dropping && e.trigger === 'manual' && e.instructions === DROP_NOTE && e.agentId === undefined
    if (dropDue && !ours && e.trigger === 'precompute') return { skip: 'memhole: a forgotten copy waits to be dropped' }
    const found = dropDue || ours ? await withoutCopies($, e.messages) : { messages: e.messages }
    if (ours) {
      if (!found) return { skip: 'memhole: could not match the forgotten copies; the next sweep tries again' }
      applied = found.events
      return { messages: found.messages }
    }
    const messages = found?.messages ?? e.messages
    const instructions = compactInstructions(e.messages, e.instructions)
    return messages === e.messages && instructions === e.instructions ? next(e) : next({ ...e, messages, instructions })
  })
}
