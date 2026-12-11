# Compaction

Compaction replaces a long conversation with a summary, and the summary rewrites what you said. This plugin keeps every message you typed, word for word, in chronological order inside that summary. Each message is followed by what happened because of it. Images you sent stay visible too.

```
<timeline>
<user_message n="1">
Rule 1: never push until I review it. Create notes.txt.
</user_message>
Created notes.txt. No push.
<user_message n="2">
Use tabs, not spaces.
</user_message>
Recorded the rule. No files changed.
</timeline>
```

It runs on every compaction of the main conversation: `/compact`, automatic compaction and idle compaction. There is nothing to configure or invoke.

## How it works

1. A `session.compact` hook collects the messages you typed. Messages from earlier compactions come back from the previous summary, so the plugin keeps no state of its own.
2. The hook asks the summarizer for a timeline that uses short markers, such as `[[U3]]`, in place of your messages. The summarizer never copies your words, so it cannot change them.
3. A `session.append` hook rewrites the summary row before the engine stores it. Each marker becomes the exact message.

4. Normal compaction drops the images you sent. The hook keeps each message row that holds an image right after the summary, because no hook can add an image to the summary itself. A note in the summary tells Claude those rows are old and already handled.

Your instructions after `/compact` still reach the summarizer. A message the summarizer forgot still gets its place by number. A summary with no timeline gets one at its end. A message the engine keeps after the summary is not repeated.

## Limits

- A message over 20,000 characters keeps its start and end. A note in its place says how many characters were left out.
- When all messages together pass 200,000 characters, each one is cut to 2,000 characters. This stops the timeline from filling the context again.
- The newest 20 message rows with images are kept. Older ones stay in the timeline as text, with their `[Image #N]` placeholder. Each kept image uses context after every compaction.
- Images in tool results, such as screenshots Claude takes, are not kept.
- The hook finds images by the `[Image #N]` placeholder in the message text.
- Messages summarized before you installed the plugin cannot be recovered in that session.
- Subagent compactions are left as they are.
- The hook recognizes the engine's summary by its opening sentence. If a Claude Code release changes that sentence, an old summary reads as a typed message until the plugin is updated.

## Install

```
claude plugin marketplace add "/path/to/claude_code_compaction_plugin"
claude plugin install compaction@compaction
```

Restart Claude Code afterwards. The plugin needs a Claude Code build with hooks modules; it was built on 2.1.319. The API is early access and can change between releases.

## Develop

```
claude plugin validate .
claude plugin test .
```

## License

MIT
