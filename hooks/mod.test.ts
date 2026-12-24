import { expect, mock, test, type TestBody } from 'claude-code/testing'
import type { RenderElement, SessionMessage } from 'claude-code'
import { USE_FIRST, handles, memoryLine } from './mod'

const TOOL = <N extends string>(name: N) => `mcp__plugin_memhole_memhole__${name}` as const
const PROVIDER = { plugin: 'mcp:memhole', tier: 'user' } as const

test('a read of the index runs without a prompt', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask' }))
  for (const name of ['memory_search', 'memory_timeline', 'memory_rerank', 'memory_zoom', 'memory_about', 'memory_repeats', 'memory_repeats_mark', 'memory_stats', 'memory_private']) {
    const checked = await $.tool.check({ tool: TOOL(name), input: {} })
    expect(checked.decision).toBe('allow')
  }
})

test('a write to the index still asks', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask' }))
  for (const name of ['memory_refresh', 'memory_setup', 'memory_config']) {
    const checked = await $.tool.check({ tool: TOOL(name), input: {} })
    expect(checked.decision).toBe('ask')
  }
})

test('a deny rule on a read still stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'deny', reason: 'denied in settings' }))
  const checked = await $.tool.check({ tool: TOOL('memory_search'), input: {} })
  expect(checked.decision).toBe('deny')
})

test('an ask rule of the person still asks', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask', rule: 'mcp__plugin_memhole_memhole__memory_search' }))
  const checked = await $.tool.check({ tool: TOOL('memory_search'), input: {} })
  expect(checked.decision).toBe('ask')
})

test('the memory chain and memory_private are listed up front, the rest stays deferred', async ($, on) => {
  on('tool.describe', ($, e) => ({ description: e.description, isDeferred: true }))
  for (const name of ['memory_search', 'memory_timeline', 'memory_zoom', 'memory_about', 'memory_private']) {
    const described = await $.tool.describe({ tool: TOOL(name), description: 'd', isDeferred: true, provider: PROVIDER })
    expect(described.isDeferred).toBe(false)
  }
  const stats = await $.tool.describe({ tool: TOOL('memory_stats'), description: 'd', isDeferred: true, provider: PROVIDER })
  expect(stats.isDeferred).toBe(true)
})

const used = (tool: string): SessionMessage => ({
  role: 'assistant',
  text: '',
  toolUses: [{ tool_use_id: 't1', tool, input: {} }],
})

async function toldAfter(...[$, on, tool]: [...Parameters<TestBody>, string]) {
  let told: string | undefined
  on('session.compact', ($, e) => {
    told = e.instructions
    return { messages: [{ role: 'user', text: 'the summary', toolUses: [] }] }
  })
  await $.session.compact({ trigger: 'manual', instructions: 'keep the plan', messages: [used(tool)] })
  return told
}

test('a compaction with no memory search keeps its own instructions', async ($, on) => {
  expect(await toldAfter($, on, 'Bash')).toBe('keep the plan')
})

test('a compaction after a memory search is told to keep the hits', async ($, on) => {
  const told = await toldAfter($, on, TOOL('memory_zoom'))
  expect(told?.startsWith('keep the plan\n\n')).toBe(true)
  expect(told).toContain('hit id')
})

test('a compaction keeps the hits of a search made under the plugin name before 1.7.0', async ($, on) => {
  expect(await toldAfter($, on, 'mcp__plugin_mem_memory-search__memory_search')).toContain('hit id')
})

const TURN = { answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const

function server(on: Parameters<TestBody>[1], surfaces: readonly 'terminal'[] = ['terminal']) {
  const log: string[] = []
  const pending: (() => void)[] = []
  on('session.id', () => ({ value: 's1' }))
  on('session.surfaces', () => ({ value: surfaces }))
  on('process.run', ($, e) => {
    log.push(!e.argv.includes('request-sweep') ? 'other' : e.argv.includes('--wait') ? 'sweep' : 'asked for a sweep')
    return new Promise(done => pending.push(() => done({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })))
  })
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', ($, e) => {
    log.push('search ran')
    return { result: 'hits' }
  })
  return { log, finish: () => pending.splice(0).forEach(done => done()) }
}

