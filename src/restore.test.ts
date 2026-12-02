// Ported from t/test_restore.py of the Python suite (removed in k10).
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import * as core from "./core.js";
import * as restore from "./restore.js";
import { PROJECT as P, cleanup, entries, tempDir, tree, type Payload } from "./testlib.js";

afterAll(cleanup);

const CORE = [P + "/CLAUDE.md", P + "/docs/imported.md", P + "/.claude/rules/core-rule.md"];
const sorted = (list: string[]) => [...list].sort();
const lastCompact = (list: Payload[]) => list.map((e) => e["event"]).lastIndexOf("compact");

/** The log up to the last compaction, plus the first loads after it. */
function cut(list: Payload[], keep: number): Payload[] {
  return list.slice(0, lastCompact(list) + 1 + keep);
}

describe("missing", () => {
  test("everything came back", () => {
    for (const name of ["manual-compact", "auto-compact"]) {
      const recorded = entries(name);
      expect(restore.missing(recorded, core.derive(recorded))).toEqual([]);
    }
  });

  test("imports come back as include", () => {
    const recorded = entries("manual-compact");
    const reasons = Object.fromEntries(
      recorded.slice(lastCompact(recorded) + 1).map((e) => [e["file_path"] as string, e["load_reason"]]),
    );
    expect(reasons[P + "/docs/imported.md"]).toBe("include");
    expect(reasons[P + "/CLAUDE.md"]).toBe("compact");
  });

  test("nothing came back", () => {
    const recorded = cut(entries("manual-compact"), 0);
    expect(sorted(restore.missing(recorded, CORE))).toEqual(sorted(CORE));
  });

  test("one file did not come back", () => {
    const recorded = entries("auto-compact").filter(
      (e) => !(e["load_reason"] === "compact" && (e["file_path"] as string).endsWith("core-rule.md")),
    );
    expect(restore.missing(recorded, core.derive(recorded))).toEqual([P + "/.claude/rules/core-rule.md"]);
  });

  test("loads before the compaction do not count", () => {
    const recorded = entries("auto-compact");
    const first = recorded.findIndex((e) => e["event"] === "compact");
    expect(sorted(restore.missing(recorded.slice(0, first + 1), CORE))).toEqual(sorted(CORE));
  });

  test("only the last compaction counts", () => {
    const log = [
      { event: "loaded", file_path: "/a.md", load_reason: "session_start" },
      { event: "compact" },
      { event: "loaded", file_path: "/a.md", load_reason: "compact" },
      { event: "compact" },
    ];
    expect(restore.missing(log, ["/a.md"])).toEqual(["/a.md"]);
  });

  test("no compaction", () => {
    const recorded = entries("startup");
    expect(restore.missing(recorded, core.derive(recorded))).toEqual([]);
  });
});

describe("build", () => {
  let root: string;
  beforeEach(() => {
    root = tempDir();
  });

  const write = (name: string, content: string) => {
    tree(root, { [name]: content });
    return join(root, name);
  };

  test("format", () => {
    const a = write("CLAUDE.md", "# probe\n\nMarker.\n");
    const b = write("rule.md", "rule\n");
    expect(restore.build([a, b])).toBe(
      `Project instructions from ${a} (re-attached by ruler after compaction):\n\n# probe\n\nMarker.\n\n` +
        `Project instructions from ${b} (re-attached by ruler after compaction):\n\nrule`,
    );
  });

  test("read fresh from disk", () => {
    const a = write("CLAUDE.md", "old\n");
    write("CLAUDE.md", "new\n");
    expect(restore.build([a]).endsWith("\n\nnew")).toBe(true);
  });

  test("deleted file is skipped", () => {
    const a = write("CLAUDE.md", "here\n");
    const gone = join(root, "gone.md");
    expect(restore.build([gone, a])).toBe(restore.render(a, "here"));
    expect(restore.build([gone])).toBe("");
  });

  test("frontmatter is left out", () => {
    const a = write("rule.md", "---\ndescription: x\n---\n\nbody\n");
    expect(restore.build([a])).toBe(restore.render(a, "body"));
  });

  test("nothing missing", () => {
    expect(restore.build([])).toBe("");
  });

  test("whole files while they fit", () => {
    const a = write("a.md", "a".repeat(4000));
    const b = write("b.md", "b".repeat(4000));
    const c = write("c.md", "c".repeat(4000));
    const d = write("d.md", "d\n");
    const context = restore.build([a, b, c, d]);
    expect(restore.size(context)).toBeLessThanOrEqual(restore.LIMIT);
    expect(context).toContain("a".repeat(4000));
    expect(context).toContain("b".repeat(4000));
    expect(context).not.toContain("ccc");
    expect(context.endsWith(`Read these files now before continuing:\n- ${c}\n- ${d}`)).toBe(true);
  });

  test("a file larger than the limit", () => {
    const a = write("a.md", "a".repeat(20000));
    expect(restore.build([a])).toBe(restore.REST + "\n- " + a);
  });

  test("limit counts UTF-16 units", () => {
    expect(restore.size("aä\u{1f600}")).toBe(4);
    const a = write("a.md", "\u{1f600}".repeat(4990));
    expect(restore.size(restore.build([a]))).toBeLessThanOrEqual(restore.LIMIT);
    expect(restore.build([a])).not.toContain("\u{1f600}");
  });

  test("limit holds for the list of names", () => {
    const paths = Array.from({ length: 200 }, (_, n) => write(`${"d".repeat(100)}/${String(n).padStart(3, "0")}.md`, "x".repeat(9000)));
    const context = restore.build(paths);
    expect(restore.size(context)).toBeLessThanOrEqual(restore.LIMIT);
    expect(context).toContain(paths[0]!);
  });
});
