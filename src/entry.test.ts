// The entry on the SDK codec: main() with the options src/entry.ts builds from
// argv, in process with a recorded payload, and the built dist/hook.js as a
// process. What the Python hook printed for the same sessions was checked by
// the parity run until k10 removed it (399 of 399 outputs equal).
//
// PreCompact goes out as compaction-instructions (plain text and one LF),
// PostToolBatch as add-context at tool-batch-result: the entry prints what the
// handlers say, byte for byte (testlib's stdoutOf), for every recorded session.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { DEFAULT_MAX_INPUT_BYTES, main } from "@getty/agent-bun-runtime";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as compact from "./compact.js";
import { MAX_INPUT_BYTES, effectOf, maxInputBytes, options } from "./entry.js";
import * as log from "./log.js";
import { ROOT, cleanup, emptyBunfig, compactionProbe, fakeClock, payloads, replay, tempDir, tree, type Payload } from "./testlib.js";

afterAll(cleanup);

const MiB = 1024 * 1024;
const AUTO = "77777777-7777-4777-8777-777777777777";

let root: string, data: string, home: string, work: string;
beforeEach(() => {
  root = tempDir();
  data = join(root, "data");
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

/** What the handlers alone print for the sequence, on a data directory of their own. */
function printed(sequence: Payload[]): [string, string][] {
  return replay(sequence, join(root, "twin"), home, 0);
}

describe("recorded sessions through the entry", () => {
  const sessions = ["startup", "manual-compact", "auto-compact", "resume-manual-compact"];

  test.each([
    ...sessions.map((name) => [name, (all: Payload[]) => all] as const),
    ...sessions.filter((name) => name !== "startup").map((name) => [name + ", forced gap", gap] as const),
  ])("%s: the entry prints what the handlers say, byte for byte", async (label, cut) => {
    const sequence = cut(payloads(label.split(",")[0]!, work));
    const got: [string, string][] = [];
    for (const payload of sequence) {
      const run = await entry(payload);
      expect([run.code, run.stderr]).toEqual([0, []]);
      if (run.stdout) got.push([payload["hook_event_name"] as string, run.stdout]);
    }
    expect(got).toEqual(printed(sequence));
  });

  test("PreCompact: logs and writes the block as plain text and one LF", async () => {
    const recorded = payloads("auto-compact", work);
    const before = until(recorded, "PreCompact");
    for (const payload of before) await entry(payload);
    const got = await entry(recorded[before.length]!);
    expect([got.code, got.stderr]).toEqual([0, []]);
    expect(log.read(data, AUTO).at(-1)).toMatchObject({ event: "precompact", trigger: "auto" });
    expect(got.stdout).toStartWith(compact.OPEN + "\n");
    expect(got.stdout).toEndWith("\n" + compact.CLOSE + "\n");
    expect(got.stdout).toContain("- " + join(work, "probe", "CLAUDE.md") + "\n");
    expect(got.stdout).toBe(printed([...before, recorded[before.length]!]).at(-1)![1]);
  });

  test("forced gap: the second PostToolBatch attaches and clears the marker, the next prompt says nothing", async () => {
    const recorded = payloads("auto-compact", work);
    const sequence = until(gap(recorded), "SessionEnd");
    const attached: [string, string][] = [];
    for (const payload of sequence) {
      const got = await entry(payload);
      expect([got.code, got.stderr]).toEqual([0, []]);
      const event = payload["hook_event_name"] as string;
      if (got.stdout && event !== "PreCompact") attached.push([event, got.stdout]);
    }
    expect(attached.map(([event]) => event)).toEqual(["PostToolBatch"]);
    expect(sequence.at(-1)!["hook_event_name"]).toBe("PostToolBatch");
    const text = attached[0]![1];
    expect(text).toStartWith('{"hookSpecificOutput":{"hookEventName":"PostToolBatch","additionalContext":"');
    expect(text).toEndWith('"}}\n');
    const context = (JSON.parse(text) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
    for (const marker of ["CORE-ROOT-ALPHA", "CORE-IMPORT-BRAVO", "CORE-RULE-CHARLIE"]) expect(context).toContain(marker);
    expect(log.getPending(data, AUTO)).toBeNull();

    const prompt = recorded.find((p) => p["hook_event_name"] === "UserPromptSubmit")!;
    const got = await entry(prompt);
    expect([got.code, got.stdout, got.stderr]).toEqual([0, "", []]);
  });

  test("PostToolBatch with nothing missing clears the marker, nothing but the block is printed", async () => {
    for (const payload of until(payloads("auto-compact", work), "SessionEnd")) {
      const got = await entry(payload);
      expect([got.code, got.stderr]).toEqual([0, []]);
      if (payload["hook_event_name"] !== "PreCompact") expect(got.stdout).toBe("");
    }
    expect(log.getPending(data, AUTO)).toBeNull();
  });

  // The handlers never build such a text (compact.output is empty or starts with
  // the ruler marker); if one did, the codec refuses it and "silent" keeps it quiet.
  test.each([
    ["empty", "", "HOOK_EFFECT_INVALID"],
    ["blank", " \n\t", "HOOK_EFFECT_UNSUPPORTED"],
    ["starting with {", '{"a": 1}', "HOOK_EFFECT_UNSUPPORTED"],
    ["starting with { after blanks", "\n  {not json", "HOOK_EFFECT_UNSUPPORTED"],
  ])("a compaction text the codec refuses (%s): exit 0, no stdout, one stderr line", async (_, text, code) => {
    const pre = payloads("auto-compact", work).find((p) => p["hook_event_name"] === "PreCompact")!;
    let stdout = "";
    const stderr: string[] = [];
    const exit = await main({
      ...options(["claude-code", "PreCompact"])!,
      handler: () => effectOf({ kind: "compaction-instructions", text }),
      stdin: new Response(JSON.stringify(pre)).body!,
      stdout: (bytes) => void (stdout = new TextDecoder().decode(bytes)),
      stderr: (line) => void stderr.push(line),
      env: { CLAUDE_PLUGIN_DATA: data, HOME: home },
      cwd: root,
    });
    expect([exit, stdout]).toEqual([0, ""]);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toStartWith(`agent-bun-runtime: ${code}: `);
  });
});

describe("dist/hook.js on Bun", () => {
  const config = emptyBunfig();
  function spawn(args: string[], stdin: Uint8Array, env: Record<string, string> = {}) {
    const run = Bun.spawnSync(
      [process.execPath, "--no-install", `--config=${config}`, "--no-env-file", join(ROOT, "dist/hook.js"), ...args],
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

  test("PreCompact: logs and prints the block, plain text and one LF", async () => {
    const recorded = payloads("auto-compact", work);
    const before = until(recorded, "PreCompact");
    const pre = recorded[before.length]!;
    for (const payload of before) await entry(payload);
    const run = spawn(["claude-code", "PreCompact"], bytes(JSON.stringify(pre)), env());
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect(run.stdout).toStartWith(compact.OPEN + "\n");
    expect(run.stdout).toBe(printed([...before, pre]).at(-1)![1]);
    expect(log.read(data, AUTO).at(-1)).toMatchObject({ event: "precompact", trigger: "auto" });
  });

  test.each(["UserPromptSubmit", "PostToolBatch"])("%s with the marker set and an empty log attaches the core from disk", (event) => {
    const payload = payloads("auto-compact", work).find((p) => p["hook_event_name"] === event)!;
    log.setPending(data, AUTO, 1);
    const run = spawn(["claude-code", event], bytes(JSON.stringify(payload)), env());
    expect([run.code, run.stderr]).toEqual([0, ""]);
    expect(run.stdout).toStartWith(`{"hookSpecificOutput":{"hookEventName":"${event}","additionalContext":"`);
    expect(run.stdout.endsWith("\n")).toBe(true);
    const context = (JSON.parse(run.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
    for (const marker of ["CORE-ROOT-ALPHA", "CORE-IMPORT-BRAVO", "CORE-RULE-CHARLIE"]) expect(context).toContain(marker);
    expect(log.getPending(data, AUTO)).toBeNull();
  });
});
