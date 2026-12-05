// Black-box checks of what Claude Code starts: hooks/hooks.json, the sh wrapper
// hooks/ruler and the launcher hooks/getty-bun, run as processes the way an
// exec-form hook runs them. The wrapper hands over to the getty-bun starter
// (bootstrap/getty-bun.sh run-ready); every path of the wrapper exits 0.
//
// A "ready" slot here is built by hand below a scratch GETTY_HOME: the starter's
// receipt lines and bin/bun as a link to the Bun running this suite, so no test
// downloads anything. POSIX only: on Windows Claude Code starts hooks/*.exe
// (winlaunch), which these tests do not run, so the groups that run the sh
// wrapper and a hand-built slot are skipped there (the starter, run through
// Git Bash, forwards to PowerShell and needs the Windows environment, a
// slot with bin/bun.exe and no symlink). The groups on hooks.json and the
// launchers read files only and run everywhere.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as compact from "./compact.js";
import { MAX_INPUT_BYTES } from "./entry.js";
import * as log from "./log.js";
import { ROOT, cleanup, tempDir, tree } from "./testlib.js";

afterAll(cleanup);

const WRAPPER = join(ROOT, "hooks", "ruler");
const LAUNCHER = join(ROOT, "hooks", "getty-bun");
const STARTER = join(ROOT, "bootstrap", "getty-bun.sh");
const POSIX = process.platform !== "win32";
const EVENTS = Object.keys(MAX_INPUT_BYTES);
const PATH = process.env["PATH"] ?? "/usr/bin:/bin";

let root: string, data: string, cwd: string, home: string, getty: string;
beforeEach(() => {
  root = tempDir();
  data = join(root, "data");
  cwd = join(root, "p");
  home = join(root, "home");
  getty = join(root, "getty");
  tree(root, { "p/CLAUDE.md": "# p\n\nMarker: STARTER.\n" });
  mkdirSync(home);
});

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function spawn(cmd: string[], stdin: string, env: Record<string, string | undefined>): Run {
  const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) as Record<string, string>;
  const run = Bun.spawnSync(cmd, { stdin: new TextEncoder().encode(stdin), stdout: "pipe", stderr: "pipe", env: clean, cwd });
  return { code: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

function baseEnv(): Record<string, string | undefined> {
  return { PATH, HOME: home, CLAUDE_PLUGIN_DATA: data, CLAUDE_PLUGIN_ROOT: ROOT, GETTY_HOME: getty, TMPDIR: root };
}

/** One hook through hooks/ruler; the wrapper must exit 0 whatever happens. */
function start(event: string, fields: Record<string, unknown> = {}, opts: { text?: string; env?: Record<string, string | undefined>; wrapper?: string } = {}): Run {
  const payload = { session_id: "abc", cwd, hook_event_name: event, ...fields };
  const run = spawn([opts.wrapper ?? WRAPPER, event], opts.text ?? JSON.stringify(payload), { ...baseEnv(), ...opts.env });
  expect(run.code).toBe(0);
  return run;
}

/** The slot path the starter expects for this machine, below GETTY_HOME. */
function slotPath(): string {
  const run = spawn(["sh", STARTER, "status"], "", { PATH, HOME: home, GETTY_HOME: getty });
  expect(run.code).toBe(0);
  return (JSON.parse(run.stdout) as { slot: string }).slot;
}

/** A slot the starter calls ready, with this suite's Bun as bin/bun. */
function readySlot(): void {
  const slot = slotPath();
  const target = slot.split("/").at(-1)!;
  const version = slot.split("/").at(-2)!;
  mkdirSync(join(slot, "bin"), { recursive: true });
  symlinkSync(process.execPath, join(slot, "bin", "bun"));
  writeFileSync(join(slot, "receipt.json"), `{\n  "version": "${version}",\n  "target": "${target}",\n  "test": true\n}\n`);
}

/** Every file below the given directories, for a before/after comparison. */
function snapshot(...tops: string[]): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(path);
    }
  };
  for (const top of tops) walk(top);
  return found.sort();
}

/** A fake program on an otherwise empty PATH: it touches a file when started. */
function spy(name: string, body = ""): { path: string; started: string } {
  const bin = join(root, "bin");
  const started = join(root, "started-" + name);
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, name), `#!/bin/sh\n: > '${started}'\n${body}`, { mode: 0o755 });
  return { path: bin, started };
}

