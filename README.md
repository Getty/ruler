# ruler

A Claude Code plugin that keeps your project instructions in context across
compactions, and asks the compaction summary to leave copies of them out. It is for
you if you keep instructions for Claude Code in `CLAUDE.md` or in rules without
`paths:`.

## Install

On Linux, Claude Code needs `git` to clone the marketplace, and the setup needs
`curl` or GNU `wget` and a tool to unpack Bun (macOS and other options:
[docs/install.md](docs/install.md)). On a minimal Debian or Ubuntu system:

```sh
sudo apt-get update && sudo apt-get install git curl unzip
```

In Claude Code, type:

```
/plugin marketplace add https://github.com/Getty/marketplace.git
/plugin install ruler@getty
```

Then quit Claude Code (`/exit`) and start it again: the next session sets ruler up.

## First run

The first session after the install downloads the pinned Bun in the background.
Until that download has finished, ruler does nothing; later sessions find Bun in
place and start at once.

Then work as usual. After a compaction you see ruler's list of files in the
message that reports the compaction: the instruction files that come back from
disk anyway. ruler then checks which of them Claude Code reported as reloaded and
attaches the ones that did not come back, read fresh from disk. When everything
came back, ruler adds nothing.

## More

- [Install details](docs/install.md): requirements, loading from a checkout, the
  Bun download, Windows, troubleshooting
- [How it works](docs/how-it-works.md): why, which files are covered, the hooks,
  limits
- [Development](docs/development.md): tests and CI
- [Design](docs/design.md): reasoning and measurements, in German

## Keep the core small

Only the core is guaranteed to survive a compaction, and it costs tokens in every
context, before and after. The core is the set of instruction files Claude Code
loads when a session starts ([what is covered](docs/how-it-works.md#what-is-covered)).

- Keep `CLAUDE.md` short: only what applies in *every* situation.
- Put material for one part of the code into a rule with `paths:`, a `CLAUDE.md`
  in that subdirectory, or a skill. It loads when needed, and again after a
  compaction.
- `@import` does not make the core smaller. Imported files load at once and
  count as core.
- Files that do not fit are not attached. A hook may add 10,000 characters to the
  context; ruler attaches whole files while they fit and asks Claude to read the
  rest with the Read tool.

## License

Artistic License 2.0, see [LICENSE](LICENSE).
