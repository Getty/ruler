---
name: ruler-remeasure
description: Use when a new Claude Code version ships, when ruler's timing or attach behaviour is in doubt, before changing when a hook checks, or when a design/measurements.md fact needs a fresh date and version — repeating the compaction measurement in a real interactive session with tmux.
---

# Repeat the ruler measurement interactively

`claude -p` and the interactive TUI report reloaded files at different moments, so a
fact measured with `-p` is not yet a fact about ruler. Run the session for real, in
tmux, in a throwaway project. Everything below is a check against the transcript and
ruler's log — never against what the model says: a small model asked "how often is
this in your context?" guesses.

## Set up

Work under your scratchpad, not in the repo. The project needs a marker per file so
a count is unambiguous:

```sh
mkdir -p proj/.claude/rules && cd proj && git init -q .
printf '# T\nMarker-CLAUDE: PINEAPPLE-1\n@notes.md\n' > CLAUDE.md
printf 'Marker-IMPORT: PINEAPPLE-2\n' > notes.md
printf 'Marker-RULE: PINEAPPLE-3\n' > .claude/rules/always.md
printf -- '---\npaths:\n  - "*.py"\n---\nMarker-PATHRULE: PINEAPPLE-4\n' > .claude/rules/py.md
tmux new-session -d -s rt -x 200 -y 50 "claude --plugin-dir <ruler checkout> --model haiku"
```

Expected before any compaction: markers 1–3 known, 4 not. Check the second part in
the transcript: `py.md` must appear in no `instructions` line of `timeline.py`.

## Drive it

```sh
tmux capture-pane -t rt -p | grep -v '^$' | tail -20    # look after every step
```

- First start shows a trust dialog for the directory: `tmux send-keys -t rt Down Enter`
  (the directory is yours).
- Send text and Enter as **two** `send-keys` calls with a `sleep 1` between, and use
  `C-m`: a single `"text" Enter` leaves the text in the input box unsent.
- Sequence: a short prompt → `/compact` (wait until the pane shows `Compacted`) → two more prompts → `/exit`.
  Look at the pane for ruler's `PreCompact … completed successfully` block after `/compact`.

## Read the result

Inspect the log and `pending/` (no `SessionEnd` hook: the log stays after `/exit`
and is pruned after 7 days; delete it between runs so `log.py` shows only this one):

```sh
ls ~/.claude/plugins/data/ruler-inline/pending     # empty = check done
<ruler checkout>/.claude/skills/ruler-remeasure/scripts/log.py
cd proj && <ruler checkout>/.claude/skills/ruler-remeasure/scripts/timeline.py
```

Execute both scripts, don't read them. `log.py` prints ruler's event log; `timeline.py`
(from the project directory) lists prompts, Claude Code's own `instructions`
attachments and every `RULER ATTACH`.

Healthy: after the compaction the log has a `loaded` line with `load_reason: compact`
for every core file, `instructions` follows the next prompt, `ruler attachments: 0`,
`pending/` empty.

Bug: `RULER ATTACH` although the log shows all files reloaded. Then compare the prompt
timestamp with the attachment: about the length of `GRACE` means the check ran before
Claude Code reported the files.

## Variants

- **Forced gap.** Copy the checkout, make its `InstructionsLoaded` handler skip
  `load_reason == "compact"`, and load the copy with `--plugin-dir`. Expect ruler to
  attach the affected files once, at the second event, and not the `include` import.
- **Auto-compaction mid-turn.** Start with
  `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000 CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=40` and give
  prompts that read large files until it fires. Expected: check at the second
  `PostToolBatch`.
- **On Bun (`dist/hook.js`).** Scratch copy of the plugin (`git archive`; the repo has the
  Bun layout: `hooks/ruler` is the `sh` wrapper, `bootstrap/getty-bun.sh` the starter, the
  async `ensure` `SessionStart` hook, no `SessionEnd`), own `HOME`, `XDG_*`, `TMPDIR`,
  `GETTY_HOME`, `BUN_INSTALL`; credentials copied into the temp `HOME/.claude`. Log start/end
  in the scratch copy's wrapper with `date +%s%N` to get hook times (hook events in
  stream-json carry no timestamps). Drive it with
  `claude -p --input-format stream-json --output-format stream-json --verbose
  --include-hook-events --model haiku --plugin-dir <copy>`, one process, the messages
  (prompt with a tool, `/compact`, prompt with a tool, prompt) fed with `sleep 14`-`20`
  between them: that keeps `/compact` and its reload in one process (separate `claude -p
  --resume` processes report every file as `session_start`). `GETTY_BUN_MIRROR` pointing at an
  empty `file://` directory keeps Bun missing for the whole session (`ensure` fails). `log.py`
  and `timeline.py` work with the temp `HOME` and with `CLAUDE_CONFIG_DIR` (fallback
  `~/.claude`); the log stays after the session: delete `$HOME/.claude/plugins/data`
  (and `$CLAUDE_CONFIG_DIR/plugins/data` when set) between runs. Hook stderr is in the stream's `hook_response`
  and in the transcript's `hook_success` and `async_hook_response` attachments, never in the
  text output of `-p`.

## Neutralize

Before a recorded payload goes into `t/fixtures/`, make it match `t/fixtures/README.md`
(k27), then grep the file for the recording user's name and home directory; none may remain:

- the recording user's home directory -> `/home/user`
- the encoded project-folder segment: only its home part `-home-<name>-` becomes `-home-user-`,
  not the whole segment; Claude Code also encodes `.` and `_` as `-`, so grep for the
  encoded form of the name too
- git name and email in recorded summaries -> `user` / `user@example.com`

Say in the README line that the file is neutralized. Do the same for any path or name that
reaches `docs/design/measurements.md` or a card.

## Finish

`tmux send-keys -t rt "/exit"`, `C-m`, then `tmux kill-session -t rt`. Write the result
into `docs/design/measurements.md` as the next *Messung N* with the date the run started and the
version from the pane header (`claude --version`), in the same commit as any code
change it caused. If the result contradicts `docs/design/mechanism.md`, one of them is
a bug — fix the mechanism text too.
