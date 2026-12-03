import { expect, mock, test, type TestBody } from 'claude-code/testing'
import { offersFrom, reminderText, unsortedFrom } from './repeats-live'

const RAN = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const PROMPT = { text: 'please show me the board in the viewer', wait: false, origin: { kind: 'composer' } } as const
const TURN = { answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const
const ROW = { id: 7, key: '0000000000000007', chats: 4, days: 4, first: '2026-10-01', last: '2026-11-11', asks: 5, text: 'please show me the board in the viewer' }
const WAITING = { ...ROW, id: 3, key: '0000000000000003', text: 'is this merged yet', mark: 'offered 2026-11-10', file: 'C:\\data\\repeats-drafts\\rule\\say-merged.md' }

function world(on: Parameters<TestBody>[1], due: object | (() => never)) {
  const ran: string[] = []
  const toasts: string[] = []
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: 'G:/repo' }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('ui.toast', ($, e) => { toasts.push(e.text); return { value: undefined } })
  on('session.model', () => ({ value: 'the-session-model' }))
  on('model.classify', ($, e) => ({ value: e.text.includes('board') ||
    (e.text.includes('show the logs') && e.text.includes('Pick the closest kind anyway.')) ? 'rule' : 'none' }))
  on('model.complete', ($, e) => ({ value: { isAnswered: true as const, text: e.prompt.includes('show the logs')
    ? 'name: show-logs\ndescription: Show the logs when asked\n\nPrint the log.' : 'name: show-board\ndescription: Show the board when asked\n\nOpen the viewer.', usage: {} as never } }))
  on('process.run', ($, e) => {
    const argv = e.argv.map(String)
    if (argv[2] !== 'memhole') return RAN('')
    ran.push(argv.slice(4).join(' '))
    if (argv[4] !== 'repeats' || argv[5] !== 'due') return RAN('{}')
    return typeof due === 'function' ? RAN(JSON.stringify({ error: 'no index' }), 1) : RAN(JSON.stringify(due))
  })
  return { ran, toasts }
}

async function turn($: Parameters<TestBody>[0], clock: ReturnType<typeof mock.clock>, prompt: object = PROMPT) {
  await $.prompt.submit(prompt as typeof PROMPT)
  await $.turn.complete(TURN)
  for (let i = 0; i < 4; i++) { await clock.advance(0); await new Promise(done => setTimeout(done, 5)) }
}

test('the waiting offers are read from a list, and the weekly line counts the new repeats', () => {
  expect(offersFrom({ list: [ROW, WAITING, { ...WAITING, id: 4, mark: 'saved 2026-11-10, 1 ask(s) since' }] })).toEqual([{ id: 3, key: '0000000000000003', kind: 'rule', name: 'say-merged', chats: 4, asks: 5, text: 'is this merged yet' }])
  expect(offersFrom({ error: 'no index' })).toEqual([])
  expect(unsortedFrom({ candidates: [{ id: 9, key: 'k9', chats: 4, asks: 5, said: [{ text: 'first' }, { text: 'newest' }] }, { id: 'x' }] })).toEqual([{ id: 9, key: 'k9', kind: '', name: '', chats: 4, asks: 5, text: 'newest', unsorted: true, said: [{ text: 'first' }, { text: 'newest' }] }])
  expect(unsortedFrom({ error: 'no index' })).toEqual([])
  expect(reminderText(0)).toBe(undefined)
  expect(reminderText(1)).toBe('mem: 1 new draft, run /memhole repeats to see it')
  expect(reminderText(3)).toBe('mem: 3 new drafts, run /memhole repeats to see them')
})

test('a claimed weekly check sorts the new repeats at once and says one line with the drafts it made', async ($, on) => {
  const clock = mock.clock(on)
  const said = (text: string) => [{ id: 1, ts: '2026-11-15T10:00:00.000Z', text }]
  const { ran, toasts } = world(on, { candidates: [
    { ...ROW, said: said('show me the board') },
    { ...ROW, id: 8, key: '0000000000000008', said: said('continue') },
    { ...ROW, id: 9, key: '0000000000000009', said: said('show the logs') },
  ] })
  await turn($, clock)
  expect(ran[0]).toBe('repeats due')
  expect(ran).toContain('repeats draft 0000000000000007 rule show-board --new-only')
  expect(ran).toContain('repeats draft 0000000000000009 rule show-logs --new-only --unsure')
  expect(ran.some(a => a.startsWith('repeats answer'))).toBe(false)
  expect(toasts).toEqual(['mem: 2 new drafts, run /memhole repeats to see them'])
})

test('a check that is not claimed, or that found nothing, or that failed, says nothing', async ($, on) => {
  const clock = mock.clock(on)
  const w = {} as { candidates?: object[] }
  const { ran, toasts } = world(on, w)
  await turn($, clock)
  w.candidates = []
  await clock.advance(11 * 60_000)
  await turn($, clock)
  expect(ran).toEqual(['repeats due', 'repeats due'])
  expect(toasts).toEqual([])
})

test('a command that refuses is logged and shows no line', async ($, on) => {
  const clock = mock.clock(on)
  const { ran, toasts } = world(on, () => { throw new Error('unused') })
  await turn($, clock)
  expect(ran).toEqual(['repeats due'])
  expect(toasts).toEqual([])
})

test('a scripted prompt starts no check, and a second typed prompt within ten minutes starts none either', async ($, on) => {
  const clock = mock.clock(on)
  const { ran } = world(on, {})
  await turn($, clock, { ...PROMPT, origin: { kind: 'sdk' } })
  await turn($, clock, { ...PROMPT, origin: { kind: 'peer' } })
  expect(ran).toEqual([])
  await turn($, clock)
  await turn($, clock)
  expect(ran).toEqual(['repeats due'])
  await clock.advance(11 * 60_000)
  await turn($, clock)
  expect(ran).toEqual(['repeats due', 'repeats due'])
})