describe.skipIf(!POSIX)("hooks/ruler with a ready slot", () => {
  beforeEach(readySlot);

  test("InstructionsLoaded writes the log", () => {
    const run = start("InstructionsLoaded", {
      file_path: join(cwd, "CLAUDE.md"),
      load_reason: "session_start",
      memory_type: "Project",
    });
    expect([run.stdout, run.stderr]).toEqual(["", ""]);
    const entries = log.read(data, "abc");
    expect(entries).toHaveLength(1);
    expect(entries[0]!["file_path"]).toBe(join(cwd, "CLAUDE.md"));
  });

  test("a whole round: block at the compaction, marker, attach at the second batch", () => {
    start("InstructionsLoaded", { file_path: join(cwd, "CLAUDE.md"), load_reason: "session_start" });
    expect(start("PreCompact", { trigger: "manual", custom_instructions: null }).stdout).toBe(compact.block([join(cwd, "CLAUDE.md")]) + "\n");
    expect(log.read(data, "abc").at(-1)).toMatchObject({ event: "precompact", trigger: "manual" });
    expect(start("SessionStart", { source: "compact" }).stdout).toBe("");
    expect(log.getPending(data, "abc")).toBe(0);
    expect(start("PostToolBatch", { tool_calls: [] }).stdout).toBe("");
    expect(log.getPending(data, "abc")).toBe(1);
    const attach = start("PostToolBatch", { tool_calls: [] });
    expect(attach.stdout).toStartWith('{"hookSpecificOutput":{"hookEventName":"PostToolBatch","additionalContext":"');
    expect(attach.stdout.endsWith("\n")).toBe(true);
    const output = JSON.parse(attach.stdout) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
    expect(output.hookSpecificOutput.additionalContext).toContain("Marker: STARTER.");
    expect(attach.stderr).toBe("");
    expect(log.getPending(data, "abc")).toBeNull();
    expect(start("UserPromptSubmit", { prompt: "go on" }).stdout).toBe("");
  });

  test("writes only below the data directory", () => {
    const tops = [join(ROOT, "hooks"), join(ROOT, "bootstrap"), join(ROOT, "dist"), cwd, home, getty];
    const before = snapshot(...tops);
    start("InstructionsLoaded", { file_path: join(cwd, "CLAUDE.md"), load_reason: "session_start" });
    start("PreCompact", { trigger: "auto" });
    start("SessionStart", { source: "compact" });
    start("PostToolBatch", { tool_calls: [] });
    start("UserPromptSubmit", { prompt: "x" });
    expect(snapshot(...tops)).toEqual(before);
    expect(readdirSync(data).sort()).toEqual(["pending", "sessions"]);
  });

  test("bad input on every event: exit 0, no stdout", () => {
    log.setPending(data, "abc", 1);
    for (const event of EVENTS) expect(start(event, {}, { text: "not json" }).stdout).toBe("");
  });

  test("found without CLAUDE_PLUGIN_ROOT, from a path with a space", () => {
    const copy = join(root, "plugin with space");
    for (const dir of ["hooks", "bootstrap", "dist"]) cpSync(join(ROOT, dir), join(copy, dir), { recursive: true });
    const run = start(
      "InstructionsLoaded",
      { file_path: join(cwd, "CLAUDE.md"), load_reason: "session_start" },
      { env: { CLAUDE_PLUGIN_ROOT: undefined }, wrapper: join(copy, "hooks", "ruler") },
    );
    expect([run.stdout, run.stderr]).toEqual(["", ""]);
    expect(log.read(data, "abc")).toHaveLength(1);
  });
});

describe.skipIf(!POSIX)("hooks/ruler fails open", () => {
  test("no data directory: nothing starts", () => {
    readySlot();
    for (const value of [undefined, ""]) {
      const run = start("PreCompact", { trigger: "auto" }, { env: { CLAUDE_PLUGIN_DATA: value } });
      expect([run.stdout, run.stderr]).toEqual(["", ""]);
    }
  });

  test("the hot path starts nothing without a pending session", () => {
    const sh = spy("sh");
    for (const event of ["PostToolBatch", "UserPromptSubmit"]) expect(start(event, {}, { env: { PATH: sh.path } }).stdout).toBe("");
    mkdirSync(join(data, "pending"), { recursive: true });
    for (const event of ["PostToolBatch", "UserPromptSubmit"]) expect(start(event, {}, { env: { PATH: sh.path } }).stdout).toBe("");
    expect(existsSync(sh.started)).toBe(false);
    log.setPending(data, "other", 0);
    start("UserPromptSubmit", {}, { env: { PATH: sh.path } });
    expect(existsSync(sh.started)).toBe(true);
  });

  test("no sh on PATH: exit 0, no stdout", () => {
    const empty = join(root, "empty");
    mkdirSync(empty);
    log.setPending(data, "abc", 1);
    for (const event of EVENTS) expect(start(event, {}, { env: { PATH: empty } }).stdout).toBe("");
  });

  test("a starter that fails: exit 0", () => {
    const sh = spy("sh", "exit 2\n");
    start("PreCompact", { trigger: "auto" }, { env: { PATH: sh.path } });
    expect(existsSync(sh.started)).toBe(true);
  });

  test("no Bun slot: exit 0, no stdout, one getty-bun line, nothing installed", () => {
    log.setPending(data, "abc", 1);
    for (const event of EVENTS) {
      const run = start(event, { prompt: "x", tool_calls: [] });
      expect(run.stdout).toBe("");
      expect(run.stderr).toMatch(/^getty-bun: [^\n]*run-ready skipped dist\/hook\.js\n$/);
    }
    expect(existsSync(getty)).toBe(false);
  });

  test("a slot that does not match the pin: exit 0, no stdout", () => {
    mkdirSync(join(slotPath(), "bin"), { recursive: true });
    const run = start("SessionStart", { source: "startup" });
    expect(run.stdout).toBe("");
    expect(run.stderr).toStartWith("getty-bun: ");
  });

  test("a missing entry: exit 0, no stdout", () => {
    readySlot();
    const copy = join(root, "plugin");
    for (const dir of ["hooks", "bootstrap"]) cpSync(join(ROOT, dir), join(copy, dir), { recursive: true });
    const run = start("SessionStart", { source: "startup" }, { env: { CLAUDE_PLUGIN_ROOT: copy }, wrapper: join(copy, "hooks", "ruler") });
    expect(run.stdout).toBe("");
    expect(run.stderr).not.toBe("");
    expect(existsSync(data)).toBe(false);
  });
});

