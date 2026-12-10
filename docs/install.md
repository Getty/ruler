# Installing ruler

The short version is in the [README](../README.md#install). This page has the
details.

## Requirements

You need Claude Code and, on Linux, `git` (Claude Code clones the marketplace with
it), `curl` or GNU `wget` (the setup downloads Bun with it) and `unzip` (it unpacks
Bun; `bsdtar` or a full `python3` will do too, which a Debian or Ubuntu desktop
has; without any of them, see below). macOS has `curl` and `unzip`; `git` comes
with the Xcode Command Line Tools (`xcode-select --install`). The `apt-get` line
for a minimal Debian or Ubuntu system is in the README.

The marketplace line adds Getty's marketplace under the name `getty`; it works
without a GitHub account.

## Load it from a checkout

Without a marketplace:

```sh
claude --plugin-dir /path/to/ruler
```

## What the first session downloads

ruler runs on [Bun](https://bun.sh) through getty-bun, a runtime shared by Getty's
plugins; it does not need Python, Node.js or a Bun of your own. The first session
after the install downloads the pinned Bun (about 51 MB; about 103 MB once
installed) into `~/.getty` (or `$GETTY_HOME`) in a `SessionStart` hook that runs
in the background; what that means for the first session is in the README,
[First run](../README.md#first-run).

The download uses `curl` or GNU `wget`; to unpack it, the first of Info-ZIP
`unzip`, `bsdtar` or `python3` that works (Debian's `python3-minimal` alone does
not). With none of them, on Debian and Ubuntu, and on Fedora and RHEL when you are
not root, the setup fetches `unzip` from your distribution's own package (signature
checked, without root) into its temporary directory under `~/.getty` and removes it
afterwards. That downloads from your distribution's package mirror too: the
package, and first apt's package lists when the system has none it can use.

## Windows

On Linux and macOS the hooks need `sh`. On Windows they start through
`hooks/ruler.exe` and `hooks/getty-bun.exe`, a small launcher that reads its
instructions from the `# winlaunch:` lines of `hooks/ruler` and `hooks/getty-bun`
and runs the getty-bun starter with Windows PowerShell; Git Bash is not needed.

How far Windows is tested: [Limits](how-it-works.md#limits).

## Troubleshooting

- **The download fails**, for example offline: Claude Code reports that hook as
  failed and the next session tries again.
- **A tool is missing**: the hook fails before any download with one
  `getty-bun: ` line that names it. When the missing tool is the downloader
  (`curl`, `wget`) or the unpacker, the line ends, on a known distribution, with
  the command that installs it.
