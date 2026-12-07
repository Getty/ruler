# Developing ruler

To run the plugin from a checkout, see [install.md](install.md#load-it-from-a-checkout).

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
