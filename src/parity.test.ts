// Parity with the Python hook, the oracle until B5 removes lib/ruler/.
//
// Every recorded session in t/fixtures/*.jsonl, and each compaction fixture that
// reports files after SessionStart(compact) once more with the forced gap (those
// InstructionsLoaded dropped, so the check has to attach), manual-compact a third
// time with its core padded past LIMIT (files cut and listed), runs event by event through
// `python3 -s -m ruler.hook <Event>` (the module hooks/ruler starts) and through
// the TS handlers, each with a CLAUDE_PLUGIN_DATA of its own. After every event
// the parsed stdout and every file under the data directory are compared, log
// lines byte for byte with only the time stamp masked. Two more runs alternate
// Python and TS on one data directory, event by event, and must print what the
// Python run printed: an auto-update in the middle of a session meets the
// other's files.
//
// The project is replayed below a directory with non-ASCII characters and a
// space, so the JSON escaping of the log and of the output is compared too.
//
// Without python3 or lib/ruler/ this file skips itself and says so on stderr.
// B5 deletes this file together with lib/: a parity test without an oracle
// proves nothing, and the replay tests in handlers.test.ts stay.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { handle, type Clock } from "./handlers.js";
import { REST } from "./restore.js";
import { FIXTURES, PROBE, ROOT, cleanup, compactionProbe, payloads, stdoutOf, tempDir, tree, type Payload } from "./testlib.js";

afterAll(cleanup);

const PYTHON = Bun.which("python3");
const LIB = join(ROOT, "lib");
const ORACLE = PYTHON !== null && existsSync(join(LIB, "ruler", "hook.py"));
if (!ORACLE) {
  console.error(
    "\n*** parity.test.ts SKIPPED: " +
      (PYTHON === null ? "python3 not on PATH" : "lib/ruler/hook.py missing") +
      " -- TS is NOT compared with the Python oracle ***\n",
  );
}

type Impl = "py" | "ts";

interface Step {
  event: string;
  stdout: string;
  files: Record<string, string>;
}

function py(payload: Payload, data: string, home: string): string {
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

// Wall time is real; the wait only moves a monotonic clock, since nothing can
// arrive while it waits: every hook runs to its end before the next starts.
function tsClock(): Clock {
  let m = 0;
  return { now: () => Date.now() / 1000, monotonic: () => m, sleep: (s) => void (m += s) };
}

function ts(payload: Payload, data: string, home: string): string {
  const output = handle(payload, {
    env: { CLAUDE_PLUGIN_DATA: data, HOME: home },
    event: payload["hook_event_name"] as string,
    clock: tsClock(),
  });
  return stdoutOf(output);
}

const STAMP = /"t":(-?[0-9][0-9.eE+-]*)/g;
const badStamps: string[] = [];

/** Every file below the data directory, the time stamps of log lines masked. */
function snapshot(data: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else {
        const text = readFileSync(path, "utf8");
        files[relative(data, path)] = text.replace(STAMP, (_, t: string) => {
          // round(time.time(), 3) is a float: Python always writes a point.
          if (!/^[0-9]+\.[0-9]{1,3}$/.test(t)) badStamps.push(t);
          return '"t":T';
        });
      }
    }
  };
  walk(data);
  return files;
}

function runAll(sequence: Payload[], pick: (index: number) => Impl, data: string, home: string): Step[] {
  return sequence.map((payload, index) => {
    const stdout = (pick(index) === "py" ? py : ts)(payload, data, home);
    return { event: payload["hook_event_name"] as string, stdout, files: snapshot(data) };
  });
}

/** Equal as Claude Code reads it: plain text as is, JSON parsed. */
function sameOutput(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return Bun.deepEquals(JSON.parse(a), JSON.parse(b), true) && a.endsWith("\n") === b.endsWith("\n");
  } catch {
    return false;
  }
}

interface Tally {
  compared: number;
  equal: number;
  bytesDiffer: number;
  differing: string[];
}

function compare(label: string, oracle: Step[], other: Step[], tally: Tally, files: boolean): void {
  oracle.forEach((want, index) => {
    const got = other[index]!;
    tally.compared++;
    const out = sameOutput(want.stdout, got.stdout);
    const disk = !files || Bun.deepEquals(want.files, got.files, true);
    if (out && disk) {
      tally.equal++;
      if (want.stdout !== got.stdout) tally.bytesDiffer++;
    } else {
      tally.differing.push(`${label} #${index} ${want.event}: ${out ? "" : "stdout "}${disk ? "" : "files"}`);
    }
  });
}

/** The forced gap: every InstructionsLoaded after the first SessionStart(compact) dropped. */
function gap(all: Payload[]): Payload[] {
  const start = all.findIndex((p) => p["hook_event_name"] === "SessionStart" && p["source"] === "compact");
  return all.filter((p, i) => !(i > start && p["hook_event_name"] === "InstructionsLoaded"));
}

