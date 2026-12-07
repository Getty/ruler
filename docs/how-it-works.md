# How ruler works

Claude Code re-reads `CLAUDE.md` and the rules without `paths:` from disk after a
compaction. In practice some of them are sometimes missing afterwards, and the
summary that replaces the conversation tends to carry a copy of their content —
one that goes stale as soon as you edit the file. ruler does two things about
that:

- **Before a compaction** it tells the summary which instruction files come back
  from disk anyway, so that their content stays out of it.
- **After a compaction** it checks which of those files Claude Code reported as
  reloaded, and attaches the ones that did not come back, read fresh from disk.

When everything came back, ruler adds nothing.

## Why

The documentation says Claude Code re-injects `CLAUDE.md` and rules without
`paths:` after a compaction. We looked at what actually happened: 40 compactions
in 32 local session transcripts (Claude Code 2.1.257 to 2.1.283). In 5 of them
instruction files that had been in context before were not attached afterwards —
in one session `CLAUDE.md` and all rules, for the rest of the session. Without an
instruction about them, five of six compaction summaries we produced also carried
a copy of the files' content. A transcript does not prove the files were out of
the model's context, and the sample is small; it is enough to make a check
cheaper than the risk. How ruler works and how each fact was measured is in the
design, which is in German: [design.md](design.md).

## What is covered

**The core**: the instruction files Claude Code loads when a session starts.

- `CLAUDE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md` in the working directory
  and every directory above it
- `~/.claude/CLAUDE.md`
- rules without `paths:` in `.claude/rules/` and `~/.claude/rules/`
- everything these files pull in with `@import`

**Not covered, on purpose**: rules with `paths:`, a `CLAUDE.md` in a
subdirectory, skills. Claude Code loads these when it reads a matching file, and
loads them again the same way after a compaction. Attaching them always would
defeat their purpose. If one of them has to survive every compaction, make it
core: remove `paths:`, or move the text into the project's `CLAUDE.md`.

## The hooks

| Hook | What ruler does |
|---|---|
| `InstructionsLoaded` | Appends one line per loaded file to a log for the session. |
| `PreCompact` | Prints the list of core files and the request not to copy them into the summary. Claude Code appends this to your own `/compact` instructions. |
| `SessionStart` (`compact`) | Marks the session as compacted. |
| `UserPromptSubmit`, `PostToolBatch` | For a marked session: compares the core with what was reloaded, attaches what is missing, removes the mark. For every other session they return at once, without starting Bun. |
| `SessionStart` (`startup`) | Removes logs and marks older than seven days. |
| `SessionStart` (any) | Installs the pinned Bun if it is missing, in the background (getty-bun `ensure`). |

Claude Code reports the reloaded files only after the first hook that follows a
compaction has returned. ruler therefore checks at the second one: the next
prompt, or the second batch of tool calls. If a file is really missing at that
point, one prompt (after `/compact`) or two requests to the model (compaction in
the middle of a turn) have run without it.

ruler's own code writes only below `${CLAUDE_PLUGIN_DATA}` and opens no network
connection, and every ruler hook ends with exit code 0, whatever happens. The one
exception is the install hook: the getty-bun starter downloads Bun into `~/.getty`
and reports a failed download with exit code 1.

## Limits

- ruler knows what Claude Code reports through `InstructionsLoaded`. A file that
  is reported as reloaded but is not in the context goes unnoticed.
- That a `PreCompact` hook can add to the instructions for the summary is
  documented behaviour of Claude Code (hooks reference, as of 2.1.332). Should
  it stop working, the summary may copy instruction files again; the check after
  the compaction does not depend on it.
- After a compaction you see ruler's list of files in the message that reports
  the compaction. Claude Code shows the output of every `PreCompact` hook there.
- On Windows the test suite runs in CI, through Windows PowerShell 5.1 and
  PowerShell 7; ruler has not yet run in a real Claude Code session on Windows.
- Measured with `claude -p` and, for `/compact`, in an interactive session. The two
  differ in when Claude Code reports the reloaded files, which is why ruler checks
  at the second event. Automatic compaction in an interactive session has not been
  measured separately.

The reasoning and the measurements are in [design.md](design.md) and
[design/](design/), in German.
