import { expect, mock, test, type TestBody } from 'claude-code/testing'

const RAN = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const REPEATS = { command: 'memhole', args: 'repeats', origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } }
const PANE = { surface: 'terminal', component: 'Pane', requestId: 'mem', props: {} }
const ROWS = [
  { kind: 'workflow', name: 'my-own', scope: 'every project', path: 'C:\\home\\.claude\\skills\\my-own\\SKILL.md' },
  { kind: 'workflow', name: 'show-board', scope: 'every project', path: 'C:\\home\\.claude\\skills\\show-board\\SKILL.md', saved: '2026-11-10', group: 7, health: 'no asks since', about: 'Shows the board' },
  { kind: 'rule', name: 'local', scope: 'G:\\repo', path: 'G:\\repo\\.claude\\rules\\local.md' },
]
const WAITING = [{ id: 3, key: '0000000000000003', chats: 4, days: 4, first: '2026-10-01', last: '2026-11-11', asks: 5, text: 'is this merged yet', mark: 'offered 2026-11-10', file: 'C:\\data\\repeats-drafts\\rule\\say-merged.md', about: 'Say whether it is merged' }]
const BOARD = ['show-board', 'Kind', 'skill', 'Does', 'Shows the board', 'For', 'every project', 'Saved', '2026-11-10', 'Health', 'no asks since']
const REPLY ='name: print-the-menu\ndescription: Print the lunch menu when asked\n\n1. Open the sheet.\n2. Read it out.'

type Drawn = string | { children?: Drawn[] }
const textOf = (n: Drawn): string => (typeof n === 'string' ? n : (n.children ?? []).map(n => textOf(n) + '\n').join(''))

type World = { rows?: object[]; waiting?: object[]; fresh?: object[]; dueFails?: boolean; refuse?: string; refuseSave?: string; hold?: Promise<void>; listFails?: string; kind?: string; kinds?: string[]; reply?: string }

