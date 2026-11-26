---
name: ruler-core
description: Use when working in ruler, the Claude Code plugin that keeps CLAUDE.md and the rules without paths in context across compactions — its layout, test command, conventions, commit and release path, and the traps of this repository.
---

# ruler: project facts

ruler is a Claude Code plugin (`ruler@getty` in the Getty marketplace). It keeps the
*core* (the instruction files Claude Code loads at session start) in context across
every compaction, and keeps copies of them out of the compaction summary. Spec:
`docs/design.md` (German); how it works: `docs/design/mechanism.md`; what was
measured: `docs/design/measurements.md`. Source: `CLAUDE.md`, `README.md`.

## Layout

Source: the layout table in `docs/design.md`.

| Path | Holds |
|---|---|
| `.claude-plugin/plugin.json` | manifest; no `version`: Claude Code takes it from the commit |
| `hooks/hooks.json` | the six hooks, exec form, `hooks/ruler` with the event as argument, 5 s timeout |
| `hooks/ruler` | `sh` starter: leaves at once for `PostToolBatch`/`UserPromptSubmit` unless a session is pending, else `python3 -s -m ruler.hook`; its `# winlaunch:` lines drive `hooks/ruler.exe` on Windows |
| `hooks/ruler.exe` | winlaunch build, a copy (see Traps) |
| `lib/ruler/` | `log.py` event log and marker, `core.py` core from the log and from disk, `compact.py` `PreCompact` block, `restore.py` gap and context, `hook.py` entry, fail-open |
| `t/` | unittest suite, flat; `helper.py` replays recorded sessions; `fixtures/` recorded hook payloads |
| `winlaunch/` | C source and reproducible build of the Windows launcher |
| `.cicd/`, `.github/workflows/ci.yml` | CI through simpici on Ubuntu; also rebuilds winlaunch with zig and compares every committed `.exe` byte for byte |
| `.claude/rules/` | `paths:` signposts into the design; `.local.*` are installed house rules |
| `.claude/skills/ruler-remeasure/` | repeating the measurement interactively (developer skill, not part of the plugin) |
| `Changes` | changelog, CPAN format, `{{$NEXT}}` on top |

## Commands

- Check: `python3 -m unittest discover -s t -v` (99 tests, about 6 s, no network).
- Run the plugin from a checkout: `claude --plugin-dir <checkout>`.
- Rebuild winlaunch: `winlaunch/build.py OUT.exe` (needs `ziglang==0.13.0.post1`
  from pip, so the network; CI does it).

## Conventions

Source: `CLAUDE.md`.

- Python 3, stdlib only.
- Fail open: every hook path exits 0. ruler uses documented hooks only, writes only
  below `${CLAUDE_PLUGIN_DATA}` (no bytecode either), opens no network connection and
  starts no subprocess. Details: mechanism, *Fehlerverhalten*.
- Measured, not remembered: hook payload shapes, event order and size limits come from
  a recorded fixture or the current docs at code.claude.com/docs; every such fact in
  the design carries its date and Claude Code version.
- The design stays true: a finding goes into `docs/design.md` (or `docs/design/`) in the
  same change as the code it affects; where code and design disagree, one is a bug.
- A change to when or what ruler attaches needs a measurement first (rule
  `mechanism.md`, skill `ruler-remeasure`).
- Language: the design is German; code, comments, README, commit messages and every
  text ruler puts in front of the model are English.
- `CLAUDE.md` and every rule without `paths:` are core: they cost tokens in every
  context. Material for one part of the code goes into a rule with `paths:`.
- Project files describe the project, never the machine it is checked out on: no
  hostname, RAM or local-setup facts, and no rules derived from them. Measurements
  describe the test setup (layout, flags, versions).

## Commits, changelog, release

Source: `CLAUDE.md`, `Changes`, commit `ffaaf00`.

- Summary imperative or `<component>: <what>`; no Conventional Commits type, no
  `--signoff` (skill `getty-git-commit-style`). Commits before 2026-11 used type
  prefixes; do not copy them.
- `Changes`: user-visible changes go under `{{$NEXT}}`; a release stamps that line as
  `<version>  <UTC timestamp>` (see `0.1.1`). There are no git tags.
- The plugin version comes from the commit: every push to `main` reaches marketplace
  users through auto-update. A push to `main` is a release.

## Traps

- `winlaunch/` and `hooks/ruler.exe` are a copy of `tools/winlaunch` in the
  windows-developer hub (`winlaunch/README.md`). Change the source there, rebuild, copy
  the build over every `.exe`; never edit the `.exe` or patch `winlaunch.c` here alone.
- Windows paths (`hooks/ruler.exe`, case-folded path comparison) do not run on Linux;
  the CI is Ubuntu only. Say which platforms a check ran on.
- `t/fixtures/` holds recorded payloads (`t/fixtures/README.md`); never edit by hand.
  `t/helper.py` replays them at a moved project path.
- `claude -p` and the interactive TUI report reloaded files at different moments
  (Messung 7); a timing fact measured only with `-p` is not yet a fact about ruler.
