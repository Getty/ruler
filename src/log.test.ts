// Ported from t/test_log.py of the Python suite (removed in k10), plus the
// on-disk format Python wrote.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import * as log from "./log.js";
import { PyFloat } from "./compat.js";
import { cleanup, tempDir } from "./testlib.js";

afterAll(cleanup);

let data: string;
beforeEach(() => {
  data = tempDir();
});

test("missing log is empty", () => {
  expect(log.read(data, "abc")).toEqual([]);
});

test("append and read", () => {
  log.append(data, "abc", { event: "loaded", file_path: "/a" });
  log.append(data, "abc", { event: "compact" });
  expect(log.read(data, "abc")).toEqual([{ event: "loaded", file_path: "/a" }, { event: "compact" }]);
});

test("sessions are separate", () => {
  log.append(data, "abc", { event: "compact" });
  expect(log.read(data, "def")).toEqual([]);
});

test("broken lines are skipped", () => {
  log.append(data, "abc", { event: "compact" });
  appendFileSync(log.logPath(data, "abc"), '{"event": "loa\n[1]\n');
  log.append(data, "abc", { event: "loaded", file_path: "/a" });
  expect(log.read(data, "abc")).toHaveLength(2);
});

test("unreadable log raises", () => {
  mkdirSync(log.logPath(data, "abc"), { recursive: true });
  expect(() => log.read(data, "abc")).toThrow();
});

test("a log that is not UTF-8 raises, as in Python", () => {
  mkdirSync(join(data, "sessions"));
  writeFileSync(log.logPath(data, "abc"), new Uint8Array([0x7b, 0xff, 0x7d, 0x0a]));
  expect(() => log.read(data, "abc")).toThrow();
});

test("lines end at \\r too: Python reads the log with universal newlines", () => {
  mkdirSync(join(data, "sessions"));
  writeFileSync(log.logPath(data, "abc"), '{"event":"compact"}\r{"event":"x"}\r\n');
  expect(log.read(data, "abc")).toEqual([{ event: "compact" }, { event: "x" }]);
});

test("concurrent appends keep every line", async () => {
  const script =
    `import { append } from ${JSON.stringify(join(import.meta.dir, "log.ts"))};` +
    `const n = process.argv.at(-1); for (let i = 0; i < 50; i++) append(${JSON.stringify(data)}, "abc", { event: "loaded", file_path: "/" + n + "/" + i });`;
  const procs = Array.from({ length: 8 }, (_, n) =>
    Bun.spawn([process.execPath, "-e", script, String(n)], { stdout: "inherit", stderr: "inherit" }),
  );
  for (const p of procs) expect(await p.exited).toBe(0);
  expect(new Set(log.read(data, "abc").map((e) => e["file_path"])).size).toBe(400);
});

test("the line is byte for byte what Python writes", () => {
  log.append(data, "abc", { event: "loaded", t: new PyFloat(1764460800), file_path: "/wörk/\u{1f600}", memory_type: null });
  expect(readFileSync(log.logPath(data, "abc"), "utf8")).toBe(
    '{"event":"loaded","t":1764460800.0,"file_path":"/w\\u00f6rk/\\ud83d\\ude00","memory_type":null}\n',
  );
  // Windows has no POSIX mode bits: stat reports 666 whatever open() was given.
  if (process.platform !== "win32") expect((statSync(log.logPath(data, "abc")).mode & 0o777).toString(8)).toBe("600");
});

test("a log Python wrote is read", () => {
  mkdirSync(join(data, "sessions"));
  writeFileSync(
    log.logPath(data, "abc"),
    '{"event":"loaded","t":1764460800.5,"file_path":"/w\\u00f6rk","load_reason":"session_start","memory_type":"Project"}\n' +
      '{"event":"compact","t":1764460801.0}\n',
  );
  expect(log.read(data, "abc")).toEqual([
    { event: "loaded", t: 1764460800.5, file_path: "/wörk", load_reason: "session_start", memory_type: "Project" },
    { event: "compact", t: 1764460801 },
  ]);
});

test("pending", () => {
  expect(log.getPending(data, "abc")).toBeNull();
  log.setPending(data, "abc", 0);
  expect(log.getPending(data, "abc")).toBe(0);
  expect(readFileSync(log.pendingPath(data, "abc"), "utf8")).toBe("0\n");
  log.setPending(data, "abc", 1);
  expect(log.getPending(data, "abc")).toBe(1);
  expect(readdirSync(join(data, "pending"))).toEqual(["abc"]);
  log.clearPending(data, "abc");
  expect(log.getPending(data, "abc")).toBeNull();
  log.clearPending(data, "abc");
});

test("a pending marker that is not a number counts as 0, as int() fails in Python", () => {
  mkdirSync(join(data, "pending"));
  for (const [text, want] of [[" 1 \n", 1], ["+1", 1], ["1_0", 10], ["x", 0], ["", 0], ["1.0", 0]] as const) {
    writeFileSync(log.pendingPath(data, "abc"), text);
    expect([text, log.getPending(data, "abc")]).toEqual([text, want]);
  }
});

test("cleanup removes log and pending", () => {
  log.append(data, "abc", { event: "compact" });
  log.setPending(data, "abc", 0);
  log.cleanup(data, "abc");
  expect(existsSync(log.logPath(data, "abc"))).toBe(false);
  expect(existsSync(log.pendingPath(data, "abc"))).toBe(false);
  log.cleanup(data, "abc");
});

test("prune removes only old files", () => {
  for (const name of ["old", "new"]) {
    log.append(data, name, { event: "compact" });
    log.setPending(data, name, 0);
  }
  const week = 7 * 24 * 3600;
  for (const path of [log.logPath(data, "old"), log.pendingPath(data, "old")]) {
    const stamp = statSync(path).mtimeMs / 1000 - week - 60;
    utimesSync(path, stamp, stamp);
  }
  log.prune(data);
  expect(readdirSync(join(data, "sessions"))).toEqual(["new.jsonl"]);
  expect(readdirSync(join(data, "pending"))).toEqual(["new"]);
});

test("prune without directories", () => {
  log.prune(join(data, "nothing"));
});

test("valid id", () => {
  expect(log.validId("22222222-2222-4222-8222-222222222222")).toBe(true);
  for (const bad of ["", "../x", "a/b", "a.b", null, 7, "x".repeat(129)]) expect(log.validId(bad)).toBe(false);
});

test("valid id takes no newline, a trailing one included", () => {
  for (const bad of ["abc\n", "abc\n\n", "\nabc", "a\nb", "\n", "abc\r\n"]) expect(log.validId(bad)).toBe(false);
});
