import type { SessionMessage } from 'claude-code'

export type Entry = { n: number; text: string; handle?: string }

const MAX_MESSAGE_CHARS = 20_000
const MAX_TOTAL_CHARS = 200_000
const SHRUNK_MESSAGE_CHARS = 2_000
const PREVIEW_CHARS = 80
const MAX_IMAGE_ROWS = 20

const ENGINE_SUMMARY = /^\s*This session is being continued from a previous conversation/
const MACHINE_ROW = /^(<task-notification|<local-command-|<bash-std|<system-reminder|\[Request interrupted)/
const COMMAND_ROW = /^<command-(name|message)>/
const COMMAND_NAME = /<command-name>\s*([^<]+?)\s*<\/command-name>/
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/
const BASH_ROW = /^<bash-input>([\s\S]*)<\/bash-input>$/
const IMAGE_PLACEHOLDER = /\[Image #\d+\]/
const UNTRACKED_COMMANDS = new Set(['/compact', '/clear'])

const USER_BLOCK = /<user_message n="(\d+)">\n([\s\S]*?)\n<\/user_message>/g
const MARKER_SOURCE = String.raw`\[\[U(\d+)\]\]`
const MARKER_SPLIT = new RegExp(MARKER_SOURCE)
const MARKER_ALL = new RegExp(MARKER_SOURCE, "g")
const OPEN = '<timeline>'
const CLOSE = '</timeline>'

const escapeBlock = (text: string) => text.replaceAll('</user_message>', '<\\/user_message>')
const unescapeBlock = (text: string) => text.replaceAll('<\\/user_message>', '</user_message>')

/** What the person typed in this row, or undefined for a row they did not type. */
export function typedText(message: SessionMessage): string | undefined {
  if (message.role !== 'user' || message.toolResults?.length) return undefined

  const text = message.text.trim()

  if (!text || ENGINE_SUMMARY.test(text) || MACHINE_ROW.test(text)) return undefined

  if (COMMAND_ROW.test(text)) {
    const name = COMMAND_NAME.exec(text)?.[1]

    if (!name || UNTRACKED_COMMANDS.has(name)) return undefined

    return `${name} ${COMMAND_ARGS.exec(text)?.[1] ?? ''}`.trim()
  }

  const bash = BASH_ROW.exec(text)

  return bash ? `! ${bash[1]}` : text
}

/** Keeps both ends of a text longer than `cap` and names what was left out. */
export function clip(text: string, cap: number): string {
  if (text.length <= cap) return text

  const head = Math.floor(cap * 0.6)
  const tail = cap - head
  const omitted = text.length - cap

  return `${text.slice(0, head)}\n[... ${omitted} characters omitted, the session transcript holds them ...]\n${text.slice(-tail)}`
}

function fit(entries: Entry[]): Entry[] {
  const total = entries.reduce((sum, entry) => sum + entry.text.length, 0)

  if (total <= MAX_TOTAL_CHARS) return entries

  return entries.map(entry => ({ ...entry, text: clip(entry.text, SHRUNK_MESSAGE_CHARS) }))
}

/** The earlier summary's messages, then the rows typed since, numbered in order. */
export function collect(messages: readonly SessionMessage[]): Entry[] {
  const summary = messages.find(m => m.role === 'user' && ENGINE_SUMMARY.test(m.text))
  const prior: Entry[] = summary
    ? [...summary.text.matchAll(USER_BLOCK)].map(match => ({
        n: Number(match[1]),
        text: unescapeBlock(match[2] ?? ''),
      }))
    : []
  let n = prior.reduce((max, entry) => Math.max(max, entry.n), 0)
  const fresh = messages.flatMap(message => {
    const typed = typedText(message)

    if (typed === undefined) return []

    const text = clip(typed, MAX_MESSAGE_CHARS)
    const earlier = IMAGE_PLACEHOLDER.test(text) && prior.find(entry => entry.text === text)

    // A row kept for its image is already in the timeline, at its own place.
    if (earlier) {
      earlier.handle = message.handle

      return []
    }

    n += 1

    return [{ n, text, handle: message.handle }]
  })

  return fit([...prior, ...fresh])
}

/** The newest rows with an image that the engine did not keep on its own. */
export function imageRows(
  messages: readonly SessionMessage[],
  kept: ReadonlySet<string | undefined>,
): SessionMessage[] {
  return messages
    .filter(m => m.handle && !kept.has(m.handle) && IMAGE_PLACEHOLDER.test(typedText(m) ?? ''))
    .slice(-MAX_IMAGE_ROWS)
}

export const IMAGE_NOTE =
  'The rows with an [Image #N] placeholder right after this summary are old messages, kept only so their images stay visible. The timeline shows them at their real place. They are already handled, so do not act on them again.'

/** Tells the summarizer to write the timeline with markers in place of the messages. */
export function instructionsFor(entries: readonly Entry[], requested?: string): string {
  const list = entries
    .map(entry => `U${entry.n}: ${entry.text.slice(0, PREVIEW_CHARS).replace(/\s+/g, ' ')}`)
    .join('\n')
  const format = [
    'Chronological timeline. This replaces the "All user messages" section.',
    `Write a block that starts with a line holding only ${OPEN} and ends with a line holding only ${CLOSE}.`,
    'Go through the user messages listed below, in order.',
    'For each one, write its marker, such as [[U3]], alone on a line.',
    'Under the marker, write what happened because of that message: decisions, files changed, results and errors.',
    'A later step replaces each marker with the exact message, so never quote or paraphrase the user inside the timeline.',
    'Write every marker, even when nothing happened under it.',
    'An earlier summary may hold <user_message n="N"> blocks. Use marker [[UN]] for each block and carry its notes over.',
    '',
    'User messages:',
    list,
  ].join('\n')

  return requested ? `${requested}\n\n${format}` : format
}

function render(entry: Entry, notes: string | undefined): string {
  const block = `<user_message n="${entry.n}">\n${escapeBlock(entry.text)}\n</user_message>`

  return notes ? `${block}\n${notes}` : block
}

/**
 * Replaces the markers in a summary with the exact messages, in order.
 *
 * A message with no marker still gets its place by number, and a summary with
 * no timeline gets one at its end, so no message is ever dropped.
 */
export function expand(summary: string, entries: readonly Entry[]): string {
  const ordered = [...entries].sort((a, b) => a.n - b.n)
  const start = summary.indexOf(OPEN)
  const end = summary.lastIndexOf(CLOSE)
  const hasTimeline = start >= 0 && end > start
  const body = hasTimeline ? summary.slice(start + OPEN.length, end) : ''
  const parts = body.split(MARKER_SPLIT)
  const known = new Set(ordered.map(entry => entry.n))
  const notes = new Map<number, string>()
  const lead = [(parts[0] ?? '').trim()]
  let anchor: number | undefined

  for (let i = 1; i < parts.length; i += 2) {
    const n = Number(parts[i])
    const text = (parts[i + 1] ?? '').trim()

    if (known.has(n)) anchor = n
    if (!text) continue
    if (anchor === undefined) lead.push(text)
    else notes.set(anchor, [notes.get(anchor), text].filter(Boolean).join('\n'))
  }

  const timeline = [
    OPEN,
    ...lead.filter(Boolean),
    ...ordered.map(entry => render(entry, notes.get(entry.n))),
    CLOSE,
  ].join('\n')

  if (!hasTimeline) return `${summary}\n\n${timeline}`

  const outside = (text: string) => text.replace(MARKER_ALL, 'user message $1')

  return `${outside(summary.slice(0, start))}${timeline}${outside(summary.slice(end + CLOSE.length))}`
}

