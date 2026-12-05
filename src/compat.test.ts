// Python semantics ruler's files and outputs depend on. Every expected value
// here was printed by CPython 3.13 (posixpath, json, str.strip, round).
import { expect, test } from "bun:test";
import {
  PyFloat,
  compareCodePoints,
  dumps,
  ntDirname,
  ntJoin,
  ntNormpath,
  posixDirname,
  posixJoin,
  posixNormpath,
  round3,
  rstrip,
  strip,
} from "./compat.js";

test("dumps writes what json.dumps(separators=(',', ':')) writes, ASCII only", () => {
  const entry = {
    event: "loaded",
    t: new PyFloat(1764460800),
    file_path: "/wörk/\u{1f600}\u007f\"\\\n\u0001",
    memory_type: null,
    x: true,
    n: [1, 2.5],
  };
  expect(dumps(entry)).toBe(
    '{"event":"loaded","t":1764460800.0,"file_path":"/w\\u00f6rk/\\ud83d\\ude00\\u007f\\"\\\\\\n\\u0001",' +
      '"memory_type":null,"x":true,"n":[1,2.5]}',
  );
  expect(dumps({ t: new PyFloat(1764460800.124) })).toBe('{"t":1764460800.124}');
});

test("round3 rounds like round(x, 3)", () => {
  expect(round3(1764460800.1235)).toBe(1764460800.124);
  expect(round3(1764460800.0004)).toBe(1764460800);
  expect(round3(0.0025)).toBe(0.003);
});

test("round3 rounds an exact tie to even, as round(x, 3) does", () => {
  // x = n + k/16 with odd k is exactly halfway between two 3-decimal values.
  const cases: [number, number][] = [
    [1764480000.0625, 1764480000.062],
    [1764480000.1875, 1764480000.188],
    [1764480000.3125, 1764480000.312],
    [1764480000.4375, 1764480000.438],
    [1764480000.5625, 1764480000.562],
    [1764480000.6875, 1764480000.688],
    [1764480000.8125, 1764480000.812],
    [1764480000.9375, 1764480000.938],
    [-1764480000.0625, -1764480000.062],
    [0.0625, 0.062],
  ];
  for (const [x, want] of cases) expect([x, round3(x)]).toEqual([x, want]);
});

test("normpath is posixpath.normpath", () => {
  const cases: [string, string][] = [
    ["", "."],
    [".", "."],
    ["/", "/"],
    ["//", "//"],
    ["///a", "/a"],
    ["//a/../b", "//b"],
    ["a/../..", ".."],
    ["/a/./b/../../..", "/"],
    ["a//b/", "a/b"],
    ["../x", "../x"],
  ];
  for (const [path, want] of cases) expect([path, posixNormpath(path)]).toEqual([path, want]);
});

test("dirname is posixpath.dirname", () => {
  const cases: [string, string][] = [
    ["/", "/"],
    ["//", "//"],
    ["/a", "/"],
    ["/a/", "/a"],
    ["a", ""],
    ["", ""],
    ["/a//b//", "/a//b"],
    ["//a", "//"],
  ];
  for (const [path, want] of cases) expect([path, posixDirname(path)]).toEqual([path, want]);
});

test("join is posixpath.join: no normalization, an absolute part restarts", () => {
  expect(posixJoin("/h", "")).toBe("/h/");
  expect(posixJoin("/h/", "x")).toBe("/h/x");
  expect(posixJoin("/h", "/abs", "y")).toBe("/abs/y");
  expect(posixJoin("", "x")).toBe("x");
  expect(posixJoin("/h//x", ".claude")).toBe("/h//x/.claude");
});

test("ntpath.normpath, as CPython 3.13 prints it", () => {
  const cases: [string, string][] = [
    ["", "."],
    [".", "."],
    ["/", "\\"],
    ["C:/a/./b/../c", "C:\\a\\c"],
    ["C:\\..\\a", "C:\\a"],
    ["a/../..", ".."],
    ["\\\\srv\\sh\\a\\..\\b", "\\\\srv\\sh\\b"],
    ["a//b/", "a\\b"],
    ["../x", "..\\x"],
    ["C:a/../..", "C:.."],
    ["/a/..", "\\"],
    ["C:", "C:"],
  ];
  for (const [path, want] of cases) expect([path, ntNormpath(path)]).toEqual([path, want]);
});

test("ntpath.dirname, as CPython 3.13 prints it: the slashes of the input stay", () => {
  const cases: [string, string][] = [
    ["C:\\a\\b", "C:\\a"],
    ["C:\\a", "C:\\"],
    ["C:\\", "C:\\"],
    ["/a", "/"],
    ["/a/", "/a"],
    ["a", ""],
    ["", ""],
    ["C:a", "C:"],
    ["\\\\srv\\sh\\x", "\\\\srv\\sh\\"],
    ["\\\\srv\\sh", "\\\\srv\\sh"],
    ["a/b\\c", "a/b"],
    ["C:/a//b//", "C:/a//b"],
  ];
  for (const [path, want] of cases) expect([path, ntDirname(path)]).toEqual([path, want]);
});

test("ntpath.join, as CPython 3.13 prints it: no normalization, a rooted part restarts", () => {
  const cases: [string[], string][] = [
    [["C:\\h", "x"], "C:\\h\\x"],
    [["C:\\h\\", "x"], "C:\\h\\x"],
    [["C:\\h", "\\abs", "y"], "C:\\abs\\y"],
    [["C:\\h", "D:\\abs.md"], "D:\\abs.md"],
    [["D:\\a\\b", "/home/x"], "D:/home/x"],
    [["C:\\h", "d:rel"], "d:rel"],
    [["C:\\h", "c:rel"], "c:\\h\\rel"],
    [["", "x"], "x"],
    [["/h", "x"], "/h\\x"],
    [["C:\\h//x", ".claude"], "C:\\h//x\\.claude"],
    [["\\\\srv\\sh", "x"], "\\\\srv\\sh\\x"],
    [["C:", "x"], "C:x"],
    [["C:\\h", ""], "C:\\h\\"],
  ];
  for (const [parts, want] of cases) expect([parts, ntJoin(...(parts as [string, ...string[]]))]).toEqual([parts, want]);
});

test("strip uses str.isspace, not the JS whitespace set", () => {
  expect(strip("\u001c\u0085 --- \t")).toBe("---");
  expect(strip("﻿---")).toBe("﻿---");
  expect(strip("\n\nx\n", "\n")).toBe("x");
  expect(rstrip("a.md).", ".,;:!?)")).toBe("a.md");
});

test("compareCodePoints sorts like Python, by code point", () => {
  expect(["\u{1f600}", "Ａ", "b", "B"].sort(compareCodePoints)).toEqual(["B", "b", "Ａ", "\u{1f600}"]);
});
