import { expect, mock, test } from 'claude-code/testing'
import { hitsFrom } from './pane'

const run = (args: string) => ({ command: 'memhole', args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } })

const HITS = [
  { id: 7, ts: '2026-09-18T00:52:48Z', project: 'C--code-demo', role: 'assistant', text: 'the sweep was slow' },
  { id: 9, ts: null, project: 'C--code-x', role: 'user', text: 'why is the sweep slow' },
]

test('hits come from a bare list or the deep shape', () => {
  expect(hitsFrom(HITS).map(h => h.id)).toEqual([7, 9])
  expect(hitsFrom({ depth: 'deep', keep_going: '', results: HITS }).map(h => h.id)).toEqual([7, 9])
  expect(hitsFrom({ error: 'no project' })).toEqual([])
  const chat = { project: 'C--code-demo', exchanges: [{ ts: '2026-09-18T00:52Z', turns: [[7, 'user', 'why?'], [8, 'assistant', 'the sweep was slow']] }, { ts: null, turns: [[9, 'user', 'thanks']] }] }
  expect(hitsFrom([chat]).map(h => [h.id, h.project, h.text])).toEqual([[8, 'C--code-demo', 'the sweep was slow'], [9, 'C--code-demo', 'thanks']])
})

test('/memhole with words searches them and the pane lists the hits', async ($, on) => {
  const clock = mock.clock(on)
  const ran: string[][] = []
  on('process.run', ($, e) => {
    ran.push([...e.argv.slice(3)])
    return { value: { exitCode: 0, stdout: JSON.stringify(HITS), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.selection', () => ({ value: undefined }))
  const answered = await $.command.run(run('slow sweep'))
  await clock.advance(0)
  expect(answered.text).toContain('searching "slow sweep"')
  expect(ran).toEqual([['--json', '--k', '10', '--', 'slow sweep']])
  const tree = JSON.stringify(await $.ui.render({ surface: 'terminal', component: 'Pane', requestId: 'mem', props: {} } as unknown as Parameters<typeof $.ui.render>[0]))
  expect(tree).toContain('2 hits for')
  expect(tree).toContain('the sweep was slow')
  expect(tree).toContain('zoom-7')
})

test('/memhole alone searches the selected text, and says what to do with none', async ($, on) => {
  const ran: string[][] = []
  let selected: { text: string } | undefined = { text: 'enzyme 40 ms' }
  on('process.run', ($, e) => {
    ran.push([...e.argv.slice(3)])
    return { value: { exitCode: 0, stdout: '[]', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.selection', () => ({ value: selected }))
  await $.command.run(run(''))
  expect(ran[0]?.at(-1)).toBe('enzyme 40 ms')
  selected = undefined
  expect((await $.command.run(run(' '))).text).toContain('select some text')
})

test('/mem, the name before the rename, still opens repeats, and saved only names the new word', async ($, on) => {
  const ran: string[] = []
  on('process.run', ($, e) => { ran.push(e.argv.map(String).slice(4).join(' ')); return { value: { exitCode: 0, stdout: '{}', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
  let opens = 0
  on('ui.open', () => { opens++; return { value: { isPlaced: true as const } } })
  on('ui.selection', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: 'G:\\repo' }))
  expect((await $.command.run({ ...run('repeats'), command: 'mem' })).text).toContain('your drafts')
  expect((await $.command.run(run('saved'))).text).toBe('memhole: this is /memhole repeats now')
  expect(opens).toBe(1)
  expect(ran.some(r => r.includes('search'))).toBe(false)
})
