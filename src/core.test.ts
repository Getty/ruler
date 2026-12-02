// Ported from t/test_core.py of the Python suite (removed in k10).
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import * as core from "./core.js";
import { PROBE, PROJECT as P, RECORDED as R, cleanup, entries, tempDir, tree, type Payload } from "./testlib.js";

afterAll(cleanup);

function loaded(path: string, reason: string, parent?: string): Payload {
  const entry: Payload = { event: "loaded", file_path: path, load_reason: reason };
  if (parent) entry["parent_file_path"] = parent;
  return entry;
}

const sorted = (list: string[]) => [...list].sort();

describe("derive", () => {
  test("startup", () => {
    expect(sorted(core.derive(entries("startup")))).toEqual(
      sorted([
        R + "/CLAUDE.md",
        R + "/.claude/rules/parent-rule.md",
        P + "/CLAUDE.md",
        P + "/CLAUDE.local.md",
        P + "/docs/imported.md",
        P + "/.claude/rules/core-rule.md",
        P + "/.claude/rules/deep/deep-rule.md",
      ]),
    );
  });

  test("lazy loads are never core", () => {
    for (const name of ["manual-compact", "auto-compact"]) {
      expect(sorted(core.derive(entries(name)))).toEqual(
        sorted([P + "/CLAUDE.md", P + "/docs/imported.md", P + "/.claude/rules/core-rule.md"]),
      );
    }
  });

  test("include recorded before its parent", () => {
    const recorded = entries("auto-compact");
    expect(recorded[0]!["load_reason"]).toBe("include");
    expect(core.derive(recorded)).toContain(P + "/docs/imported.md");
  });

  test("include chain", () => {
    const log = [loaded("/c.md", "include", "/b.md"), loaded("/b.md", "include", "/a.md"), loaded("/a.md", "session_start")];
    expect(core.derive(log)).toEqual(["/a.md", "/b.md", "/c.md"]);
  });

  test("include of a lazy file", () => {
    const log = [
      loaded("/a.md", "session_start"),
      loaded("/sub/CLAUDE.md", "nested_traversal"),
      loaded("/sub/more.md", "include", "/sub/CLAUDE.md"),
      loaded("/rule.md", "path_glob_match"),
    ];
    expect(core.derive(log)).toEqual(["/a.md"]);
  });

  test("compact adds a file created during the session", () => {
    const log = [loaded("/a.md", "session_start"), { event: "compact" }, loaded("/a.md", "compact"), loaded("/new-rule.md", "compact")];
    expect(core.derive(log)).toEqual(["/a.md", "/new-rule.md"]);
  });

  test("repeated loads", () => {
    const recorded = entries("resume-manual-compact");
    expect(core.loads(recorded)).toHaveLength(6);
    expect(core.derive(recorded)).toHaveLength(3);
  });

  test("other entries", () => {
    expect(core.derive([{ event: "precompact" }, { event: "loaded" }, {}])).toEqual([]);
  });

  test("a file path that is not a string fails, as os.path.normcase does", () => {
    expect(() => core.derive([loaded(7 as unknown as string, "session_start")])).toThrow(TypeError);
  });
});

