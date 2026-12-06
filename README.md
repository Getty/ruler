# ruler

A Claude Code plugin that keeps your project instructions in context across
compactions.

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
design, which is in German: [docs/design.md](docs/design.md).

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

## Install

You need Claude Code and, on Linux, `git` (Claude Code clones the marketplace with
it), `curl` or GNU `wget` (the setup downloads Bun with it) and `unzip` (it unpacks
Bun; `bsdtar` or a full `python3` will do too, which a Debian or Ubuntu desktop
has). macOS has `curl` and `unzip`; `git` comes with the Xcode Command Line Tools
(`xcode-select --install`). On a minimal Debian or Ubuntu system:

```sh
sudo apt-get update && sudo apt-get install git curl unzip
```

In Claude Code, type:

```
/plugin marketplace add https://github.com/Getty/marketplace.git
/plugin install ruler@getty
```

The first line adds Getty's marketplace under the name `getty`; it works without a
GitHub account. Then quit Claude Code (`/exit`) and start it again: the next
session sets ruler up.

Or load it from a checkout, without a marketplace:

```sh
claude --plugin-dir /path/to/ruler
```

ruler runs on [Bun](https://bun.sh) through getty-bun, a runtime shared by Getty's
plugins; it does not need Python, Node.js or a Bun of your own. The first session
after the install downloads the pinned Bun (about 51 MB; about 103 MB once
installed) into `~/.getty` (or `$GETTY_HOME`) in a `SessionStart` hook that runs
in the background. Until that download has finished, ruler does nothing; later
sessions find Bun in place and start at once. If the download fails, for example
offline, Claude Code reports that hook as failed and the next session tries again.
The download uses `curl` or GNU `wget`; to unpack it, the first of Info-ZIP
`unzip`, `bsdtar` or `python3` that works (Debian's `python3-minimal` alone does
not). If a tool is missing, the hook fails before any download with one
`getty-bun: ` line that names it.

On Linux and macOS the hooks need `sh`. On Windows they start through
`hooks/ruler.exe` and `hooks/getty-bun.exe`, a small launcher that reads its
instructions from the `# winlaunch:` lines of `hooks/ruler` and `hooks/getty-bun`
and runs the getty-bun starter with Windows PowerShell; Git Bash is not needed.

## Keep the core small

Only the core is guaranteed to survive a compaction, and it costs tokens in every
context, before and after.

- Keep `CLAUDE.md` short: only what applies in *every* situation.
- Put material for one part of the code into a rule with `paths:`, a `CLAUDE.md`
  in that subdirectory, or a skill. It loads when needed, and again after a
  compaction.
- `@import` does not make the core smaller. Imported files load at once and
  count as core.
- Files that do not fit are not attached. A hook may add 10,000 characters to the
  context; ruler attaches whole files while they fit and asks Claude to read the
  rest with the Read tool.

## How it works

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

The reasoning and the measurements are in [docs/design.md](docs/design.md) and
`docs/design/`, in German.

## Tests

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run check-dist
bun run check-starters
```

`bun run check` runs typecheck, tests, `check-dist` and `check-starters` in a
row. `check-starters` compares the getty-bun starters in `bootstrap/` with a
fresh render of the agent-bun-runtime template at the pinned `ref` and checks
`gettyBun` in `package.json` against its schema; it fetches those files from
GitHub (`--source DIR` reads a local checkout instead). CI runs typecheck,
tests and `check-dist` on Linux, macOS and Windows with the pinned Bun, and
`check-starters` on Linux. On Linux it also runs `bun run check` through simpici
(`.cicd/`) in the `oven/bun` image of the pinned Bun, rebuilds winlaunch and
compares every committed `.exe`.

The fixtures in `t/fixtures/` are hook payloads recorded from real sessions.

## License

Artistic License 2.0, see [LICENSE](LICENSE).