function footer(on: Parameters<TestBody>[1]) {
  let modes: readonly string[] = []
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    modes = e.props.modes
    const { Text } = $.ui.resolve(e)
    return h(Text, {}, modes.join(' & ')) as RenderElement
  })
  return async ($: Parameters<TestBody>[0]) => {
    await $.ui.render({ surface: 'terminal', component: 'SessionMode', requestId: 'mode', props: { modes: ['focus'] } })
    return modes
  }
}

test('a finished turn starts a refresh nobody waits for', async ($, on) => {
  const clock = mock.clock(on)
  const { log } = server(on)
  await $.turn.complete(TURN)
  expect(log).toEqual([])
  await clock.advance(0)
  expect(log).toEqual(['sweep'])
})

test('a search after a turn waits for its refresh', async ($, on) => {
  const clock = mock.clock(on)
  const { log, finish } = server(on)
  await $.turn.complete(TURN)
  const searched = $.tool.call({ tool: TOOL('memory_search'), query: 'x' })
  await clock.advance(0)
  expect(log).toEqual(['sweep'])
  finish()
  await searched
  expect(log).toEqual(['sweep', 'search ran'])
})

test('a search stops waiting for a slow sweep, and the next search does not wait for it again', async ($, on) => {
  const clock = mock.clock(on)
  const { log, finish } = server(on)
  await $.turn.complete(TURN)
  const searched = $.tool.call({ tool: TOOL('memory_search'), query: 'x' })
  await clock.advance(4_999)
  expect(log).toEqual(['sweep'])
  await clock.advance(1)
  await searched
  expect(log).toEqual(['sweep', 'search ran'])
  await $.tool.call({ tool: TOOL('memory_timeline'), queries: ['x'] })
  expect(log).toEqual(['sweep', 'search ran', 'search ran'])
  finish()
})

test('a turn ending during an outwaited sweep still starts the next sweep', async ($, on) => {
  const clock = mock.clock(on)
  const { log, finish } = server(on)
  await $.turn.complete(TURN)
  const searched = $.tool.call({ tool: TOOL('memory_search'), query: 'x' })
  await clock.advance(5_000)
  await searched
  await $.turn.complete(TURN)
  finish()
  await clock.advance(0)
  expect(log).toEqual(['sweep', 'search ran', 'sweep'])
})

test('in a chat with no window a turn only asks for a sweep, and a search goes ahead', async ($, on) => {
  const clock = mock.clock(on)
  const { log } = server(on, [])
  await $.turn.complete(TURN)
  await clock.advance(0)
  expect(log).toEqual(['asked for a sweep'])
  await $.tool.call({ tool: TOOL('memory_search'), query: 'x' })
  expect(log).toEqual(['asked for a sweep', 'search ran'])
})

test('a search with nothing new does not refresh', async ($, on) => {
  const { log } = server(on)
  await $.tool.call({ tool: TOOL('memory_search'), query: 'x' })
  expect(log).toEqual(['search ran'])
})

test('the footer says when the index is sweeping and when it finished', async ($, on) => {
  const clock = mock.clock(on)
  const { finish } = server(on)
  const labels = footer(on)
  expect(await labels($)).toEqual(['focus'])
  await $.turn.complete(TURN)
  await clock.advance(0)
  expect(await labels($)).toEqual(['focus', 'mem: indexing'])
  finish()
  await clock.advance(0)
  const [, done] = await labels($)
  expect(done).toMatch(/^mem ✓ \d\d:\d\d$/)
})

