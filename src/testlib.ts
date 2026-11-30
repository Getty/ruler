// Shared by the bun:test suite, the counterpart of t/helper.py: fixtures, the
// recorded project, scratch directories and a replay of recorded sessions.
// The fixtures in t/fixtures/ are read only; they belong to ruler-measurer.
import { expect } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { handle, type Clock, type Output } from "./handlers.js";

export const ROOT = join(import.meta.dir, "..");
export const FIXTURES = join(ROOT, "t", "fixtures");

// Where the recorded project lived; the parent directory held instructions too.
export const RECORDED =
  "/tmp/claude-1000/-home-getty-dev-ruler/dba53873-9445-4999-b543-ce545bff5829/scratchpad";
export const PROJECT = RECORDED + "/probe";

export type Payload = Record<string, unknown>;

// The Python hook, the oracle until B5 removes lib/ruler/.
export const PYTHON = Bun.which("python3");
const LIB = join(ROOT, "lib");
export const ORACLE = PYTHON !== null && existsSync(join(LIB, "ruler", "hook.py"));

/** Runs one hook through `python3 -s -m ruler.hook <Event>` and returns its stdout. */
export function py(payload: Payload, data: string, home: string): string {
  const run = Bun.spawnSync([PYTHON!, "-s", "-m", "ruler.hook", payload["hook_event_name"] as string], {
    stdin: new TextEncoder().encode(JSON.stringify(payload)),
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "/usr/bin:/bin",
      LANG: "C.UTF-8",
      HOME: home,
      CLAUDE_PLUGIN_DATA: data,
      PYTHONPATH: LIB,
      PYTHONDONTWRITEBYTECODE: "1",
    },
  });
  expect(run.stderr.toString()).toBe("");
  expect(run.exitCode).toBe(0);
  return run.stdout.toString();
}

// One module instance serves every test file, so an afterAll() here would bind to
// the first importer only: every file that makes scratch runs afterAll(cleanup).
const scratch: string[] = [];

export function cleanup(): void {
  for (const d of scratch.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** A fresh directory below TMPDIR, symlinks resolved, removed by cleanup(). */
export function tempDir(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "ruler-bun-")));
  scratch.push(d);
  return d;
}

/** The payloads of a fixture, optionally moved below another directory. */
export function payloads(name: string, root?: string): Payload[] {
  const text = readFileSync(join(FIXTURES, name + ".jsonl"), "utf8");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const payload = (JSON.parse(line) as { payload: Payload }).payload;
      return root === undefined ? payload : (move(payload, root) as Payload);
    });
}

function move(value: unknown, root: string): unknown {
  if (Array.isArray(value)) return value.map((v) => move(v, root));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, move(v, root)]));
  }
  if (typeof value === "string" && value.startsWith(RECORDED)) {
    return root + value.slice(RECORDED.length).replaceAll("/", sep);
  }
  return value;
}

/** The log ruler writes for a fixture. */
export function entries(name: string, root?: string): Payload[] {
  const found: Payload[] = [];
  for (const payload of payloads(name, root)) {
    const event = payload["hook_event_name"];
    if (event === "InstructionsLoaded") found.push({ ...payload, event: "loaded" });
    else if (event === "SessionStart" && payload["source"] === "compact") found.push({ event: "compact" });
  }
  return found;
}

/** Writes files, given as relative path -> content, below root. */
export function tree(root: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

/** A clock whose sleep only advances time, and calls back to deliver hooks. */
export function fakeClock(onSleep: () => void = () => {}): Clock {
  let t = 1764460800.25;
  let m = 1000;
  return {
    now: () => t,
    monotonic: () => m,
    sleep: (seconds) => {
      t += seconds;
      m += seconds;
      onSleep();
    },
  };
}

/** Runs one hook in process and returns what hook.py would have printed. */
export function run(payload: unknown, data: string, home?: string, clock?: Clock, grace?: number): string {
  const env = { CLAUDE_PLUGIN_DATA: data, HOME: home ?? data };
  return stdoutOf(handle(payload, { env, ...(clock ? { clock } : {}), ...(grace !== undefined ? { grace } : {}) }));
}

export function stdoutOf(output: Output): string {
  switch (output.kind) {
    case "none":
      return "";
    case "compaction-instructions":
      return output.text + "\n";
    case "additional-context":
      return (
        JSON.stringify({
          hookSpecificOutput: { hookEventName: output.event, additionalContext: output.context },
        }) + "\n"
      );
  }
}

/**
 * Runs a recorded session through the handlers, in recorded order.
 *
 * InstructionsLoaded hooks run on their own, so a hook that waits sees the
 * ones recorded right behind it arrive: the wait is replayed by delivering them.
 */
export function replay(sequence: Payload[], data: string, home?: string, grace = 0.2): [string, string][] {
  const queue = [...sequence];
  const printed: [string, string][] = [];
  const clock = fakeClock(() => {
    while (queue.length && queue[0]!["hook_event_name"] === "InstructionsLoaded") {
      run(queue.shift(), data, home, clock, grace);
    }
  });
  while (queue.length) {
    const payload = queue.shift()!;
    const text = run(payload, data, home, clock, grace);
    if (text) printed.push([payload["hook_event_name"] as string, text]);
  }
  return printed;
}

// The recorded project, as it was on disk for startup.jsonl.
export const PROBE: Record<string, string> = {
  "CLAUDE.md": "# parent\n\nMarker: PARENT-ROOT-GOLF.\n",
  ".claude/rules/parent-rule.md": "# parent rule\n\nMarker: PARENT-RULE-FOXTROT.\n",
  "probe/CLAUDE.md":
    "# probe\n\nThrowaway project for recording hook payloads. Marker: CORE-ROOT-ALPHA.\n\n@docs/imported.md\n",
  "probe/CLAUDE.local.md": "# local\n\nMarker: LOCAL-HOTEL.\n",
  "probe/docs/imported.md": "# imported\n\nImported from CLAUDE.md. Marker: CORE-IMPORT-BRAVO.\n",
  "probe/.claude/rules/core-rule.md": "# core rule\n\nRule without paths. Marker: CORE-RULE-CHARLIE.\n",
  "probe/.claude/rules/deep/deep-rule.md": "# deep rule\n\nMarker: DEEP-RULE-INDIA.\n",
  "probe/.claude/rules/scoped-rule.md":
    '---\npaths:\n  - "src/**"\n---\n\n# scoped rule\n\nRule with paths. Marker: SCOPED-RULE-DELTA.\n',
  "probe/.claude/rules/scoped-two.md": '---\npaths: "sub/**, docs/**"\n---\n\n# scoped two\n\nMarker: SCOPED-TWO-JULIET.\n',
  "probe/sub/CLAUDE.md": "# sub\n\nNested CLAUDE.md. Marker: NESTED-ECHO.\n",
  "probe/src/a.txt": "alpha file\n",
  "probe/sub/b.txt": "bravo file\n",
};

/** PROBE without the files the compaction fixtures were recorded before. */
export function compactionProbe(): Record<string, string> {
  const files = { ...PROBE };
  for (const name of [
    "CLAUDE.md",
    ".claude/rules/parent-rule.md",
    "probe/CLAUDE.local.md",
    "probe/.claude/rules/deep/deep-rule.md",
    "probe/.claude/rules/scoped-two.md",
  ]) {
    delete files[name];
  }
  return files;
}
