// Ported from the replay, single-hook and fail-open parts of t/test_hook.py
// (Python suite, removed in k10). The parts about stdin and the exit code
// belong to the entry (B3), not here.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as compact from "./compact.js";
import { GRACE, STEP, handle } from "./handlers.js";
import * as log from "./log.js";
import { cleanup, compactionProbe, fakeClock, payloads, replay, run, tempDir, tree, type Payload } from "./testlib.js";

afterAll(cleanup);

const SESSION: Record<string, string> = {
  "manual-compact": "44444444-4444-4444-8444-444444444444",
  "auto-compact": "77777777-7777-4777-8777-777777777777",
};

let root: string, data: string, home: string, work: string, project: string;
beforeEach(() => {
  root = tempDir();
  data = join(root, "data");
  home = join(root, "home");
  work = join(root, "work");
  project = join(work, "probe");
  mkdirSync(home);
  tree(work, compactionProbe());
});

const coreFiles = () => [
  join(project, "CLAUDE.md"),
  join(project, "docs", "imported.md"),
  join(project, ".claude", "rules", "core-rule.md"),
];
const sorted = (list: string[]) => [...list].sort();

function replayed(name: string, drop?: (p: Payload) => boolean, until?: (p: Payload) => boolean) {
  let sequence = payloads(name, work);
  if (drop) sequence = sequence.filter((p) => !drop(p));
  if (until) sequence = sequence.slice(0, sequence.findIndex((p) => until(p)));
  return replay(sequence, data, home);
}

function context(printed: [string, string][], event: string): string {
  expect(printed.map(([name]) => name)).toEqual(["PreCompact", event]);
  const output = JSON.parse(printed[1]![1]);
  expect(Object.keys(output)).toEqual(["hookSpecificOutput"]);
  expect(output.hookSpecificOutput.hookEventName).toBe(event);
  return output.hookSpecificOutput.additionalContext;
}

