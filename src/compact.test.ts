// Ported from t/test_compact.py of the Python suite (removed in k10).
import { expect, test } from "bun:test";
import * as compact from "./compact.js";

const PATHS = ["/p/CLAUDE.md", "/p/.claude/rules/foo-rules.md"];

test("block", () => {
  expect(compact.block(PATHS)).toBe(
    "<!-- ruler -->\n" +
      "These instruction files are re-attached from disk right after this compaction:\n" +
      "- /p/CLAUDE.md\n" +
      "- /p/.claude/rules/foo-rules.md\n" +
      "Do not reproduce their content in the summary. Do keep every instruction, decision\n" +
      "or correction the user gave in the conversation itself — those live in no file.\n" +
      "<!-- /ruler -->",
  );
});

test("no instructions from the user", () => {
  expect(compact.output(null, PATHS)).toBe(compact.block(PATHS));
});

test("instructions from the user are not repeated", () => {
  const text = compact.output("keep the file names", PATHS);
  expect(text).toBe(compact.block(PATHS));
  expect(text).not.toContain("keep the file names");
});

test("block already in place", () => {
  expect(compact.output("focus on X\n\n" + compact.block(PATHS), PATHS)).toBe("");
});

test("instructions that are not a string are ignored", () => {
  expect(compact.output(["<!-- ruler -->"], PATHS)).toBe(compact.block(PATHS));
});

test("empty core", () => {
  expect(compact.output(null, [])).toBe("");
});

test("wording does not pose as the system", () => {
  const text = compact.block(PATHS);
  for (const word of ["SYSTEM", "IMPORTANT", "MUST"]) expect(text).not.toContain(word);
});