function world(on: Parameters<TestBody>[1], w: World) {
  const ran: string[] = []
  const toasts: string[] = []
  const filled: string[] = []
  const inputs: string[] = []
  const judged: string[] = []
  on('session.cwd', () => ({ value: 'G:\\repo' }))
  on('session.model', () => ({ value: 'the-session-model' }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', ($, e) => { toasts.push(e.text); return { value: undefined } })
  on('prompt.fill', ($, e) => { filled.push(e.text); return { isFilled: true } })
  on('model.classify', ($, e) => { judged.push(e.text); return { value: w.kinds ? w.kinds.shift() : w.kind } })
  on('model.complete', () => ({ value: { isAnswered: true as const, text: w.reply ?? REPLY, usage: {} as never } }))
  on('process.run', ($, e) => {
    const args = e.argv.map(String).slice(4)
    ran.push(args.join(' '))
    if (e.init?.stdin !== undefined) inputs.push(String(e.init.stdin))
    if (args[0] === 'saved' && args[1] === '--project') return w.listFails ? RAN(JSON.stringify({ error: w.listFails }), 1) : RAN(JSON.stringify({ rows: w.rows ?? ROWS, waiting: w.waiting ?? [] }))
    if (args[0] === 'repeats' && args[1] === 'due') return w.dueFails ? RAN(JSON.stringify({ error: 'no index' }), 1) : RAN(JSON.stringify({ candidates: w.fresh ?? [], have: [{ kind: 'rule', name: 'say-merged', about: 'say whether it is merged' }] }))
    if (w.refuse && args[1] === 'remove') return RAN(JSON.stringify({ error: w.refuse }), 1)
    if (w.refuseSave && args[1] === 'answer' && args[3] === 'save') return RAN(JSON.stringify({ error: w.refuseSave }), 1)
    if (w.hold && args[1] === 'answer') return w.hold.then(() => RAN(JSON.stringify({ file: 'C:\\home\\.claude\\rules\\say-merged.md' })))
    return RAN(JSON.stringify({ removed: args[2], cleared: 1, marked: [3], beam_due: args[1] === 'answer' && args[3] === 'save', file: 'C:\\home\\.claude\\rules\\say-merged.md' }))
  })
  return { ran, toasts, filled, inputs, judged }
}

const settle = async (clock: ReturnType<typeof mock.clock>, rounds = 3) => {
  for (let i = 0; i < rounds; i++) { await clock.advance(0); await new Promise(done => setTimeout(done, 5)) }
}
async function opened($: Parameters<TestBody>[0], clock: ReturnType<typeof mock.clock>, rounds = 3) {
  const answered = await $.command.run(REPEATS)
  await settle(clock, rounds)
  return answered
}
const drawn = ($: Parameters<TestBody>[0], rows?: number) => $.ui.render({ ...PANE, ...(rows ? { viewport: { rows, columns: 100 } } : {}) } as unknown as Parameters<typeof $.ui.render>[0])
const pane = async ($: Parameters<TestBody>[0], rows?: number) => textOf((await drawn($, rows)) as Drawn).split('\n').filter(Boolean).join('\n')
const labels = async ($: Parameters<TestBody>[0]) => JSON.stringify(await drawn($))
const press = async ($: Parameters<TestBody>[0], element: string) => {
  await $.ui.press({ plugin: 'memhole', key: element, requestId: 'mem', surface: 'terminal' })
  await new Promise(done => setTimeout(done, 5))
}

test('/memhole repeats shows three lists, the files from a repeats group first, and a skill is called a skill', async ($, on) => {
  const clock = mock.clock(on)
  const { ran } = world(on, {})
  expect((await opened($, clock)).text).toContain('your drafts')
  expect(ran).toEqual(['saved --project G:\\repo', 'repeats due --now --project G:\\repo'])
  expect((await pane($)).split('\n')).toEqual([
    'Drafts · 0',
    'Nothing waits for your answer.',
    'In use · 3',
    ...BOARD,
    'my-own', 'Kind', 'skill', 'For', 'every project',
    'local', 'Kind', 'rule', 'For', 'G:\\repo',
    'Stash · 0',
    'Nothing is in the stash.',
  ])
})

test('a pane shorter than the list still holds every row, since the pane scrolls, and a list that fails says why', async ($, on) => {
  const clock = mock.clock(on)
  const w: World = { rows: Array.from({ length: 9 }, (_, i) => ({ ...ROWS[0], name: `s${i}`, path: `C:\\home\\.claude\\skills\\s${i}\\SKILL.md` })) }
  world(on, w)
  await opened($, clock)
  const short = await pane($, 8)
  expect(short).toContain('s0\nKind')
  expect(short).toContain('s8\nKind')
  expect(short).not.toContain('more')
  w.listFails = 'the verdicts file does not parse'
  await opened($, clock)
  expect(await pane($)).toBe('mem: the verdicts file does not parse')
  w.listFails = undefined
  await opened($, clock)
  expect(await pane($)).toContain('s0\nKind')
})

test('Open shows the file, Edit puts its path in the prompt, and Remove deletes it only on a second press', async ($, on) => {
  const clock = mock.clock(on)
  const w: World = { refuse: 'that file is in no folder memhole lists' }
  const { ran, toasts, filled } = world(on, w)
  await opened($, clock)
  await pane($)
  await press($, 'open-0')
  expect(ran.at(-1)).toBe('saved open C:\\home\\.claude\\skills\\show-board\\SKILL.md --project G:\\repo')
  await press($, 'edit-1')
  expect(filled).toEqual(['edit C:\\home\\.claude\\skills\\my-own\\SKILL.md: '])
  await press($, 'remove-0')
  expect(ran.some(r => r.startsWith('saved remove'))).toBe(false)
  expect(await labels($)).toContain('Delete it for good?')
  await press($, 'edit-1')
  expect(await labels($)).not.toContain('Delete it for good?')
  await press($, 'remove-0')
  await pane($)
  await press($, 'remove-0')
  expect(ran.at(-1)).toBe('saved remove C:\\home\\.claude\\skills\\show-board\\SKILL.md --yes --project G:\\repo')
  expect(toasts).toEqual(['mem: that file is in no folder memhole lists'])
  expect(await pane($)).toContain('show-board\nKind')
  expect(await labels($)).not.toContain('Delete it for good?')
  w.refuse = undefined
  await press($, 'remove-0')
  await pane($)
  await press($, 'remove-0')
  expect(toasts[1]).toBe('mem: removed C:\\home\\.claude\\skills\\show-board\\SKILL.md')
  const after = await pane($)
  expect(after).not.toContain('show-board')
  expect(after).toContain('In use · 2')
})

test('a sorted draft is answered in the pane with Save, View and No', async ($, on) => {
  const clock = mock.clock(on)
  const w: World = { waiting: WAITING, rows: ROWS }
  const { ran, toasts } = world(on, w)
  await opened($, clock)
  const shown = await pane($)
  expect(shown).toContain('Drafts · 1')
  expect(shown).toContain('say-merged\nKind\nrule\nDoes\nSay whether it is merged')
  expect(shown).not.toContain('is this merged yet')
  await press($, 'why-3')
  expect(await pane($)).toContain('Asked\n4 chats, 5 times\nAsk\n"is this merged yet"')
  await press($, 'why-3')
  expect(await pane($)).not.toContain('is this merged yet')
  await press($, 'view-3')
  expect(ran.at(-1)).toBe('repeats answer 0000000000000003 open')
  w.waiting = []
  w.rows = [...ROWS, { kind: 'rule', name: 'say-merged', scope: 'every project', path: 'C:\\home\\.claude\\rules\\say-merged.md', saved: '2026-11-11', group: 3, health: 'no asks since' }]
  await press($, 'save-3')
  await settle(clock)
  expect(ran.slice(-3)).toEqual(['repeats answer 0000000000000003 save', 'repeats beam', 'saved --project G:\\repo'])
  expect(toasts).toEqual(['mem: saved say-merged to C:\\home\\.claude\\rules\\say-merged.md'])
  const after = await pane($)
  expect(after).toContain('Drafts · 0')
  expect(after).toContain('In use · 4')
  expect(after).toContain('say-merged\nKind\nrule\nFor\nevery project\nSaved\n2026-11-11\nHealth\nno asks since')
})

test('No in the pane drops the draft and reads no list again', async ($, on) => {
  const clock = mock.clock(on)
  const { ran, toasts } = world(on, { waiting: WAITING })
  await opened($, clock)
  await pane($)
  await press($, 'no-3')
  await settle(clock)
  expect(ran.at(-1)).toBe('repeats answer 0000000000000003 no')
  expect(toasts).toEqual(['mem: dropped the draft say-merged'])
  expect(await pane($)).toContain('Drafts · 0')
})

test('Undo brings the last No back: the group has no verdict and is read again', async ($, on) => {
  const clock = mock.clock(on)
  const { ran } = world(on, { waiting: WAITING })
  await opened($, clock)
  expect(await labels($)).not.toContain('Undo')
  await press($, 'no-3')
  await settle(clock)
  expect(await pane($)).toContain('You said no to "is this merged yet"')
  await press($, 'undo-no-button')
  await settle(clock)
  expect(ran).toContain('repeats mark 3 clear')
  expect(ran.at(-1)).toBe('repeats due --now --project G:\\repo')
  expect(await labels($)).not.toContain('Undo')
})

test('a refused Save puts the draft back in the pane with the reason', async ($, on) => {
  const clock = mock.clock(on)
  const { toasts } = world(on, { waiting: WAITING, refuseSave: 'C:\\home\\.claude\\rules\\say-merged.md already exists' })
  await opened($, clock)
  await pane($)
  await press($, 'save-3')
  expect(toasts).toEqual(['mem: C:\\home\\.claude\\rules\\say-merged.md already exists; the offer is back'])
  expect(await pane($)).toContain('Drafts · 1')
})

test('an answered draft leaves the pane at the click, before the command replies', async ($, on) => {
  const clock = mock.clock(on)
  let release = () => {}
  const { toasts } = world(on, { waiting: WAITING, hold: new Promise<void>(done => { release = done }) })
  await opened($, clock)
  await pane($)
  await press($, 'no-3')
  expect(await pane($)).toContain('Drafts · 0')
  expect(toasts).toEqual([])
  release()
  await new Promise(done => setTimeout(done, 5))
  expect(toasts).toEqual(['mem: dropped the draft say-merged'])
})

test('Off and On move a file to the stash and back, and a file in the stash has only On and Remove', async ($, on) => {
  const clock = mock.clock(on)
  const w: World = { rows: ROWS }
  const { ran, toasts } = world(on, w)
  await opened($, clock)
  await pane($)
  const board = 'C:\\home\\.claude\\skills\\show-board\\SKILL.md'
  w.rows = [ROWS[0], ROWS[2], { ...ROWS[1], disabled: true }]
  await press($, 'toggle-0')
  await settle(clock)
  expect(ran.slice(-2)).toEqual([`saved disable ${board} --project G:\\repo`, 'saved --project G:\\repo'])
  expect(toasts).toEqual(['mem: moved show-board to the stash'])
  const after = (await pane($)).split('\n')
  expect(after.slice(-(BOARD.length + 1))).toEqual(['Stash · 1', ...BOARD])
  expect(after).toContain('In use · 2')
  const tree = await labels($)
  expect(tree).toContain('"label":"On"')
  expect(tree).not.toContain('"key":"open-2"')
  w.rows = ROWS
  await press($, 'toggle-2')
  await settle(clock)
  expect(ran.slice(-2)).toEqual([`saved enable ${board} --project G:\\repo`, 'saved --project G:\\repo'])
  expect(toasts.at(-1)).toBe('mem: show-board is in use again')
  expect(await pane($)).toContain('In use · 3')
})

const FRESH = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 20 + i, key: `00000000000000${20 + i}`, chats: 4, asks: 6, last_at: '2026-11-15T10:00:00.000Z', said: [{ id: 1, ts: '2026-11-01T09:00:00.000Z', text: 'older words' }, { id: 2, ts: '2026-11-15T10:00:00.000Z', text: `print the menu now ${i}` }] }))