// The core of compactionProbe() padded past LIMIT together, so the attach cuts
// files and names them in the "Read these files now" list. Non-ASCII and
// astral characters make the UTF-16 count differ from the code point count.
function overLimitProbe(): Record<string, string> {
  const files = compactionProbe();
  const pad = (line: string, n: number) => Array.from({ length: n }, (_, i) => `${line} ${i}.`).join("\n") + "\n";
  files["probe/CLAUDE.md"] += "\n" + pad("Pädding \u{1f600} line", 250);
  files["probe/.claude/rules/core-rule.md"] += "\n" + pad("Rule padding \u{1f600}\u{1f600} line", 200);
  return files;
}

interface Sequence {
  label: string;
  base: string;
  forced: boolean;
  files: () => Record<string, string>;
  /** Whether the Python run must print an additionalContext, and with the list of cut files. */
  attaches: "no" | "whole" | "cut";
}

const sequences: Sequence[] = [];
for (const name of readdirSync(FIXTURES).filter((n) => n.endsWith(".jsonl")).sort()) {
  const base = name.slice(0, -".jsonl".length);
  const files = base === "startup" ? () => PROBE : compactionProbe;
  sequences.push({ label: base, base, forced: false, files, attaches: "no" });
  const all = payloads(base);
  if (!all.some((p) => p["hook_event_name"] === "SessionStart" && p["source"] === "compact")) continue;
  if (gap(all).length === all.length) {
    // resume-manual-compact: nothing is reported after the compaction, so a gap is the recorded run.
    console.log(`parity ${base}: no InstructionsLoaded after SessionStart(compact), no forced gap run`);
    continue;
  }
  sequences.push({ label: base + " (forced gap)", base, forced: true, files, attaches: "whole" });
  if (base === "manual-compact") {
    sequences.push({ label: base + " (forced gap, over LIMIT)", base, forced: true, files: overLimitProbe, attaches: "cut" });
  }
}

describe.skipIf(!ORACLE)("parity with lib/ruler", () => {
  const total: Tally = { compared: 0, equal: 0, bytesDiffer: 0, differing: [] };
  const attached: string[] = [];

  for (const { label, base, forced, files, attaches } of sequences) {
    test(
      label,
      () => {
        const root = tempDir();
        const work = join(root, "wörk \u{1f600}");
        const home = join(root, "home");
        mkdirSync(home);
        tree(work, files());
        const recorded = payloads(base, work);
        const sequence = forced ? gap(recorded) : recorded;
        const dir = (name: string) => join(root, name);

        const oracle = runAll(sequence, () => "py", dir("py"), home);
        const tally: Tally = { compared: 0, equal: 0, bytesDiffer: 0, differing: [] };
        compare(label + " ts", oracle, runAll(sequence, () => "ts", dir("ts"), home), tally, true);
        compare(label + " py,ts,...", oracle, runAll(sequence, (i) => (i % 2 ? "ts" : "py"), dir("alt1"), home), tally, true);
        compare(label + " ts,py,...", oracle, runAll(sequence, (i) => (i % 2 ? "py" : "ts"), dir("alt2"), home), tally, true);
        const contexts = oracle.filter((s) => s.stdout.startsWith("{")).map((s) => s.stdout);
        if (contexts.length) attached.push(`${label} (${contexts.length})`);
        const cut = contexts.some((c) => c.includes(REST));

        console.log(
          `parity ${label}: ${sequence.length} events x 3 runs, compared ${tally.compared}, ` +
            `equal ${tally.equal} (bytes differ only in JSON separators: ${tally.bytesDiffer}), ` +
            `differing ${tally.differing.length}, additionalContext outputs ${contexts.length}` +
            (cut ? " (over LIMIT: files cut and listed)" : ""),
        );
        for (const key of ["compared", "equal", "bytesDiffer"] as const) total[key] += tally[key];
        total.differing.push(...tally.differing);
        expect(tally.differing).toEqual([]);
        expect(badStamps).toEqual([]);
        expect([label, contexts.length > 0, cut]).toEqual([label, attaches !== "no", attaches === "cut"]);
      },
      60_000,
    );
  }

  test("every forced gap made Python attach, so the check was compared", () => {
    console.log(
      `parity total: compared ${total.compared}, equal ${total.equal} ` +
        `(bytes differ only in JSON separators: ${total.bytesDiffer}), differing ${total.differing.length}; ` +
        `runs whose oracle attached: ${attached.join(", ") || "none"}`,
    );
    expect(attached.map((a) => a.replace(/ \(\d+\)$/, ""))).toEqual(
      sequences.filter((s) => s.attaches !== "no").map((s) => s.label),
    );
  });
});
