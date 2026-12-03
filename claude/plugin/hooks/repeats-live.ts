import type { EngineInterface } from 'claude-code'
import { memhole } from './run'

type Drawn = Parameters<EngineInterface['ui']['resolve']>[0]

export type Offer = { id: number; key: string; kind: string; name: string; about?: string; unsure?: true; chats: number; asks: number; text: string; replaces?: string; unsorted?: true; sorting?: true; plain?: true; said?: Said[] }
type Said = { id: number; ts: string; text: string }
export type Have = { kind: string; name: string; about?: string }
type Row = { id: number; key: string; chats: number; asks: number; text: string; mark?: string; file?: string; fix?: string; about?: string; unsure?: true }
type Listed = { list?: Row[] }
type Due = { candidates?: unknown[] }
type Fresh = { id: number; key: string; chats: number; asks: number; said?: Said[] }

const EVERY_MS = 10 * 60_000
const RULE_FILE = /[\\/]rules[\\/]([a-z0-9-]+)\.md$/

let offers: Offer[] = []
let isTyped = false
let isChecking = false
let checkedAt: number | undefined

export const waitingOffers = (): readonly Offer[] => offers

export function setOffers($: EngineInterface, next: Offer[]) {
  offers = next
  $.ui.invalidate('ui.render')
}

export function offersFrom(answer: unknown): Offer[] {
  const list = (answer as Listed)?.list
  if (!Array.isArray(list)) return []
  return list.flatMap((g): Offer[] => {
    const rule = RULE_FILE.exec(g.file ?? '')?.[1]
    if (g.fix && rule) return [{ id: g.id, key: g.key, kind: 'rule', name: rule, about: g.about, chats: g.chats, asks: g.asks, text: g.text, replaces: g.file }]
    const [, kind, name] = /[\\/](workflow|rule|note)[\\/]([a-z0-9-]+)\.md$/.exec(g.file ?? '') ?? []
    return g.mark?.startsWith('offered') && kind && name ? [{ id: g.id, key: g.key, kind, name, about: g.about, ...(g.unsure ? { unsure: true as const } : {}), chats: g.chats, asks: g.asks, text: g.text }] : []
  })
}

export function unsortedFrom(answer: unknown): Offer[] {
  const pool = (answer as Due)?.candidates
  if (!Array.isArray(pool)) return []
  return (pool as Fresh[]).flatMap(g =>
    typeof g?.id === 'number' && typeof g.key === 'string' ? [{ id: g.id, key: g.key, kind: '', name: '', chats: g.chats, asks: g.asks, text: g.said?.at(-1)?.text ?? '', unsorted: true as const, said: g.said ?? [] }] : [])
}

export const SORT_AT_ONCE = 3
const REPLY_TURNS = 6
const REPLY_CHARS = 1500
const MAX_REPLIES = 3

const JUDGE = [
  'One person typed these messages to a coding agent, in different chats. They were grouped because they ask the same thing.',
  'Pick what a saved file would be, by what it would do. Take the first that fits:',
  'rule: if the agent already did this every time, the person would stop typing it. A correction or a standing wish, also one that must happen at a fixed moment.',
  'skill: the person would still type it, to start a job. Steps the agent follows.',
  'note: a fact the person looks up, with an answer worth keeping.',
  'none: steering such as "continue" or "yes do it", messages that only look alike, or a thing a file below already covers.',
].join('\n')

const CLOSEST = JUDGE.replace(/\nnone:.*$/, '\nThe messages may look like steering. Pick the closest kind anyway.')

const WRITER = [
  'You write a short file that saves something a person keeps asking a coding agent, so they never type it again.',
  'Reply in this exact shape and nothing else:',
  'name: <two to five lowercase words joined by hyphens>',
  'description: <one short sentence, under 100 characters, that says what the file makes the agent do>',
  '',
  '<the body, in Markdown>',
  'For a skill the body is the numbered steps the agent follows. For a rule it is the standing instruction, in one to five lines. For a note it is the answer, as the earlier replies gave it.',
  'Use only what the messages and the replies say. If they do not hold enough to write the file, reply with the one word none.',
].join('\n')

type Parsed = { name: string; description: string; body: string }

export function parseDraft(reply: string): Parsed | undefined {
  const bare = reply.trim().replace(/^```\w*\r?\n|\r?\n```$/g, '')
  const [, name, description, rest] = /^name:[ \t]*([a-z0-9]+(?:-[a-z0-9]+){0,6})[ \t]*\r?\ndescription:[ \t]*(\S[^\r\n]*)\r?\n([\s\S]+)$/.exec(bare) ?? []
  const body = rest?.trim()
  return name && description && body ? { name, description: description.trim(), body } : undefined
}