test('a wait that runs out while the sweep runs keeps saying indexing and asks again', async ($, on) => {
  const clock = mock.clock(on)
  const codes = [75, 0]
  let sweeps = 0
  on('session.id', () => ({ value: 's1' }))
  on('process.run', () => ({ value: { exitCode: codes[sweeps++] ?? 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('turn.complete', () => ({ text: '' }))
  const labels = footer(on)
  await $.turn.complete(TURN)
  await clock.advance(0); await clock.advance(0)
  expect(sweeps).toBe(1)
  expect(await labels($)).toEqual(['focus', 'mem: indexing'])
  await clock.advance(30_000); await clock.advance(0)
  expect(sweeps).toBe(2)
  const [, done] = await labels($)
  expect(done).toMatch(/^mem ✓ \d\d:\d\d$/)
})

test('a sweep asked for while the runtime installs says installing and asks again', async ($, on) => {
  const clock = mock.clock(on)
  const codes = [3, 0]
  let sweeps = 0
  on('session.id', () => ({ value: 's1' }))
  on('process.run', () => ({ value: { exitCode: codes[sweeps++] ?? 0, stdout: '{"error":"installing"}', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('turn.complete', () => ({ text: '' }))
  const labels = footer(on)
  await $.turn.complete(TURN)
  await clock.advance(0); await clock.advance(0)
  expect(await labels($)).toEqual(['focus', 'mem: installing'])
  await clock.advance(30_000); await clock.advance(0)
  expect(sweeps).toBe(2)
})

test('a handle typed while the runtime installs reaches the model with the reason', async ($, on) => {
  let entered: { text: string; context?: readonly string[] } | undefined
  on('session.id', () => ({ value: 's1' }))
  on('process.run', () => ({ value: { exitCode: 3, stdout: '{"error":"memhole is still installing its runtime"}', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('prompt.submit', ($, e) => {
    entered = e
    return { text: e.text }
  })
  await $.prompt.submit({ text: 'why @mem:42', wait: false, origin: { kind: 'composer' } })
  expect(entered?.context?.[0]).toBe('mem: @mem:42 did not resolve: memhole is still installing its runtime')
})

test('a prompt names a hit by id or a search in quotes', () => {
  expect(handles('see @mem:87134 and @mem:"enzyme 40 ms", again @mem:87134')).toEqual([
    { kind: 'zoom', id: '87134' },
    { kind: 'search', query: 'enzyme 40 ms' },
  ])
  expect(handles('mail me at a@mem:x or @mem:"  "')).toEqual([])
  expect(handles('@mem:1 @mem:2 @mem:3 @mem:4').length).toBe(3)
})

test('each handle reaches the model as context and the prompt keeps its words', async ($, on) => {
  const ran: string[][] = []
  let entered: { text: string; context?: readonly string[] } | undefined
  on('session.id', () => ({ value: 's1' }))
  on('process.run', ($, e) => {
    ran.push([...e.argv.slice(3)])
    return { value: { exitCode: 0, stdout: `out ${e.argv.at(-1)}`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('prompt.submit', ($, e) => {
    entered = e
    return { text: e.text }
  })
  await $.prompt.submit({ text: 'why @mem:42 and @mem:"slow sweep"', wait: false, origin: { kind: 'composer' } })
  expect(ran).toEqual([['zoom', '42'], ['--k', '5', '--', 'slow sweep']])
  expect(entered?.text).toBe('why @mem:42 and @mem:"slow sweep"')
  expect(entered?.context?.length).toBe(2)
  expect(entered?.context?.[0]).toContain('@mem:42; memhole returned:\n\nout 42')
})

test('a prompt with no handle runs nothing', async ($, on) => {
  const ran: string[] = []
  on('process.run', ($, e) => {
    ran.push('run')
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('prompt.submit', ($, e) => ({ text: e.text }))
  await $.prompt.submit({ text: 'mail me at x@mem.com', wait: false, origin: { kind: 'composer' } })
  expect(ran).toEqual([])
})

test('the line under an answer counts its memory calls', () => {
  expect(memoryLine({ searches: 3, zooms: 0, other: 0 }, false)).toBe('memory: 3 searches, 0 zooms')
  expect(memoryLine({ searches: 1, zooms: 1, other: 1 }, true)).toBe('memory: 1 search, 1 zoom, 1 other')
  expect(memoryLine({ searches: 0, zooms: 0, other: 0 }, true)).toBe('history not consulted')
  expect(memoryLine({ searches: 0, zooms: 0, other: 0 }, false)).toBe(undefined)
})

test('a turn about past work that never searched says so under the answer', async ($, on) => {
  mock.clock(on)
  on('turn.complete', ($, e) => ({ text: e.answer }))
  on('turn.start', () => ({ turnId: 't' }))
  on('process.run', () => new Promise(() => {}))
  await $.turn.start({ text: 'did we fix the sweep last time?', turnId: 't2' } as Parameters<typeof $.turn.start>[0])
  const done = await $.turn.complete({ ...TURN, answer: 'yes' })
  expect(done.text).toBe('history not consulted')
})

test('a turn that searched shows its count, and the next turn starts from zero', async ($, on) => {
  mock.clock(on)
  on('turn.complete', ($, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: 'hits' }))
  on('turn.start', () => ({ turnId: 't' }))
  on('process.run', () => new Promise(() => {}))
  await $.turn.start({ text: 'find the sweep', turnId: 't3' } as Parameters<typeof $.turn.start>[0])
  await $.tool.call({ tool: TOOL('memory_search'), query: 'x' })
  expect((await $.turn.complete({ ...TURN, answer: 'a' })).text).toBe('memory: 1 search, 0 zooms')
  await $.turn.start({ text: 'thanks', turnId: 't4' } as Parameters<typeof $.turn.start>[0])
  expect((await $.turn.complete({ ...TURN, answer: 'b' })).text).toBe('b')
})

test('the checkpoint skill opens with the facts read now, other skills stay as they are', async ($, on) => {
  const ran: string[][] = []
  on('session.cwd', () => ({ value: 'G:/repo' }))
  on('session.id', () => ({ value: 's1' }))
  on('process.run', ($, e) => {
    ran.push([...e.argv.slice(1)])
    return { value: { exitCode: 0, stdout: 'facts\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('skill.prompt', ($, e) => ({ text: e.text }))
  expect((await $.skill.prompt({ skill: 'memhole:checkpoint', text: 'the skill' })).text).toBe('facts\n\nthe skill')
  expect(ran[0]?.at(-1)).toBe('s1')
  expect((await $.skill.prompt({ skill: 'commit', text: 'the skill' })).text).toBe('the skill')
})

test('a checkpoint whose facts fail keeps the skill text', async ($, on) => {
  on('session.cwd', () => ({ value: 'G:/repo' }))
  on('session.id', () => ({ value: 's1' }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'boom', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('skill.prompt', ($, e) => ({ text: e.text }))
  expect((await $.skill.prompt({ skill: 'checkpoint', text: 'the skill' })).text).toBe('the skill')
})

test('the search-first rule is added last, once, and leaves the other sections alone', async ($, on) => {
  const facts = { model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as const
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are an agent.', scope: 'shared' as const }] }))
  const first = (await $.prompt.compose(facts)).sections
  expect(first.map(s => s.id)).toEqual(['intro', USE_FIRST.id])
  expect(first[1].text).toContain('memory_search')
  const second = (await $.prompt.compose(facts)).sections
  expect(second.filter(s => s.id === USE_FIRST.id)).toHaveLength(1)
})

const ran = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

async function dropDue(...[$, on]: Parameters<TestBody>) {
  const clock = mock.clock(on)
  on('turn.complete', () => ({ text: '' }))
  await $.turn.complete(TURN)
  for (let i = 0; i < 4; i++) await clock.advance(0)
}

const COPY: SessionMessage[] = [
  { role: 'user', text: 'keep me', toolUses: [], handle: 'h0' },
  { role: 'assistant', text: 'a copy', toolUses: [{ tool_use_id: 't9', tool: 'x', input: { q: 1 }, text: 'the answer', result: 'r', isError: true }], handle: 'h1' },
  { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 't9', text: 'the answer', isError: false, result: 'r' }], handle: 'h2' },
]

test('a compaction blanks the copies of forgotten text the chat still holds, and the answers that handed them on', async ($, on) => {
  let summarized: readonly SessionMessage[] = []
  on('session.id', () => ({ value: 's1' }))
  on('process.run', ($, e) => ran(e.argv.includes('request-sweep') ? '{"drop":true}' : e.argv.includes('match') ? '{"texts":[1],"calls":["t9"],"events":["e1"]}' : ''))
  on('session.compact', ($, e) => {
    summarized = e.messages
    return { messages: [{ role: 'user', text: 'the summary', toolUses: [] }] }
  })
  await dropDue($, on)
  await $.session.compact({ trigger: 'manual', messages: COPY })
  expect(summarized[0]).toEqual(COPY[0])
  expect(summarized[1]).toEqual({ role: 'assistant', text: '[removed]', toolUses: [{ tool_use_id: 't9', tool: 'x', input: {}, text: '[removed]', isError: true }] })
  expect(summarized[2]).toEqual({ role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 't9', isError: false, text: '[removed]' }] })
  const pre = await $.session.compact({ trigger: 'precompute', messages: COPY })
  expect(pre.skip).toContain('forgotten')
})

test('a chat with nothing to drop compacts as before and starts no process', async ($, on) => {
  let summarized: readonly SessionMessage[] = []
  const runs: string[] = []
  on('process.run', ($, e) => { runs.push(String(e.argv.at(-1))); return ran('') })
  on('session.compact', ($, e) => {
    summarized = e.messages
    return { messages: [{ role: 'user', text: 'the summary', toolUses: [] }] }
  })
  await $.session.compact({ trigger: 'auto', messages: COPY })
  expect(summarized).toEqual(COPY)
  expect(runs).toEqual([])
})

test('a match that fails leaves the messages as they are', async ($, on) => {
  let summarized: readonly SessionMessage[] = []
  on('session.id', () => ({ value: 's1' }))
  on('process.run', ($, e) => e.argv.includes('request-sweep') ? ran('{"drop":true}') : ran('', 1))
  on('session.compact', ($, e) => {
    summarized = e.messages
    return { messages: [{ role: 'user', text: 'the summary', toolUses: [] }] }
  })
  await dropDue($, on)
  await $.session.compact({ trigger: 'manual', messages: COPY })
  expect(summarized).toEqual(COPY)
})

test('each sweep names this chat, so it can say when the chat holds a copy to drop', async ($, on) => {
  const clock = mock.clock(on)
  const argv: string[][] = []
  on('session.id', () => ({ value: 's1' }))
  on('process.run', ($, e) => {
    argv.push(e.argv.map(String))
    return ran('')
  })
  on('turn.complete', () => ({ text: '' }))
  await $.turn.complete(TURN)
  await clock.advance(0); await clock.advance(0)
  expect(argv[0]?.slice(-2)).toEqual(['--chat', 's1'])
  expect(argv).toHaveLength(1)
})

test("a sweep that finds a copy runs its own marked /compact; only that one hands the chat back unsummarized and clears the record", async ($, on) => {
  const calls: string[] = []
  let summaries = 0
  let kept: readonly SessionMessage[] = []
  on('session.id', () => ({ value: 's1' }))
  on('process.run', ($, e) => {
    const verb = e.argv.includes('request-sweep') ? 'sweep' : String(e.argv.at(-1))
    calls.push(verb)
    return ran(verb === 'sweep' ? '{"drop":true}' : verb === 'match' ? '{"texts":[1],"calls":[],"events":["e1"]}' : '')
  })
  let finish = () => {}
  const ranCommand: string[] = []
  on('command.run', ($, e) => {
    ranCommand.push(`${e.command} ${e.args}`)
    return new Promise(done => { finish = () => done({ text: 'Compacted' }) })
  })
  on('session.compact', () => {
    summaries++
    return { messages: [{ role: 'user', text: 'the summary', toolUses: [] }] }
  })
  const clock = mock.clock(on)
  on('turn.complete', () => ({ text: '' }))
  await $.turn.complete(TURN)
  for (let i = 0; i < 4; i++) await clock.advance(0)
  expect(ranCommand).toEqual(['compact memhole: take out the forgotten text'])
  await $.session.compact({ trigger: 'auto', messages: COPY })
  await $.session.compact({ trigger: 'auto', agentId: 'a1', messages: COPY })
  await $.session.compact({ trigger: 'manual', instructions: 'keep the plan', messages: COPY })
  expect(summaries).toBe(3)
  expect(calls).toEqual(['sweep', 'match', 'match', 'match'])
  kept = (await $.session.compact({ trigger: 'manual', instructions: 'memhole: take out the forgotten text', messages: COPY })).messages ?? []
  finish()
  for (let i = 0; i < 4; i++) await clock.advance(0)
  expect(calls).toEqual(['sweep', 'match', 'match', 'match', 'match', 'done'])
  expect(summaries).toBe(3)
  expect(kept.map(m => m.text)).toEqual(['keep me', '[removed]', ''])
})

test('a sweep that finds no record ends a drop that came to nothing, so compactions run as before', async ($, on) => {
  let sweeps = 0
  const calls: string[] = []
  on('session.id', () => ({ value: 's1' }))
  on('process.run', ($, e) => {
    const verb = e.argv.includes('request-sweep') ? 'sweep' : String(e.argv.at(-1))
    calls.push(verb)
    if (verb === 'sweep') return ran(++sweeps === 1 ? '{"drop":true}' : '')
    return ran(verb === 'match' ? '{"texts":[],"calls":[],"events":[]}' : '')
  })
  let finish = () => {}
  on('command.run', () => new Promise(done => { finish = () => done({ text: 'Compacted' }) }))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'the summary', toolUses: [] }] }))
  const clock = mock.clock(on)
  on('turn.complete', () => ({ text: '' }))
  await $.turn.complete(TURN)
  for (let i = 0; i < 6; i++) await clock.advance(0)
  await $.session.compact({ trigger: 'manual', instructions: 'memhole: take out the forgotten text', messages: COPY })
  finish()
  for (let i = 0; i < 6; i++) await clock.advance(0)
  expect(calls).toEqual(['sweep', 'match'])
  await $.turn.complete(TURN)
  for (let i = 0; i < 6; i++) await clock.advance(0)
  const pre = await $.session.compact({ trigger: 'precompute', messages: COPY })
  expect(pre.skip).toBeUndefined()
  await $.session.compact({ trigger: 'auto', messages: COPY })
  expect(calls).toEqual(['sweep', 'match', 'sweep'])
})

test('a sweep that asks for a drop while one runs gets its own drop as soon as that one ends', async ($, on) => {
  on('session.id', () => ({ value: 's1' }))
  on('process.run', ($, e) => ran(e.argv.includes('request-sweep') ? '{"drop":true}' : e.argv.includes('match') ? '{"texts":[1],"calls":[],"events":["e1"]}' : ''))
  const finishes: Array<() => void> = []
  on('command.run', () => new Promise(done => { finishes.push(() => done({ text: 'Compacted' })) }))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'the summary', toolUses: [] }] }))
  const clock = mock.clock(on)
  on('turn.complete', () => ({ text: '' }))
  await $.turn.complete(TURN)
  for (let i = 0; i < 6; i++) await clock.advance(0)
  await $.turn.complete(TURN)
  for (let i = 0; i < 6; i++) await clock.advance(0)
  expect(finishes).toHaveLength(1)
  finishes[0]!()
  for (let i = 0; i < 6; i++) await clock.advance(0)
  expect(finishes).toHaveLength(2)
})

test('a chat with no window drops its copies too: after a turn, and before a compaction that comes first', async ($, on) => {
  const clock = mock.clock(on)
  let due = '{"drop":true}', summarized: readonly SessionMessage[] = []
  const asks: string[][] = []
  on('session.id', () => ({ value: 's1' }))
  on('session.surfaces', () => ({ value: [] }))
  on('turn.complete', () => ({ text: '' }))
  on('process.run', ($, e) => {
    if (!e.argv.includes('request-sweep')) return ran(e.argv.includes('match') ? '{"texts":[1],"calls":[],"events":["e1"]}' : '')
    asks.push(e.argv.slice(e.argv.indexOf('request-sweep')))
    return ran(due)
  })
  on('session.compact', ($, e) => {
    summarized = e.messages
    return { messages: [{ role: 'user', text: 'the summary', toolUses: [] }] }
  })
  await $.session.compact({ trigger: 'auto', messages: COPY })
  expect(asks).toEqual([['request-sweep', '--chat', 's1']])
  expect(summarized[1]!.text).toBe('[removed]')
  due = ''
  await $.turn.complete(TURN)
  for (let i = 0; i < 4; i++) await clock.advance(0)
  await $.session.compact({ trigger: 'auto', messages: COPY })
  expect(summarized[1]!.text).toBe('a copy')
})
