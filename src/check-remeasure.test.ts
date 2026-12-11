// The runner of src/check-remeasure.ts must be red, loudly, when no Python 3 is there.
// The green path is `bun run check-remeasure` itself, part of `check`.
import { expect, test } from "bun:test";
import { findPython, runRemeasureCheck } from "./check-remeasure.js";

test("no usable Python 3 is an error naming the candidates, never a skip", () => {
  expect(() => findPython(["ruler-no-such-python-a", "ruler-no-such-python-b"])).toThrow(
    /no Python 3.*ruler-no-such-python-a.*ruler-no-such-python-b/,
  );
  const lines: string[] = [];
  expect(runRemeasureCheck(["ruler-no-such-python-a"], (l) => lines.push(l))).toBe(1);
  expect(lines.join("\n")).toContain("python3 is required");
});