export function draftText(kind: string, d: Parsed, o: Pick<Offer, 'id' | 'asks' | 'chats' | 'said'>): string {
  const open = kind === 'workflow' ? `---\nname: ${d.name}\ndescription: ${JSON.stringify(d.description)}\n---` : `# ${d.description}`
  const day = (s?: Said) => s?.ts.slice(0, 10) || 'unknown'
  return `${open}\n\n${d.body}\n\nFrom repeats group ${o.id}, ${o.asks} asks in ${o.chats} chats, the newest from ${day(o.said?.[0])} to ${day(o.said?.at(-1))}.\n`
}

async function replyTo($: EngineInterface, id: number): Promise<string> {
  const zoomed = (await memhole($, ['zoom', String(id), '--before', '0', '--after', String(REPLY_TURNS), '--public'])) as { turns?: { id: number; role: string | null; text: string }[] }
  const after = (zoomed.turns ?? []).filter(t => t.id !== id)
  const stop = after.findIndex(t => t.role !== 'assistant')
  return (stop < 0 ? after : after.slice(0, stop)).map(t => t.text).join('\n').slice(-REPLY_CHARS)
}

const tried = new Map<string, 'attempted' | 'empty'>()

async function sortOne($: EngineInterface, o: Offer, have: readonly Have[]): Promise<Offer | 'none' | undefined> {
  const asks = (o.said ?? []).map(m => `- ${m.text}`).join('\n')
  if (!asks) return
  const files = have.length ? `\n\nFiles the agent already has:\n${have.map(f => `- ${f.kind} ${f.name}${f.about ? `: ${f.about}` : ''}`).join('\n')}` : ''
  const tail = `${files}\n\nThe messages:\n${asks}`
  let picked = await $.model.classify(`${JUDGE}${tail}`, ['rule', 'skill', 'note', 'none'])
  if (picked === undefined) return
  const unsure = picked === 'none'
  if (unsure) picked = await $.model.classify(`${CLOSEST}${tail}`, ['rule', 'skill', 'note', 'none'])
  if (picked === undefined) return
  if (picked === 'none') return 'none'
  const kind = picked === 'skill' ? 'workflow' : picked
  const replies = (await Promise.all((o.said ?? []).slice(-MAX_REPLIES).map(m => replyTo($, m.id).catch(() => '')))).filter(Boolean)
  const prompt = `Write a ${picked}.\n\nThe messages:\n${asks}\n\nThe replies to the last of them:\n${replies.map(r => `---\n${r}`).join('\n') || '(none kept)'}`
  const wrote = await $.model.complete({ model: await $.session.model(), system: WRITER, prompt, maxTokens: 1500, timeoutMs: 120_000 })
  if (!wrote.isAnswered) return
  if (wrote.text.trim().toLowerCase() === 'none') return 'none'
  const parsed = parseDraft(wrote.text)
  if (!parsed) return
  const keep = (name: string) => memhole($, ['repeats', 'draft', o.key, kind, name, '--new-only', ...(unsure ? ['--unsure'] : [])], draftText(kind, { ...parsed, name }, o)).then(() => name)
  const name = await keep(parsed.name).catch(() => keep(`${parsed.name}-2`))
  return { id: o.id, key: o.key, kind, name, about: parsed.description, ...(unsure ? { unsure: true as const } : {}), chats: o.chats, asks: o.asks, text: o.text }
}

function swap($: EngineInterface, id: number, next: Offer[]) {
  const at = offers.findIndex(o => o.id === id)
  const rest = offers.filter(o => o.id !== id)
  setOffers($, at < 0 ? rest : [...rest.slice(0, at), ...next, ...rest.slice(at)])
}

async function sortShown($: EngineInterface, o: Offer, have: readonly Have[]): Promise<'drafted' | 'unsure' | 'empty' | undefined> {
  try {
    const got = await sortOne($, o, have)
    if (got === 'none') tried.set(o.key, 'empty')
    swap($, o.id, [got === 'none' ? { ...o, plain: true as const } : (got ?? o)])
    return got === 'none' ? 'empty' : got ? (got.unsure ? 'unsure' : 'drafted') : undefined
  } catch (err) {
    $.ui.log(`mem: sorting group ${o.id} failed: ${String(err)}`, { to: 'debug' })
    swap($, o.id, [o])
  }
}

export async function sortNew($: EngineInterface, have: readonly Have[] = []): Promise<{ drafted: number; unsure: number; empty: number; left: number }> {
  const next = offers.filter(o => o.unsorted && !o.sorting && !tried.has(o.key))
  for (const o of next) {
    tried.set(o.key, 'attempted')
    swap($, o.id, [{ ...o, sorting: true }])
  }
  const done: ('drafted' | 'unsure' | 'empty' | undefined)[] = []
  for (let i = 0; i < next.length; i += SORT_AT_ONCE) done.push(...(await Promise.all(next.slice(i, i + SORT_AT_ONCE).map(o => sortShown($, o, have)))))
  const drafted = done.filter(d => d === 'drafted').length, unsure = done.filter(d => d === 'unsure').length, empty = done.filter(d => d === 'empty').length
  return { drafted, unsure, empty, left: done.length - drafted - unsure - empty }
}

