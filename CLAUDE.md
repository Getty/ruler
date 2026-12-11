# ruler — CLAUDE.md

Claude Code plugin for the Getty marketplace. It keeps the **core** — the
instruction files Claude Code loads at session start — in context across every
compaction, and asks the compaction summary to leave copies of them out.

**[docs/design.md](docs/design.md) is the spec** — problem, scope, success
criterion. It is written in German: *Kern* = core, *Baustein* = building block,
*Stufe* = stage. How ruler works is in [docs/design/mechanism.md](docs/design/mechanism.md),
what we measured in [docs/design/measurements.md](docs/design/measurements.md); the
rules in `.claude/rules/` point there when you touch `src/`, `hooks/` or `t/`. Read
the index before judging whether something is in scope. Repeat a measurement with
the skill `ruler-remeasure`.

## Status

2026-09-29: all stages are done, accepted with `claude -p` and in an interactive
session (which found and fixed a duplicate re-attach after `/compact`); README and
marketplace entry (`ruler@getty`) are there. Open: interactive auto-compaction and
forced-gap runs, see design, *Offen*. 2026-12-06: release 0.11.0; ruler runs as
TypeScript on getty-bun, Python is gone. 2026-12-10: the recorded fixtures carry no
personal paths (k27); 0.11.1 stamped, tagged after CI by the hub. 2026-12-11:
`@getty/agent-bun-runtime` exactly `0.3.4` from npm, skills ref `v0.3.4`
(0.11.2 stamped). CI runs on Linux,
macOS and Windows; a run in a real Claude Code session on Windows is still open.
Update this paragraph when that changes.

## Rules

- **Measured, not remembered.** Hook payload shapes, event order and size
  limits come from a recorded payload in `t/fixtures/` or from the current docs
  at code.claude.com/docs — they change between Claude Code versions. Every
  such fact in the design carries its date and Claude Code version.
- **Fail open.** Every path of ruler's hooks exits 0, except that the async
  `ensure` hook passes the starter's code through. ruler uses documented
  hooks only; its own code (wrappers and entry) writes only under
  `${CLAUDE_PLUGIN_DATA}`, opens no network connection and starts no process
  but the getty-bun starter. The starter follows the getty-bun contract and
  installs Bun only in `ensure`. Details: mechanism, *Fehlerverhalten*.
- **The design stays true.** Findings go into `docs/design.md` in the same
  change as the code they affect; where code and design disagree, one of them
  is a bug.
- TypeScript on getty-bun (Bun 1.4.5, `@getty/agent-bun-runtime`), no runtime
  dependencies beyond the SDK. Check: `bun install --frozen-lockfile && bun run check`.
- The design is German; code, comments, README, commit messages and every text
  ruler puts in front of the model are English.
- Commits: summary imperative or `<component>: <what>`, no Conventional Commits type (`feat:`, `fix:` …), no `--signoff`.

## The agent team

Start Claude in this folder. The session you talk to hands the work to the right agent.

- `ruler-worker`: hook code, library, tests, CI, the winlaunch copy, and the design and README in the same change.
- `ruler-measurer`: measurements in real Claude Code sessions, new fixtures, the next *Messung*.
- `ruler-reviewer`: checks a finished card and runs the tests itself; changes nothing.
- `ruler-release-manager`: commits reviewed work, writes `Changes`, checks a release on request.

`OWNERS` is the authoritative write-path map. Work is tracked with karr (`karr board`);
rules in `.claude/rules/ruler-rules.md`. Nothing is pushed, released or posted without
your word, unless the project rules allow it: the karr board, which goes to `origin`
with every change.

## This file is core

It is loaded into every context and ruler re-attaches it after every
compaction, so it holds only what applies to every task. Material for one part
of the code goes into `.claude/rules/*.md` with `paths:`; reasoning and
evidence go into the design.