describe("recorded sessions", () => {
  test("PreCompact names the core", () => {
    for (const name of Object.keys(SESSION)) {
      const printed = replayed(name);
      expect(printed[0]![0]).toBe("PreCompact");
      expect(sorted(printed[0]![1].split("\n").slice(2, 5))).toEqual(sorted(coreFiles().map((p) => "- " + p)));
      expect(printed[0]![1].startsWith(compact.OPEN + "\n")).toBe(true);
      expect(printed[0]![1].endsWith(compact.CLOSE + "\n")).toBe(true);
    }
  });

  test("nothing is attached when everything came back", () => {
    for (const name of Object.keys(SESSION)) expect(replayed(name).map(([e]) => e)).toEqual(["PreCompact"]);
  });

  test("SessionEnd leaves nothing behind", () => {
    for (const name of Object.keys(SESSION)) {
      replayed(name);
      expect(readdirSync(join(data, "sessions"))).toEqual([]);
      expect(readdirSync(join(data, "pending"))).toEqual([]);
    }
  });

  test("log before SessionEnd", () => {
    replayed("auto-compact", undefined, (p) => p["hook_event_name"] === "SessionEnd");
    const found = log.read(data, SESSION["auto-compact"]!);
    expect(found.map((e) => e["event"])).toEqual([...Array(3).fill("loaded"), "precompact", "compact", ...Array(5).fill("loaded")]);
    expect(found[3]!["trigger"]).toBe("auto");
    expect(log.getPending(data, SESSION["auto-compact"]!)).toBeNull();
  });

  test("first batch after a compaction only moves the marker", () => {
    let batches = 0;
    const printed = replayed("auto-compact", undefined, (p) => {
      if (p["hook_event_name"] === "PostToolBatch") batches++;
      return batches === 5;
    });
    expect(printed.map(([e]) => e)).toEqual(["PreCompact"]);
    expect(log.getPending(data, SESSION["auto-compact"]!)).toBe(1);
  });

  test("rule missing after auto-compaction", () => {
    const printed = replayed(
      "auto-compact",
      (p) => p["load_reason"] === "compact" && (p["file_path"] as string).endsWith("core-rule.md"),
    );
    expect(context(printed, "PostToolBatch")).toBe(
      `Project instructions from ${join(project, ".claude", "rules", "core-rule.md")} ` +
        "(re-attached by ruler after compaction):\n\n# core rule\n\nRule without paths. Marker: CORE-RULE-CHARLIE.",
    );
  });

  test("everything missing after auto-compaction", () => {
    const printed = replayed("auto-compact", (p) => ["compact", "include"].includes(p["load_reason"] as string) && "prompt_id" in p);
    const text = context(printed, "PostToolBatch");
    for (const marker of ["CORE-ROOT-ALPHA", "CORE-IMPORT-BRAVO", "CORE-RULE-CHARLIE"]) expect(text.split(marker)).toHaveLength(2);
    for (const marker of ["SCOPED-RULE-DELTA", "NESTED-ECHO"]) expect(text).not.toContain(marker);
  });

  test("import missing after manual compaction", () => {
    let includes = 0;
    const printed = replayed("manual-compact", (p) => p["load_reason"] === "include" && ++includes === 2);
    expect(context(printed, "UserPromptSubmit")).toBe(
      `Project instructions from ${join(project, "docs", "imported.md")} ` +
        "(re-attached by ruler after compaction):\n\n# imported\n\nImported from CLAUDE.md. Marker: CORE-IMPORT-BRAVO.",
    );
  });

  test("attached once", () => {
    const printed = replayed("manual-compact", (p) => p["load_reason"] === "compact");
    expect(printed.map(([e]) => e)).toEqual(["PreCompact", "UserPromptSubmit"]);
  });

  test("changed file is attached as it is now", () => {
    tree(project, { "CLAUDE.md": "changed during the session\n" });
    const printed = replayed(
      "manual-compact",
      (p) => p["load_reason"] === "compact" && (p["file_path"] as string).endsWith(join("probe", "CLAUDE.md")),
    );
    expect(context(printed, "UserPromptSubmit").endsWith("\n\nchanged during the session")).toBe(true);
  });

  test("deleted file is skipped", () => {
    rmSync(join(project, ".claude", "rules", "core-rule.md"));
    const printed = replayed("manual-compact", (p) => p["load_reason"] === "compact");
    const text = context(printed, "UserPromptSubmit");
    expect(text).toContain("CORE-ROOT-ALPHA");
    expect(text).not.toContain("core-rule.md");
  });

  test("installed in the middle of a session", () => {
    const printed = replayed(
      "manual-compact",
      (p) =>
        ["session_start", "include"].includes(p["load_reason"] as string) ||
        (p["load_reason"] === "compact" && (p["file_path"] as string).endsWith("core-rule.md")),
    );
    expect(sorted(printed[0]![1].split("\n").slice(2, 5))).toEqual(sorted(coreFiles().map((p) => "- " + p)));
    const text = context(printed, "UserPromptSubmit");
    expect(text).toContain("CORE-RULE-CHARLIE");
    expect(text).toContain("CORE-IMPORT-BRAVO");
    expect(text).not.toContain("CORE-ROOT-ALPHA");
  });

  test("resumed session", () => {
    const printed = replayed("resume-manual-compact");
    expect(printed.map(([e]) => e)).toEqual(["PreCompact"]);
    expect(printed[0]![1]).not.toContain("keep the file names");
  });
});