test('opening repeats sorts a new draft by itself and keeps it, so it is answered with Save, View and No', async ($, on) => {
  const clock = mock.clock(on)
  const { ran, toasts, inputs, judged } = world(on, { fresh: FRESH(1), kind: 'skill' })
  await opened($, clock, 6)
  expect(judged[0]).toContain('- rule say-merged: say whether it is merged')
  expect(judged[0]).toContain('- print the menu now 0')
  expect(ran).toContain('repeats draft 0000000000000020 workflow print-the-menu --new-only')
  expect(inputs.at(-1)).toMatch(/^---\nname: print-the-menu\ndescription: "Print the lunch menu when asked"\n---\n\n1\. Open the sheet\./)
  expect(inputs.at(-1)).toContain('From repeats group 20, 6 asks in 4 chats, the newest from 2026-11-01 to 2026-11-15.')
  expect(toasts).toEqual(['mem: sorted 1: 1 drafted, 0 unsure, 0 with no draft'])
  expect(await pane($)).toContain('print-the-menu\nKind\nskill\nDoes\nPrint the lunch menu when asked')
  expect(await labels($)).toContain('"key":"save-20"')
})

test('a draft the judge finds nothing in stays a plain row with No only, and one it cannot judge waits as not sorted', async ($, on) => {
  const clock = mock.clock(on)
  const w: World = { fresh: FRESH(1), kind: 'none' }
  const { ran, toasts } = world(on, w)
  await opened($, clock, 6)
  expect(ran.some(a => a.startsWith('repeats answer'))).toBe(false)
  expect(toasts).toEqual(['mem: sorted 1: 0 drafted, 0 unsure, 1 with no draft'])
  expect(await pane($)).toContain('"print the menu now 0"\nDraft\nno draft\nAsked\n4 chats, 6 times')
  expect(await labels($)).not.toContain('save-20')
  await opened($, clock, 6)
  expect(await pane($)).toContain('Unsure')
  expect(await pane($)).toContain('"print the menu now 0"\nDraft\nno draft\nAsked\n4 chats, 6 times')
  expect(toasts).toHaveLength(1)

  w.kind = undefined
  w.fresh = FRESH(2).slice(1)
  await opened($, clock, 6)
  expect(await pane($)).toContain('"print the menu now 1"\nDraft\nnot sorted\nAsked\n4 chats, 6 times')
  const tree = await labels($)
  expect(tree).toContain('"key":"no-21"')
  expect(tree).not.toContain('save-21')
  await press($, 'no-21')
  await settle(clock)
  expect(ran.at(-1)).toBe('repeats answer 0000000000000021 no')
  expect(toasts.at(-1)).toBe('mem: said no to "print the menu now 1"')
})

