# claude_code_compaction_plugin: harness notes

Start with `README.md`. Update it when behaviour changes.

| Thing | Where / value |
|---|---|
| Purpose | Improve compaction. Done so far: every typed user message survives word for word, in order, inside the summary, and images the user sent stay visible. More improvements may follow. |
| Code | `hooks/timeline.ts` is pure logic (collect, instructions, expand). `hooks/register.ts` wires two hooks. |
| Event order (measured on 2.1.319) | `session.compact` down, summarizer, `session.compact` up, then `session.append` door `compaction` for the boundary and the summary row. So the up pass knows the kept rows, and the append hook can edit the row. |
| Why edit at `session.append` | A message returned from `session.compact` without its `handle` is rebuilt as plain, and a message with its handle stands as the engine has it. The append rewrite keeps `isCompactSummary`. |
| Images | `SessionMessage` has no image blocks, and `session.append` can move or drop an image but not add one. So the up pass returns the original row by its `handle`, after the summary: the engine keeps it whole. `collect` links such a row to its timeline entry by text, so it never gets a second entry. |
| State | None across compactions. The previous summary's `<user_message n="N">` blocks are the store. `pending` only bridges one compaction. |
| Trigger `precompute` | Installs nothing and appends no row, so the hook adds instructions and returns. A later compaction reuses the summary; `expand` places messages typed since then by number. Not exercised in a real run yet. |
| Install | Local directory marketplace `compaction`, plugin `compaction@compaction`, user scope. It is read from this folder: edit, then `/reload-plugins`. |
| Testing | `claude plugin test .` for logic. Real run: `claude -p --model haiku --plugin-dir . --output-format json` from a scratch cwd, strip `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SSE_PORT`, then `--resume <id> "/compact"`, and read the `isCompactSummary` row in the transcript. For the automatic path set `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` and send a huge prompt through stdin. Send an image with `--input-format stream-json`. Delete the scratch `~/.claude/projects/...` folder afterwards. A baseline needs `--settings '{"enabledPlugins":{"compaction@compaction":false}}'`: the installed plugin loads even without `--plugin-dir`. |

## Status (0.2.0, built on Claude Code 2.1.319)

Verified in real runs with Haiku: two `/compact` in a row, automatic compaction, a 610,000-character message, and images through both paths. With the plugin disabled, the model answers `NO VEO` about the same image.

Not verified yet:

- Idle compaction. The hooks docs put it under the `auto` trigger, so it should take the same path.
- The `precompute` trigger in a real run.
- Models other than Haiku.
- An image pasted in the terminal. Tests sent it through stream-json with `[Image #1]` typed by hand. Real transcripts hold the same format.
- Whether Claude ever acts again on an old image row. It did not in small Haiku sessions.

Decisions:

- The summarizer's other sections stay free to repeat the timeline. An instruction against repetition was removed in 0.2.0, because it could thin out files and errors.
- The limits are constants in `hooks/timeline.ts`: 20,000 characters per message, 200,000 in total, 20 image rows. Measured typed text in real sessions: about 1,000 tokens typical, about 12,000 at most, under 0.6% of the transcript.
- Keep `idleCompaction` on: the user's words no longer depend on the summarizer.

The folder has no git repository yet, and no remote. Create them only when the user asks.

## Invariants

1. A failure never blocks compaction. `session.compact` has a `.catch` that replays `next(e)`.
2. The summarizer never writes the user's words. Markers go through it; `expand` puts the text in.
3. No message is dropped: `expand` walks the entries, not the markers.

## Conventions

Docs in English; the user writes in Spanish (es-AR, voseo). Commit and push only when asked.