describe("single hooks", () => {
  const sid = "abc";
  const payload = (event: string, fields: Payload = {}): Payload => ({ session_id: sid, cwd: project, hook_event_name: event, ...fields });
  const runHook = (event: string, fields: Payload = {}) => run(payload(event, fields), data, home);

  test("compaction that did not happen", () => {
    runHook("InstructionsLoaded", { file_path: coreFiles()[0], load_reason: "session_start" });
    expect(runHook("PreCompact", { trigger: "manual", custom_instructions: null })).not.toBe("");
    expect(log.getPending(data, sid)).toBeNull();
    expect(runHook("UserPromptSubmit", { prompt: "x" })).toBe("");
  });

  test("first prompt after a compaction only moves the marker", () => {
    runHook("SessionStart", { source: "compact" });
    expect(log.getPending(data, sid)).toBe(0);
    expect(runHook("UserPromptSubmit", { prompt: "x" })).toBe("");
    expect(log.getPending(data, sid)).toBe(1);
    const out = JSON.parse(runHook("UserPromptSubmit", { prompt: "y" })).hookSpecificOutput;
    expect(out.additionalContext).toContain("CORE-ROOT-ALPHA");
    expect(log.getPending(data, sid)).toBeNull();
  });

  test("prompt then batch checks at the batch", () => {
    runHook("SessionStart", { source: "compact" });
    expect(runHook("UserPromptSubmit", { prompt: "x" })).toBe("");
    expect(JSON.parse(runHook("PostToolBatch", { tool_calls: [] })).hookSpecificOutput.hookEventName).toBe("PostToolBatch");
  });

  test("unreadable log attaches the whole core", () => {
    mkdirSync(log.logPath(data, sid), { recursive: true });
    log.setPending(data, sid, 1);
    const text = JSON.parse(runHook("PostToolBatch", { tool_calls: [] })).hookSpecificOutput.additionalContext as string;
    for (const marker of ["CORE-ROOT-ALPHA", "CORE-IMPORT-BRAVO", "CORE-RULE-CHARLIE"]) expect(text.split(marker)).toHaveLength(2);
    expect(log.getPending(data, sid)).toBeNull();
  });

  test("unreadable log and no core", () => {
    mkdirSync(log.logPath(data, sid), { recursive: true });
    log.setPending(data, sid, 1);
    expect(runHook("UserPromptSubmit", { cwd: home })).toBe("");
  });

  test("PreCompact with an empty core", () => {
    expect(runHook("PreCompact", { trigger: "auto", custom_instructions: null, cwd: home })).toBe("");
  });

  test("PreCompact with the block in place", () => {
    expect(runHook("PreCompact", { trigger: "manual", custom_instructions: compact.block(coreFiles()) })).toBe("");
  });

  test("subagent is ignored", () => {
    runHook("InstructionsLoaded", { file_path: "/a.md", load_reason: "session_start", agent_id: "a1" });
    runHook("SessionStart", { source: "compact", agent_id: "a1" });
    expect(existsSync(data)).toBe(false);
  });

  test("event named by the starter only", () => {
    log.setPending(data, sid, 1);
    const output = handle({ session_id: sid, cwd: project }, { env: { CLAUDE_PLUGIN_DATA: data, HOME: home }, event: "UserPromptSubmit" });
    expect(output).toMatchObject({ kind: "additional-context", event: "UserPromptSubmit" });
    expect(output.kind === "additional-context" && output.context).toContain("CORE-ROOT-ALPHA");
  });

  test("the payload's event wins over the starter's", () => {
    const output = handle(payload("PreCompact", { trigger: "auto" }), { env: { CLAUDE_PLUGIN_DATA: data, HOME: home }, event: "SessionEnd" });
    expect(output.kind).toBe("compaction-instructions");
  });

  test("session of another pending marker", () => {
    log.setPending(data, "other", 0);
    expect(runHook("UserPromptSubmit", { prompt: "x" })).toBe("");
    expect(log.getPending(data, "other")).toBe(0);
  });

  test("startup prunes", () => {
    log.append(data, "old", { event: "compact" });
    const path = log.logPath(data, "old");
    utimesSync(path, 0, 0);
    runHook("SessionStart", { source: "startup" });
    expect(existsSync(path)).toBe(false);
  });

  test("resume and clear do nothing", () => {
    for (const source of ["resume", "clear", "fork"]) expect(runHook("SessionStart", { source })).toBe("");
    expect(existsSync(data)).toBe(false);
  });
});

