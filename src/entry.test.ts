// The entry on the SDK codec: main() with the options src/entry.ts builds from
// argv, in process with a recorded payload, and the built dist/hook.js as a
// process. The Python hook is the oracle for what reaches stdout.
//
// WAITS-0.2.1 (N1) (N2): agent-bun-runtime 0.2.0 encodes only no-decision on
// PreCompact and PostToolBatch, so the entry says nothing there; the tests below
// pin what it does meanwhile, and that the handlers' would-be output is still
// the oracle's.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { DEFAULT_MAX_INPUT_BYTES, main } from "@getty/agent-bun-runtime";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { MAX_INPUT_BYTES, maxInputBytes, options } from "./entry.js";
import { handle } from "./handlers.js";
import * as log from "./log.js";
import { ORACLE, ROOT, cleanup, compactionProbe, fakeClock, payloads, py, stdoutOf, tempDir, tree, type Payload } from "./testlib.js";

afterAll(cleanup);

const MiB = 1024 * 1024;
const AUTO = "77777777-7777-4777-8777-777777777777";

let root: string, data: string, pyData: string, home: string, work: string;
beforeEach(() => {
  root = tempDir();
  data = join(root, "data");
  pyData = join(root, "py");
  home = join(root, "home");
  work = join(root, "work");
  mkdirSync(home);
  tree(work, compactionProbe());
});

interface Result {
  code: number;
  stdout: string;
  stderr: string[];
}

/** One hook through main() with the entry's options for `claude-code <event>`. */
async function entry(payload: Payload, dataDir = data): Promise<Result> {
  const event = payload["hook_event_name"] as string;
  const opts = options(["claude-code", event], { clock: fakeClock(), grace: 0 })!;
  let stdout = "";
  const stderr: string[] = [];
  const code = await main({
    ...opts,
    stdin: new Response(JSON.stringify(payload)).body!,
    stdout: (bytes) => void (stdout = new TextDecoder().decode(bytes)),
    stderr: (line) => void stderr.push(line),
    env: { CLAUDE_PLUGIN_DATA: dataDir, HOME: home },
    cwd: root,
  });
  return { code, stdout, stderr };
}

/** The forced gap: every InstructionsLoaded after SessionStart(compact) dropped. */
function gap(all: Payload[]): Payload[] {
  const start = all.findIndex((p) => p["hook_event_name"] === "SessionStart" && p["source"] === "compact");
  return all.filter((p, i) => !(i > start && p["hook_event_name"] === "InstructionsLoaded"));
}

const until = (all: Payload[], event: string) => all.slice(0, all.findIndex((p) => p["hook_event_name"] === event));

describe("options from argv", () => {
  test("maxInputBytes per event, the default for any other", () => {
    expect(MAX_INPUT_BYTES).toEqual({
      InstructionsLoaded: MiB,
      PreCompact: MiB,
      SessionStart: MiB,
      PostToolBatch: 64 * MiB,
      UserPromptSubmit: 16 * MiB,
    });
    for (const [event, bytes] of Object.entries(MAX_INPUT_BYTES)) {
      expect(maxInputBytes(event)).toBe(bytes);
      expect(options(["claude-code", event])!.maxInputBytes).toBe(bytes);
    }
    expect(maxInputBytes("SessionEnd")).toBe(DEFAULT_MAX_INPUT_BYTES);
    expect(maxInputBytes(undefined)).toBe(DEFAULT_MAX_INPUT_BYTES);
  });

  test("onFailure is silent", () => {
    expect(options(["claude-code", "PreCompact"])!.onFailure).toBe("silent");
    expect(options(["claude-code"])!.onFailure).toBe("silent");
  });

  test("a host other than claude-code has no options", () => {
    expect(options([])).toBeNull();
    expect(options(["codex", "UserPromptSubmit"])).toBeNull();
  });

  test("a throwing handler exits 0 with nothing on stdout", async () => {
    let stdout = "";
    const stderr: string[] = [];
    const code = await main({
      ...options(["claude-code", "UserPromptSubmit"])!,
      handler: () => {
        throw new Error("boom");
      },
      stdin: new Response(JSON.stringify(payloads("manual-compact")[4])).body!,
      stdout: (bytes) => void (stdout = new TextDecoder().decode(bytes)),
      stderr: (line) => void stderr.push(line),
      env: { CLAUDE_PLUGIN_DATA: data },
      cwd: root,
    });
    expect([code, stdout]).toEqual([0, ""]);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toStartWith("agent-bun-runtime: HANDLER_FAILED: ");
  });
});