export function addNew($: EngineInterface, answer: unknown) {
  const held = new Set(offers.map(o => o.id))
  const incoming = unsortedFrom(answer).filter(o => !held.has(o.id))
    .map(o => tried.get(o.key) === 'empty' ? { ...o, plain: true as const } : o)
  setOffers($, [...offers, ...incoming])
}

export const reminderText = (count: number) =>
  count > 0 ? `mem: ${count} new draft${count === 1 ? '' : 's'}, run /memhole repeats to see ${count === 1 ? 'it' : 'them'}` : undefined

export async function checkRepeats($: EngineInterface) {
  const now = await $.clock.now()
  if (isChecking || !isTyped || (checkedAt !== undefined && now - checkedAt < EVERY_MS)) return
  isChecking = true
  isTyped = false
  checkedAt = now
  try {
    const due = (await memhole($, ['repeats', 'due'])) as Due & { have?: Have[] }
    addNew($, due)
    const got = await sortNew($, due.have ?? [])
    const line = reminderText(got.drafted + got.unsure + got.left)
    if (line) $.ui.toast(line)
  } catch (err) {
    $.ui.log(`mem: the repeats check failed: ${String(err)}`, { to: 'debug' })
  } finally {
    isChecking = false
  }
}

const said = (err: unknown) => (err instanceof Error ? err.message : String(err))

let refused: Offer | undefined
export const lastNo = () => refused

export async function undoNo($: EngineInterface): Promise<boolean> {
  const o = refused
  if (!o) return false
  try {
    await memhole($, ['repeats', 'mark', String(o.id), 'clear'])
  } catch (err) {
    $.ui.toast(`mem: ${said(err)}; the No stays`)
    return false
  }
  refused = undefined
  tried.delete(o.key)
  $.ui.toast(`mem: took back the No to "${o.text.slice(0, 60)}"`)
  return true
}

async function answer($: EngineInterface, offer: Offer, verb: 'save' | 'open' | 'no', onSaved?: () => void) {
  if (verb === 'open') return void (await memhole($, ['repeats', 'answer', offer.key, 'open']).catch(err => $.ui.toast(`mem: ${said(err)}`)))
  setOffers($, offers.filter(o => o.id !== offer.id))
  try {
    const got = (await memhole($, ['repeats', 'answer', offer.key, verb])) as { file?: string; beam_due?: boolean }
    const done = offer.replaces ? `mem: updated the rule ${offer.name} in ${got.file}` : `mem: saved ${offer.name} to ${got.file}`
    const dropped = offer.unsorted ? `mem: said no to "${offer.text.slice(0, 60)}"` : `mem: dropped the draft ${offer.name}`
    $.ui.toast(verb === 'save' ? done : offer.replaces ? `mem: kept the rule ${offer.name} as it was` : dropped)
    refused = verb === 'no' && !offer.replaces ? offer : undefined
    $.ui.invalidate('ui.render')
    if (got.beam_due) void memhole($, ['repeats', 'beam']).catch(err => $.ui.log(`mem: the repeats rules file was not rewritten: ${said(err)}`, { to: 'debug' }))
    if (verb === 'save') onSaved?.()
  } catch (err) {
    setOffers($, [offer, ...offers.filter(o => o.id !== offer.id)])
    $.ui.toast(`mem: ${said(err)}; the offer is back`)
  }
}

export function offerButtons($: EngineInterface, e: Drawn, o: Offer, onSaved?: () => void) {
  const { Button } = $.ui.resolve(e)
  if (o.sorting) return []
  if (o.unsorted) return [h(Button, { key: `no-${o.id}`, label: 'No', dimColor: true, onPress: () => void answer($, o, 'no') })]
  return [
    h(Button, { key: `save-${o.id}`, label: 'Save', onPress: () => void answer($, o, 'save', onSaved) }),
    h(Button, { key: `view-${o.id}`, label: 'View', onPress: () => void answer($, o, 'open') }),
    h(Button, { key: `no-${o.id}`, label: 'No', dimColor: true, onPress: () => void answer($, o, 'no') }),
  ]
}

export function notePrompt(e: { origin: { kind: string }; command?: unknown; isMeta?: boolean }) {
  if ((e.origin.kind === 'composer' || e.origin.kind === 'bridge') && !e.command && !e.isMeta) isTyped = true
}