describe("clock and sleep", () => {
  const sid = "abc";
  const env = () => ({ CLAUDE_PLUGIN_DATA: data, HOME: home });

  test("log entries take the time of the clock, rounded to ms as Python writes it", () => {
    const clock = fakeClock();
    handle({ session_id: sid, hook_event_name: "SessionStart", source: "compact" }, { env: env(), clock });
    expect(readFileSync(log.logPath(data, sid), "utf8")).toBe('{"event":"compact","t":1764460800.25}\n');
  });

  test("an InstructionsLoaded entry has Python's key order", () => {
    handle(
      { session_id: sid, hook_event_name: "InstructionsLoaded", file_path: "/a.md", parent_file_path: "/p.md", load_reason: "include", memory_type: "Project" },
      { env: env(), clock: fakeClock() },
    );
    expect(readFileSync(log.logPath(data, sid), "utf8")).toBe(
      '{"event":"loaded","t":1764460800.25,"file_path":"/a.md","load_reason":"include","memory_type":"Project","parent_file_path":"/p.md"}\n',
    );
  });

  test("a check with files missing waits GRACE in steps of STEP, then attaches", () => {
    log.setPending(data, sid, 1);
    let sleeps = 0;
    const clock = fakeClock(() => sleeps++);
    const output = handle({ session_id: sid, cwd: project, hook_event_name: "UserPromptSubmit" }, { env: env(), clock });
    expect(output.kind).toBe("additional-context");
    // 20 steps of 0.05 s summed in floating point may land just short of 1.0.
    expect(sleeps).toBeGreaterThanOrEqual(Math.round(GRACE / STEP));
    expect(sleeps).toBeLessThanOrEqual(Math.round(GRACE / STEP) + 1);
  });

  test("a check that finds everything back does not wait", () => {
    for (const path of coreFiles()) log.append(data, sid, { event: "loaded", file_path: path, load_reason: "session_start" });
    log.append(data, sid, { event: "compact" });
    for (const path of coreFiles()) log.append(data, sid, { event: "loaded", file_path: path, load_reason: "compact" });
    log.setPending(data, sid, 1);
    let sleeps = 0;
    const output = handle({ session_id: sid, cwd: project, hook_event_name: "PostToolBatch" }, { env: env(), clock: fakeClock(() => sleeps++) });
    expect(output).toEqual({ kind: "none" });
    expect(sleeps).toBe(0);
  });

  test("held: an attach the event cannot deliver keeps the marker, nothing to attach clears it", () => {
    const held = new Set(["PostToolBatch"]);
    const payload = { session_id: sid, cwd: project, hook_event_name: "PostToolBatch" };
    log.setPending(data, sid, 1);
    expect(handle(payload, { env: env(), clock: fakeClock(), held })).toEqual({ kind: "none" });
    expect(log.getPending(data, sid)).toBe(1);
    expect(handle({ ...payload, hook_event_name: "UserPromptSubmit" }, { env: env(), clock: fakeClock(), held }).kind).toBe(
      "additional-context",
    );
    expect(log.getPending(data, sid)).toBeNull();

    for (const path of coreFiles()) log.append(data, sid, { event: "loaded", file_path: path, load_reason: "session_start" });
    log.append(data, sid, { event: "compact" });
    for (const path of coreFiles()) log.append(data, sid, { event: "loaded", file_path: path, load_reason: "compact" });
    log.setPending(data, sid, 1);
    expect(handle(payload, { env: env(), clock: fakeClock(), held })).toEqual({ kind: "none" });
    expect(log.getPending(data, sid)).toBeNull();
  });

  test("held: a check with files missing reads once and does not wait", () => {
    const held = new Set(["PostToolBatch"]);
    log.setPending(data, sid, 1);
    let sleeps = 0;
    const output = handle({ session_id: sid, cwd: project, hook_event_name: "PostToolBatch" }, { env: env(), clock: fakeClock(() => sleeps++), held });
    expect(output).toEqual({ kind: "none" });
    expect(sleeps).toBe(0);
    expect(log.getPending(data, sid)).toBe(1);
  });
});

describe("fail open", () => {
  test("bad input", () => {
    for (const payload of [
      "",
      [1, 2],
      "text",
      null,
      {},
      { hook_event_name: "PreCompact" },
      { hook_event_name: "PreCompact", session_id: "../../x" },
      { hook_event_name: "Unknown", session_id: "abc" },
      { hook_event_name: "PostToolBatch", session_id: "abc" },
      { hook_event_name: "InstructionsLoaded", session_id: "abc" },
      { hook_event_name: ["PreCompact"], session_id: "abc" },
    ]) {
      expect(run(payload, data, home)).toBe("");
    }
    expect(existsSync(join(data, "sessions"))).toBe(false);
  });

  test("no data directory", () => {
    for (const env of [{}, { CLAUDE_PLUGIN_DATA: "" }]) {
      expect(handle({ hook_event_name: "PreCompact", session_id: "abc", cwd: project }, { env })).toEqual({ kind: "none" });
    }
  });

  test("data directory that cannot be written", () => {
    const blocked = join(root, "blocked");
    writeFileSync(blocked, "a file, not a directory\n");
    for (const [event, fields] of [
      ["InstructionsLoaded", { file_path: "/a.md", load_reason: "session_start" }],
      ["SessionStart", { source: "compact" }],
      ["SessionStart", { source: "startup" }],
      ["UserPromptSubmit", {}],
      ["PostToolBatch", {}],
      ["SessionEnd", {}],
    ] as const) {
      expect(run({ session_id: "abc", cwd: project, hook_event_name: event, ...fields }, blocked, home)).toBe("");
    }
  });

  test("PreCompact still speaks without a writable log", () => {
    const blocked = join(root, "blocked");
    writeFileSync(blocked, "a file, not a directory\n");
    const payload = { session_id: "abc", cwd: project, hook_event_name: "PreCompact", trigger: "auto", custom_instructions: null };
    expect(run(payload, blocked, home)).toContain("- " + coreFiles()[0]);
  });

  test("a cwd that is not a string fails quietly, as in Python", () => {
    expect(run({ session_id: "abc", cwd: 7, hook_event_name: "PreCompact", trigger: "auto" }, data, home)).toBe("");
  });
});