describe.skipIf(!ORACLE)("recorded sessions against the Python hook", () => {
  test("UserPromptSubmit attaches through the codec as the oracle does", async () => {
    const sequence = gap(payloads("manual-compact", work));
    const attached: string[] = [];
    for (const payload of sequence) {
      const want = py(payload, pyData, home);
      const got = await entry(payload);
      expect([got.code, got.stderr]).toEqual([0, []]);
      if (payload["hook_event_name"] === "PreCompact") {
        expect(want).toStartWith("<!-- ruler -->");
        expect(got.stdout).toBe(""); // WAITS-0.2.1 (N1)
      } else {
        expect(JSON.parse(got.stdout || "null")).toEqual(JSON.parse(want || "null"));
        expect(got.stdout.endsWith("\n")).toBe(want.endsWith("\n"));
      }
      if (got.stdout) attached.push(payload["hook_event_name"] as string);
    }
    expect(attached).toEqual(["UserPromptSubmit"]);
  });

  test("PreCompact: logs and says nothing; the would-be block is the oracle's", async () => {
    const recorded = payloads("auto-compact", work);
    const before = until(recorded, "PreCompact");
    const pre = recorded[before.length]!;
    for (const payload of before) {
      await entry(payload);
      py(payload, pyData, home);
    }
    const want = py(pre, pyData, home);
    expect(want).toStartWith("<!-- ruler -->");
    const got = await entry(pre);
    expect([got.code, got.stdout, got.stderr]).toEqual([0, "", []]); // WAITS-0.2.1 (N1)
    expect(log.read(data, AUTO).at(-1)).toMatchObject({ event: "precompact", trigger: "auto" });
    // What the codec will write from 0.2.1 on, from the log the entry left.
    expect(stdoutOf(handle(pre, { env: { CLAUDE_PLUGIN_DATA: data, HOME: home } }))).toBe(want);
  });

  test("forced gap: PostToolBatch says nothing and keeps the marker, the next prompt attaches", async () => {
    const recorded = payloads("auto-compact", work);
    const sequence = until(gap(recorded), "SessionEnd");
    const prompt = recorded.find((p) => p["hook_event_name"] === "UserPromptSubmit")!;
    let oracle = "";
    for (const payload of sequence) {
      const want = py(payload, pyData, home);
      if (payload["hook_event_name"] === "PostToolBatch" && want) oracle = want;
      const got = await entry(payload);
      expect([got.code, got.stderr]).toEqual([0, []]);
      if (payload["hook_event_name"] !== "UserPromptSubmit") expect(got.stdout).toBe("");
    }
    // Python attached on a PostToolBatch; the entry cannot say it there yet (N2).
    const context = JSON.parse(oracle).hookSpecificOutput.additionalContext as string;
    expect(context).toContain("CORE-ROOT-ALPHA");
    expect(log.getPending(data, AUTO)).toBe(1);
    // The handlers alone still compute what Python printed.
    const wouldBe = stdoutOf(handle(sequence.at(-1)!, { env: { CLAUDE_PLUGIN_DATA: data, HOME: home }, grace: 0 }));
    expect(JSON.parse(wouldBe)).toEqual(JSON.parse(oracle));
    // That unheld check used up the marker; put back the state the entry left.
    log.setPending(data, AUTO, 1);

    const got = await entry(prompt);
    expect([got.code, got.stderr]).toEqual([0, []]);
    expect(JSON.parse(got.stdout)).toEqual({
      hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context },
    });
    expect(log.getPending(data, AUTO)).toBeNull();
  });

  test("PostToolBatch with nothing missing clears the marker as the oracle does", async () => {
    const sequence = until(payloads("auto-compact", work), "SessionEnd");
    for (const payload of sequence) {
      const want = py(payload, pyData, home);
      const got = await entry(payload);
      expect([got.code, got.stdout, got.stderr]).toEqual([0, payload["hook_event_name"] === "PreCompact" ? "" : want, []]);
      expect(log.getPending(data, AUTO)).toEqual(log.getPending(pyData, AUTO));
    }
    expect(log.getPending(data, AUTO)).toBeNull();
  });
});