describe("hooks/getty-bun", () => {
  test.skipIf(!POSIX)("ensure with a ready slot: exit 0, no stdout", () => {
    readySlot();
    const run = spawn([LAUNCHER, "ensure"], "", baseEnv());
    expect([run.code, run.stdout, run.stderr]).toEqual([0, "", ""]);
  });

  test("ensure that cannot download keeps the starter's exit 1 and its one line", () => {
    const mirror = join(root, "mirror");
    mkdirSync(mirror);
    const run = spawn([LAUNCHER, "ensure"], "", { ...baseEnv(), GETTY_BUN_MIRROR: "file://" + mirror });
    expect([run.code, run.stdout]).toEqual([1, ""]);
    expect(run.stderr).toStartWith("getty-bun: ");
  });
});

describe("hooks/hooks.json", () => {
  type Hook = { type: string; command: string; args?: string[]; timeout: number; async?: boolean };
  type Group = { matcher?: string; hooks: Hook[] };
  const hooks = (JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")) as { hooks: Record<string, Group[]> }).hooks;

  test("the ruler hooks: exec form, the event as argument, 5 s, async only InstructionsLoaded", () => {
    expect(Object.keys(hooks).sort()).toEqual([...EVENTS].sort());
    for (const event of EVENTS) {
      const ruler = hooks[event]!.flatMap((g) => g.hooks).filter((h) => h.command === "${CLAUDE_PLUGIN_ROOT}/hooks/ruler");
      expect(ruler).toEqual([
        { type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/ruler", args: [event], timeout: 5, ...(event === "InstructionsLoaded" ? { async: true } : {}) },
      ]);
    }
    expect(hooks["SessionStart"]![0]).toMatchObject({ matcher: "startup|compact" });
  });

  test("one more hook: SessionStart installs Bun through the starter, async, 600 s", () => {
    const all = Object.entries(hooks).flatMap(([event, groups]) => groups.map((g) => [event, g] as const));
    const others = all.filter(([, g]) => g.hooks.some((h) => h.command !== "${CLAUDE_PLUGIN_ROOT}/hooks/ruler"));
    expect(others).toEqual([
      ["SessionStart", { hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/getty-bun", args: ["ensure"], timeout: 600, async: true }] }],
    ]);
  });

  test("no SessionEnd hook", () => {
    expect(hooks).not.toHaveProperty("SessionEnd");
  });
});

describe("launchers", () => {
  const read = (name: string) => readFileSync(join(ROOT, "hooks", name), "utf8");
  const directives = (name: string) => read(name).split("\n").filter((l) => l.startsWith("# winlaunch: "));

  test("hooks/ruler: run-ready without python, its winlaunch lines", () => {
    expect(read("ruler")).not.toContain("python");
    expect(read("ruler")).toContain('sh "$root/bootstrap/getty-bun.sh" run-ready dist/hook.js claude-code "$1"\nexit 0\n');
    expect(directives("ruler")).toEqual([
      "# winlaunch: exitcode 0",
      "# winlaunch: skip PostToolBatch unless {data}/pending/*",
      "# winlaunch: skip UserPromptSubmit unless {data}/pending/*",
      "# winlaunch: run powershell -File {root}\\bootstrap\\getty-bun.ps1 run-ready dist/hook.js claude-code",
    ]);
  });

  test("hooks/getty-bun: the starter with its own arguments, no exit-code override", () => {
    expect(directives("getty-bun")).toEqual(["# winlaunch: run powershell -File {root}\\bootstrap\\getty-bun.ps1"]);
  });

  test("every hooks/*.exe is the same winlaunch build beside its script", () => {
    const exes = readdirSync(join(ROOT, "hooks")).filter((n) => n.endsWith(".exe")).sort();
    expect(exes).toEqual(["getty-bun.exe", "ruler.exe"]);
    const first = readFileSync(join(ROOT, "hooks", exes[0]!));
    for (const exe of exes) {
      expect(readFileSync(join(ROOT, "hooks", exe)).equals(first)).toBe(true);
      expect(existsSync(join(ROOT, "hooks", exe.slice(0, -4)))).toBe(true);
    }
  });

  test("the manifest carries no version", () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "plugin.json"), "utf8")) as Record<string, unknown>;
    expect(manifest["name"]).toBe("ruler");
    expect(manifest["license"]).toBe("Artistic-2.0");
    expect(manifest).not.toHaveProperty("version");
  });
});
