# winlaunch

Claude Code on Windows starts an exec-form hook whose command has no
extension (`${CLAUDE_PLUGIN_ROOT}/hooks/x` with `args`) as `hooks/x.exe`;
Linux and macOS start `hooks/x` itself. `winlaunch.exe` is that `.exe`: it
reads `# winlaunch:` lines from the script next to it and starts what they
name, or exits 0 silently when there are none. The header of `winlaunch.c`
has the details.

- `build.py OUT.exe` builds it reproducibly with zig 0.13 (`pip install
  ziglang==0.13.0.post1`); the same source gives the same bytes on Windows
  and Linux.
- `test_winlaunch.py PATH\TO\winlaunch.exe` tests it on Windows.
- `.cicd/python+3.12+test.winlaunch.sh` rebuilds it in CI and checks every
  committed `hooks/*.exe` and `bin/*.exe` against that build.

The source of truth is `tools/winlaunch` in the windows-developer hub; plugins
carry a copy. After changing `winlaunch.c`, rebuild and copy the result over
every `.exe` of the plugin.

**Ruler-local proposal for the shared source** (k11, not in the hub yet): the
program word `powershell` (Windows PowerShell 5.1 by its path in the system
directory, started with `-NoLogo -NoProfile -NonInteractive -ExecutionPolicy
Bypass`, for the getty-bun starter `getty-bun.ps1`) and the directive
`exitcode 0` (exit 0 whatever the child returns). This copy differs from
`tools/winlaunch` by these two until the hub adopts them or replaces them;
then this copy follows the hub again.
