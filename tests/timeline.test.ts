import { expect, test } from 'claude-code/testing'
import { clip, collect, expand, imageRows, instructionsFor, typedText } from '../hooks/timeline.ts'

const user = (text: string, handle?: string) => ({ role: 'user' as const, text, toolUses: [], handle })
const SUMMARY_HEAD = 'This session is being continued from a previous conversation that ran out of context.\n'

test('only what the person typed counts', () => {
  expect(typedText(user('fix the bug'))).toBe('fix the bug')
  expect(typedText(user('<task-notification>\n<task-id>1</task-id>'))).toBe(undefined)
  expect(typedText(user('<local-command-stdout>Compacted</local-command-stdout>'))).toBe(undefined)
  expect(typedText(user('[Request interrupted by user]'))).toBe(undefined)
  expect(typedText(user(`${SUMMARY_HEAD}Summary:`))).toBe(undefined)
  expect(typedText({ ...user(''), toolResults: [] })).toBe(undefined)
  expect(typedText({ role: 'assistant', text: 'hi', toolUses: [] })).toBe(undefined)
})

test('a command reads as typed, and /compact is left out', () => {
  const row = '<command-message>handoff</command-message>\n<command-name>/handoff</command-name>\n<command-args>-p "go"</command-args>'

  expect(typedText(user(row))).toBe('/handoff -p "go"')
  expect(typedText(user('<command-name>/compact</command-name>\n<command-message>compact</command-message>'))).toBe(undefined)
  expect(typedText(user('<bash-input>ls</bash-input>'))).toBe('! ls')
})

test('markers become the exact messages, in order, with their notes', () => {
  const entries = [{ n: 1, text: 'first  message\nline two' }, { n: 2, text: 'second' }]
  const summary = 'head\n<timeline>\n[[U1]]\nwe did a\n[[U2]]\nwe did b\n</timeline>\ntail'

  expect(expand(summary, entries)).toBe(
    'head\n<timeline>\n<user_message n="1">\nfirst  message\nline two\n</user_message>\nwe did a\n<user_message n="2">\nsecond\n</user_message>\nwe did b\n</timeline>\ntail',
  )
})

test('markers out of order are put in order, a missing one gets its place', () => {
  const entries = [{ n: 1, text: 'a' }, { n: 2, text: 'b' }, { n: 3, text: 'c' }]
  const out = expand('<timeline>\n[[U3]]\nnotes c\n[[U1]]\nnotes a\n</timeline>', entries)

  expect(out.indexOf('n="1"') < out.indexOf('notes a')).toBe(true)
  expect(out.indexOf('notes a') < out.indexOf('n="2"')).toBe(true)
  expect(out.indexOf('n="2"') < out.indexOf('n="3"')).toBe(true)
  expect(out.indexOf('n="3"') < out.indexOf('notes c')).toBe(true)
})

test('a summary with no timeline still gets every message', () => {
  const out = expand('plain summary', [{ n: 1, text: 'a' }])

  expect(out.startsWith('plain summary\n\n<timeline>')).toBe(true)
  expect(out.includes('<user_message n="1">\na\n</user_message>')).toBe(true)
})

test('a marker with no message leaves its notes under the one before', () => {
  const out = expand('<timeline>\n[[U1]]\na\n[[U9]]\nb\n</timeline> see [[U9]]', [{ n: 1, text: 'x' }])

  expect(out.includes('[[U9]]')).toBe(false)
  expect(out.includes('a\nb')).toBe(true)
  expect(out.endsWith('see user message 9')).toBe(true)
})

test('a second compaction reads the first one back, word for word', () => {
  const text = 'odd </user_message> text'
  const first = collect([user(text, 'h1')])
  const summary = SUMMARY_HEAD + expand('<timeline>\n[[U1]]\nnotes\n</timeline>', first)
  const second = collect([user(summary, 'h2'), user('new one', 'h3')])

  expect(second.map(entry => entry.n)).toEqual([1, 2])
  expect(second[0]?.text).toBe(text)
  expect(second[1]?.text).toBe('new one')
})

test('a very long message keeps both ends', () => {
  const out = clip(`${'a'.repeat(100)}${'b'.repeat(100)}`, 100)

  expect(out.startsWith('a'.repeat(60))).toBe(true)
  expect(out.endsWith('b'.repeat(40))).toBe(true)
  expect(out.includes('100 characters omitted')).toBe(true)
})

test('messages over the total budget shrink', () => {
  const rows = Array.from({ length: 12 }, (_, i) => user('x'.repeat(19_000), `h${i}`))

  expect(collect(rows).every(entry => entry.text.length < 2_200)).toBe(true)
})

test('the instructions keep what the person asked for and list each message', () => {
  const out = instructionsFor([{ n: 4, text: 'hola\nque tal' }], 'focus on the bug')

  expect(out.startsWith('focus on the bug\n\n')).toBe(true)
  expect(out.includes('U4: hola que tal')).toBe(true)
})

test('a row with an image is kept, unless the engine kept it', () => {
  const rows = [user('look [Image #1]', 'a'), user('plain', 'b'), user('this too [Image #2]', 'c')]

  expect(imageRows(rows, new Set(['c'])).map(m => m.handle)).toEqual(['a'])
})

test('only the newest image rows are kept', () => {
  const rows = Array.from({ length: 25 }, (_, i) => user(`img ${i} [Image #${i}]`, `h${i}`))
  const kept = imageRows(rows, new Set())

  expect(kept.length).toBe(20)
  expect(kept[0]?.handle).toBe('h5')
})

test('a row kept for its image does not enter the timeline twice', () => {
  const summary = SUMMARY_HEAD + expand('<timeline>\n[[U1]]\nnotes\n</timeline>', [{ n: 1, text: 'look [Image #1]' }])
  const entries = collect([user(summary, 's'), user('look [Image #1]', 'img'), user('next', 'n')])

  expect(entries.map(entry => [entry.n, entry.handle])).toEqual([[1, 'img'], [2, 'n']])
})
