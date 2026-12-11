---
name: ruler-core
description: Use when working in ruler, the Claude Code plugin that keeps CLAUDE.md and the rules without paths in context across compactions — its layout, test command, conventions, commit and release path, and the traps of this repository.
---

# ruler: project facts

ruler is a Claude Code plugin (`ruler@getty` in the Getty marketplace). It keeps the
*core* (the instruction files Claude Code loads at session start) in context across
every compaction, and asks the compaction summary to leave copies of them out. Spec:
`docs/design.md` (German); how it works: `docs/design/mechanism.md`; what was
measured: `docs/design/measurements.md`. Source: `CLAUDE.md`, `README.md`.

## Layout

Source: the layout table in `docs/design.md`.

| Path | Holds |
|---|---|
| `.claude-plugin/plugin.json` | manifest; no `version`: Claude Code takes it from the commit |
| `hooks/hooks.json` | five ruler hooks, exec form, `hooks/ruler <Event>`, 5 s (`InstructionsLoaded` async); `SessionStart` `hooks/getty-bun ensure`, async, 600 s, installs Bun; no `SessionEnd` |
| `hooks/ruler` | `sh` wrapper: leaves at once without `CLAUDE_PLUGIN_DATA` and, for `PostToolBatch`/`UserPromptSubmit`, unless a session is pending; else `sh bootstrap/getty-bun.sh run-ready dist/hook.js claude-code <Event>` without `exec`, then `exit 0`. Its `# winlaunch:` lines drive `hooks/ruler.exe` |
| `hooks/getty-bun` | launcher for `ensure`; passes the starter's exit code through |
| `hooks/*.exe` | winlaunch build, byte copies (see Traps) |
| `bootstrap/getty-bun.{sh,ps1}` | getty-bun starters, a render of `getty-bun-install` (skilletor source `agent-bun-runtime`, `vars.bun_version`); never edit |
| `package.json`, `bun.lock`, `tsconfig.json` | `gettyBun` pin (Bun 1.4.5), SDK `@getty/agent-bun-runtime` exact (`0.3.4`, from npm) |
| `src/` | `log.ts` event log and marker, `core.ts` core from log and disk, `compact.ts` `PreCompact` block, `restore.ts` gap and context, `handlers.ts` dispatch, `entry.ts`/`hook.ts` entry on the SDK codec; `compat.ts` Python semantics the on-disk format depends on; `*.test.ts` the suite; `check-*.{sh,ts}` drift checks |
| `dist/hook.js` | committed bundle of `src/hook.ts` |
| `t/fixtures/` | recorded hook payloads, read by the tests |
| `winlaunch/` | C source and reproducible build of the Windows launcher |
| `.cicd/`, `.github/workflows/ci.yml` | CI: job `simpici` on Ubuntu runs `.cicd/*.sh` (Bun checks in `oven/bun`, winlaunch rebuild + `cmp`); job `test` runs typecheck, tests and `check-dist` on setup-bun 1.4.5 on Linux, macOS and Windows (Windows: conformance suite also through PowerShell 7), `check-starters` on Linux |
| `.claude/rules/` | `paths:` signposts into the design; `.local.*` are installed house rules |
| `.claude/skills/ruler-remeasure/` | repeating the measurement (developer skill, not part of the plugin) |
| `Changes` | changelog, CPAN format, `{{$NEXT}}` on top |

## Commands

- Check: `bun install --frozen-lockfile && bun run check` (typecheck, `bun test`,
  `check-dist`, `check-starters`, `check-remeasure`; `check-starters` fetches the provider's templates from GitHub, `check-remeasure` needs python3).
  Use Bun 1.4.5; set `HOME`, `BUN_INSTALL_CACHE_DIR`, `XDG_CACHE_HOME`, `TMPDIR` to a
  scratch dir, or Bun's transpiler cache lands in `~/.bun`.
- Rebuild `dist/`: `bun run build`. Re-render the starters: `skilletor sync --scope project`,
  then copy `.claude/skills/getty-bun-install/bootstrap/getty-bun.{sh,ps1}`.
- Run the plugin from a checkout: `claude --plugin-dir <checkout>`.
- Rebuild winlaunch: `winlaunch/build.py OUT.exe` (needs `ziglang==0.13.0.post1`
  from pip, so the network; CI does it).

## Conventions

Source: `CLAUDE.md`.

- TypeScript on getty-bun; the SDK is the only dependency, bundled into `dist/hook.js`.
- Fail open: every path of ruler's hooks exits 0; only `ensure` passes the starter's
  code through. ruler uses documented hooks only; its own code writes only below
  `${CLAUDE_PLUGIN_DATA}`, opens no network connection and starts no process but the
  starter. The starter installs Bun only in `ensure`. Details: mechanism,
  *Fehlerverhalten*.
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
  `<version>  <UTC timestamp>` (see `0.11.0`).
- A release is tagged `v<version>`; the marketplace entry `ruler@getty` names the tag
  as its `ref`, and users auto-update to that commit (the manifest has no `version`).

## Traps

- `winlaunch/` and `hooks/*.exe` are a copy of `tools/winlaunch` in the
  windows-developer hub (`winlaunch/README.md`), ahead of it by `run powershell` and
  `exitcode 0` (k11, proposed to the hub). Change the source there, rebuild, copy the
  build over every `.exe`; never edit an `.exe`.
- Windows paths (`hooks/*.exe`, `getty-bun.ps1`, case-folded path comparison, append
  mode) do not run on Linux; CI runs the suite on Windows, never Claude Code or
  `hooks/*.exe`. Say which platforms a check ran on.
- The SDK comes from npm, exact `0.3.4`; the skilletor source `agent-bun-runtime` is pinned
  to the tag `v0.3.4`, which `check-starters` reads; there is no `vendor/`.
- `t/fixtures/` holds recorded payloads (`t/fixtures/README.md`); never edit by hand.
  `src/testlib.ts` replays them at a moved project path.
- `claude -p` and the interactive TUI report reloaded files at different moments
  (Messung 7); a timing fact measured only with `-p` is not yet a fact about ruler.
