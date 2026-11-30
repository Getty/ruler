---
paths:
  - "src/**"
  - "hooks/**"
---

# Changing hook behaviour

Read [docs/design/mechanism.md](../../docs/design/mechanism.md) before you change
what a hook does, when it checks, or what it writes. It is German.

- The check runs at the *second* event after a compaction (`PostToolBatch` or
  `UserPromptSubmit`); the first only moves the marker. Claude Code reports the
  reloaded files after the hook has returned — checking earlier duplicates the core.
- Every path of ruler's hooks exits 0 (only `ensure` passes the starter's code
  through); ruler's own code writes only below `${CLAUDE_PLUGIN_DATA}`. The
  PreCompact block and PostToolBatch context wait for agent-bun-runtime 0.2.1
  (`WAITS-0.2.1` in `src/`).
- A change to when or what ruler attaches needs a measurement first
  (design/measurements.md, skill `ruler-remeasure`), and goes into the design in the
  same commit.