test('a group the judge finds nothing in still gets a draft, flagged unsure, and waits under Unsure in the same card', async ($, on) => {
  const clock = mock.clock(on)
  const { ran, toasts, judged } = world(on, { fresh: FRESH(1), kinds: ['none', 'rule'] })
  await opened($, clock, 6)
  expect(judged.length).toBe(2)
  expect(judged[1]).toContain('Pick the closest kind anyway.')
  expect(judged[1]).not.toContain('none:')
  expect(ran).toContain('repeats draft 0000000000000020 rule print-the-menu --new-only --unsure')
  expect(toasts).toEqual(['mem: sorted 1: 0 drafted, 1 unsure, 0 with no draft'])
  const shown = await pane($)
  expect(shown).toContain('Drafts · 0')
  expect(shown).toContain('Unsure · 1')
  expect(shown).toContain('print-the-menu\nKind\nrule\nDoes\nPrint the lunch menu when asked')
  expect(await labels($)).toContain('"key":"save-20"')
})

test('a draft kept as unsure is listed under Unsure when the pane opens again', async ($, on) => {
  const clock = mock.clock(on)
  world(on, { waiting: [{ ...WAITING[0], unsure: true }] })
  await opened($, clock)
  const shown = await pane($)
  expect(shown).toContain('Drafts · 0')
  expect(shown).toContain('Unsure · 1')
  expect(shown).toContain('say-merged\nKind\nrule\nDoes\nSay whether it is merged')
})

test('one open sorts every new draft, and the inbox lists every one of them', async ($, on) => {
  const clock = mock.clock(on)
  const w: World = { fresh: FRESH(12) }
  const { judged } = world(on, w)
  await opened($, clock, 12)
  expect(judged.length).toBe(12)
  const shown = await pane($, 11)
  expect(shown).toContain('Drafts · 12')
  expect(shown).toContain('print the menu now 0')
  expect(shown).toContain('print the menu now 11')
  expect(shown).toContain('show-board\nKind')
  w.dueFails = true
  await opened($, clock)
  const plain = await pane($)
  expect(plain).toContain('Drafts · 0')
  expect(plain).toContain('local\nKind\nrule')
})

test('a read after an action keeps the unsorted drafts and does not look for them again', async ($, on) => {
  const clock = mock.clock(on)
  const { ran } = world(on, { fresh: FRESH(1) })
  await opened($, clock)
  await pane($)
  await press($, 'toggle-0')
  await settle(clock)
  expect(ran.filter(r => r.startsWith('repeats due')).length).toBe(1)
  expect(await pane($)).toContain('"print the menu now 0"\nDraft\nnot sorted\nAsked\n4 chats, 6 times')
})
