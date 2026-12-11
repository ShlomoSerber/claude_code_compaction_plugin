import type { Register } from 'claude-code'
import { IMAGE_NOTE, collect, expand, imageRows, instructionsFor, type Entry } from './timeline.ts'

/** The messages of the compaction in progress, from its result to its summary row. */
let pending: { entries: Entry[]; hasImages: boolean } | undefined

const withNote = (text: string, hasImages: boolean) =>
  hasImages ? `${text}\n\n${IMAGE_NOTE}` : text

export const register: Register = on => {
  on('session.compact', async ($, e, next) => {
    if (e.agentId) return next(e)

    const entries = collect(e.messages)

    pending = undefined

    if (entries.length === 0) return next(e)

    const result = await next({ ...e, instructions: instructionsFor(entries, e.instructions) })

    if (result.skip !== undefined || e.trigger === 'precompute') return result

    // A row the engine keeps after the summary stays where it is: listing it too would repeat it.
    const kept = new Set(result.messages.map(message => message.handle))

    const rows = imageRows(e.messages, kept)

    pending = {
      entries: entries.filter(entry => !entry.handle || !kept.has(entry.handle)),
      hasImages: rows.length > 0,
    }

    if (rows.length === 0) return result

    // Only the row itself holds the image, and no hook can add one to the summary.
    const before = new Set(e.messages.map(message => message.handle))
    const at = result.messages.findIndex(message => !before.has(message.handle)) + 1

    return {
      ...result,
      messages: [...result.messages.slice(0, at), ...rows, ...result.messages.slice(at)],
    }
  }).catch(($, e, next) => next(e))

  on('session.append', { door: 'compaction' }, ($, e, next) => {
    const plan = pending

    if (e.agentId || e.message.type !== 'user' || !plan) return next(e)

    pending = undefined

    const content = e.message.content.map(block =>
      block.type === 'text' && typeof block.text === 'string'
        ? { ...block, text: withNote(expand(block.text, plan.entries), plan.hasImages) }
        : block,
    )

    return next({ ...e, message: { ...e.message, content } })
  })
}