describe("discover", () => {
  let root: string;
  let home: string;
  beforeEach(() => {
    root = tempDir();
    home = join(root, "home");
    mkdirSync(home);
  });

  const discover = (cwd: string) =>
    core
      .discover(join(root, cwd), home)
      .filter((p) => p.startsWith(root))
      .map((p) => relative(root, p).replaceAll(sep, "/"));

  test("matches what Claude Code loaded at session start", () => {
    tree(join(root, "work"), PROBE);
    const reported = core.derive(entries("startup")).map((p) => relative(R, p).replaceAll(sep, "/"));
    const found = discover("work/probe").map((p) => relative("work", p).replaceAll(sep, "/"));
    expect(sorted(found)).toEqual(sorted(reported));
  });

  test("order", () => {
    tree(join(root, "work"), PROBE);
    tree(home, { ".claude/CLAUDE.md": "user\n", ".claude/rules/mine.md": "mine\n" });
    expect(discover("work/probe")).toEqual([
      "home/.claude/CLAUDE.md",
      "home/.claude/rules/mine.md",
      "work/CLAUDE.md",
      "work/.claude/rules/parent-rule.md",
      "work/probe/CLAUDE.md",
      "work/probe/docs/imported.md",
      "work/probe/.claude/rules/core-rule.md",
      "work/probe/.claude/rules/deep/deep-rule.md",
      "work/probe/CLAUDE.local.md",
    ]);
  });

  test("dot claude CLAUDE.md", () => {
    tree(root, { "p/.claude/CLAUDE.md": "x\n" });
    expect(discover("p")).toEqual(["p/.claude/CLAUDE.md"]);
  });

  test("session in the home directory", () => {
    tree(home, { ".claude/CLAUDE.md": "user\n" });
    expect(discover("home")).toEqual(["home/.claude/CLAUDE.md"]);
  });

  test("imports", () => {
    tree(root, {
      "p/CLAUDE.md":
        "See @README for more and @docs/git.md.\n" +
        "Not `@docs/span.md`, not mail@docs/mail.md, not @missing.md\n" +
        "```\n@docs/fenced.md\n```\n" +
        "- @~/mine.md\n- @" + join(root, "abs.md") + "\n",
      "p/README": "readme\n",
      "p/docs/git.md": "@more/deeper.md\n",
      "p/docs/more/deeper.md": "deeper\n",
      "p/docs/span.md": "x\n",
      "p/docs/mail.md": "x\n",
      "p/docs/fenced.md": "x\n",
      "home/mine.md": "x\n",
      "abs.md": "x\n",
    });
    expect(discover("p")).toEqual(["p/CLAUDE.md", "p/README", "p/docs/git.md", "p/docs/more/deeper.md", "home/mine.md", "abs.md"]);
  });

  test("import depth", () => {
    const files: Record<string, string> = { "p/CLAUDE.md": "@1.md\n" };
    for (let hop = 1; hop < 7; hop++) files[`p/${hop}.md`] = `@${hop + 1}.md\n`;
    tree(root, files);
    expect(discover("p")).toEqual(["p/CLAUDE.md", "p/1.md", "p/2.md", "p/3.md", "p/4.md"]);
  });

  test("import cycle", () => {
    tree(root, { "p/CLAUDE.md": "@a.md\n", "p/a.md": "@CLAUDE.md\n@a.md\n" });
    expect(discover("p")).toEqual(["p/CLAUDE.md", "p/a.md"]);
  });

  test("an import with an escaped space", () => {
    tree(root, { "p/CLAUDE.md": "@my\\ notes.md\n", "p/my notes.md": "x\n" });
    expect(discover("p")).toEqual(["p/CLAUDE.md", "p/my notes.md"]);
  });

  test("rules behind a symlink cycle", () => {
    tree(root, { "p/.claude/rules/a.md": "a\n", "p/.claude/rules/notes.txt": "x\n" });
    symlinkSync(join(root, "p/.claude/rules"), join(root, "p/.claude/rules/loop"));
    expect(discover("p")).toEqual(["p/.claude/rules/a.md"]);
  });

  test("a file starting with a BOM has no frontmatter, as in Python", () => {
    tree(root, { "p/.claude/rules/bom.md": "﻿---\npaths: x\n---\nbody\n" });
    expect(discover("p")).toEqual(["p/.claude/rules/bom.md"]);
  });

  test("nothing there", () => {
    expect(discover("nowhere")).toEqual([]);
  });
});

describe("frontmatter", () => {
  test("has paths", () => {
    expect(core.hasPaths('---\npaths:\n  - "src/**"\n---\nbody\n')).toBe(true);
    expect(core.hasPaths('---\ndescription: x\npaths: "a, b"\n---\nbody\n')).toBe(true);
    expect(core.hasPaths("---\ndescription: x\n---\npaths: no\n")).toBe(false);
    expect(core.hasPaths("paths: no\n")).toBe(false);
    expect(core.hasPaths("---\npaths: never closed\n")).toBe(false);
    expect(core.hasPaths("")).toBe(false);
  });

  test("paths: only at the start of a line, and \\u2028 is no line break for Python", () => {
    expect(core.hasPaths("---\nx: 1 paths: y\n---\n")).toBe(false);
  });

  test("split", () => {
    expect(core.splitFrontmatter("---\na: b\n---\n\nbody\n")).toEqual(["a: b", "body\n"]);
    expect(core.splitFrontmatter("body\n---\n")).toEqual([null, "body\n---\n"]);
  });
});

describe("of", () => {
  let root: string;
  let cwd: string;
  beforeEach(() => {
    root = tempDir();
    tree(root, { "p/CLAUDE.md": "x\n", "p/.claude/rules/r.md": "r\n" });
    cwd = join(root, "p");
  });

  test("log with session start wins", () => {
    expect(core.of([loaded("/a.md", "session_start")], cwd, root)).toEqual(["/a.md"]);
  });

  test("empty log falls back to disk", () => {
    expect(core.of([], cwd, root)).toEqual([join(cwd, "CLAUDE.md"), join(cwd, ".claude", "rules", "r.md")]);
  });

  test("log without session start is completed from disk", () => {
    const log = [{ event: "compact" }, loaded(join(cwd, "CLAUDE.md"), "compact"), loaded("/new.md", "compact")];
    expect(core.of(log, cwd, root)).toEqual([join(cwd, "CLAUDE.md"), join(cwd, ".claude", "rules", "r.md"), "/new.md"]);
  });

  test("no cwd", () => {
    expect(core.of([], null, root)).toEqual([]);
  });
});

describe("read text", () => {
  let root: string;
  beforeEach(() => {
    root = tempDir();
  });

  test("line ends are translated, invalid UTF-8 replaced, a BOM kept: Python's text mode", () => {
    const path = join(root, "a.md");
    writeFileSync(path, new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a, 0x62, 0x0d, 0xff, 0x63]));
    expect(core.readText(path)).toBe("﻿a\nb\n�c");
  });

  test("a directory or a missing file is no text", () => {
    expect(core.readText(root)).toBeNull();
    expect(core.readText(join(root, "gone"))).toBeNull();
  });

  test("a file over 4 MiB is no text", () => {
    const path = join(root, "big.md");
    writeFileSync(path, "x".repeat(core.MAX_FILE_SIZE + 1));
    expect(core.readText(path)).toBeNull();
    writeFileSync(path, "x".repeat(core.MAX_FILE_SIZE));
    expect(core.readText(path)).toHaveLength(core.MAX_FILE_SIZE);
  });
});