describe("dist/hook.js on Bun", () => {
  function spawn(args: string[], stdin: Uint8Array, env: Record<string, string> = {}) {
    const run = Bun.spawnSync(
      [process.execPath, "--no-install", "--config=/dev/null", "--no-env-file", join(ROOT, "dist/hook.js"), ...args],
      { stdin, stdout: "pipe", stderr: "pipe", env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ...env }, cwd: root },
    );
    return { code: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
  }
  const bytes = (text: string) => new TextEncoder().encode(text);
  const env = () => ({ CLAUDE_PLUGIN_DATA: data, HOME: home });

  test.each([
    ["empty stdin", ""],
    ["garbage", "not json {"],
    ["a JSON array", "[1, 2]"],
    ["no hook_event_name", '{"session_id": "abc"}'],
  ])("%s: exit 0, no stdout, one stderr line", (_, input) => {
    const run = spawn(["claude-code", "UserPromptSubmit"], bytes(input), env());
    expect([run.code, run.stdout]).toEqual([0, ""]);
    expect(run.stderr).toMatch(/^agent-bun-runtime: HOOK_INPUT_INVALID: [^\n]*\n$/);
  });

  test("oversize stdin: exit 0, no stdout", () => {
    const start = payloads("startup").find((p) => p["hook_event_name"] === "SessionStart")!;
    const payload: Payload = { ...start, pad: "x".repeat(MiB) };
    const run = spawn(["claude-code", "SessionStart"], bytes(JSON.stringify(payload)), env());
    expect([run.code, run.stdout]).toEqual([0, ""]);
    expect(run.stderr).toStartWith("agent-bun-runtime: HOOK_INPUT_INVALID: ");
  });

  test("another host or none: exit 0, no stdout", () => {
    for (const args of [[], ["codex", "UserPromptSubmit"]]) {
      const run = spawn(args, bytes(JSON.stringify(payloads("startup").find((p) => p["hook_event_name"] === "SessionStart"))), env());
      expect([run.code, run.stdout]).toEqual([0, ""]);
      expect(run.stderr).toStartWith("ruler: ");
    }
  });

  test("SessionEnd, which no hook calls any more: removes the session's files, exit 0, no stdout", () => {
    const end = payloads("auto-compact").at(-1)!;
    expect(end["hook_event_name"]).toBe("SessionEnd");
    log.setPending(data, AUTO, 1);
    const run = spawn(["claude-code", "SessionEnd"], bytes(JSON.stringify(end)), env());
    expect([run.code, run.stdout, run.stderr]).toEqual([0, "", ""]);
    expect(log.getPending(data, AUTO)).toBeNull();
  });

  test.skipIf(!ORACLE)("PreCompact: logs, exit 0, no stdout", () => {
    const pre = payloads("auto-compact", work).find((p) => p["hook_event_name"] === "PreCompact")!;
    const run = spawn(["claude-code", "PreCompact"], bytes(JSON.stringify(pre)), env());
    expect([run.code, run.stdout, run.stderr]).toEqual([0, "", ""]); // WAITS-0.2.1 (N1)
    expect(log.read(data, AUTO).map((e) => e["event"])).toEqual(["precompact"]);
  });

  test.skipIf(!ORACLE)("UserPromptSubmit with the marker set and an empty log attaches as the oracle does", () => {
    const prompt = payloads("auto-compact", work).find((p) => p["hook_event_name"] === "UserPromptSubmit")!;
    log.setPending(data, AUTO, 1);
    log.setPending(pyData, AUTO, 1);
    const want = py(prompt, pyData, home);
    expect(want).toStartWith('{"hookSpecificOutput"');
    const run = spawn(["claude-code", "UserPromptSubmit"], bytes(JSON.stringify(prompt)), env());
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect(JSON.parse(run.stdout)).toEqual(JSON.parse(want));
    expect(run.stdout.endsWith("\n")).toBe(true);
    expect(log.getPending(data, AUTO)).toBeNull();
  });
});
