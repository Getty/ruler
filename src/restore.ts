// What is missing after a compaction, and the context that brings it back.
// Port of lib/ruler/restore.py.
import { strip } from "./compat.js";
import { key, loads, readText, splitFrontmatter } from "./core.js";
import type { Entry } from "./log.js";

// Cap of additionalContext per hook output, code.claude.com/docs/en/hooks, 2026-09-29.
export const LIMIT = 10000;

export const REST =
  "These project instruction files are not in context after the compaction. Read these files now before continuing:";

/** Files loaded since the last completed compaction. */
export function reloaded(entries: Entry[]): Set<string> {
  let last = -1;
  entries.forEach((e, index) => {
    if (e["event"] === "compact") last = index;
  });
  return new Set(loads(entries.slice(last + 1)).map((e) => key(e["file_path"])));
}

export function missing(entries: Entry[], files: string[]): string[] {
  const back = reloaded(entries);
  return files.filter((path) => !back.has(key(path)));
}

export function render(path: string, text: string): string {
  return `Project instructions from ${path} (re-attached by ruler after compaction):\n\n${strip(text, "\n")}`;
}

/**
 * Context for the missing files, read fresh from disk.
 *
 * Whole files go in while they fit; the rest is named for the Read tool.
 */
export function build(paths: string[], limit = LIMIT, read: (path: string) => string | null = readText): string {
  const parts: [string, string][] = [];
  const rest: string[] = [];
  for (const path of paths) {
    const text = read(path);
    if (text === null) continue;
    parts.push([path, render(path, splitFrontmatter(text)[1])]);
  }
  let context: string;
  for (;;) {
    context = join(parts.map(([, chunk]) => chunk), rest);
    if (size(context) <= limit || parts.length === 0) break;
    rest.unshift(parts.pop()![0]);
  }
  while (size(context) > limit && rest.length) {
    rest.pop();
    context = join([], rest);
  }
  return context;
}

/** Length as Claude Code counts it: UTF-16 code units, which is what a JS string counts. */
export function size(text: string): number {
  return text.length;
}

function join(chunks: string[], rest: string[]): string {
  const all = [...chunks];
  if (rest.length) all.push([REST, ...rest.map((path) => "- " + path)].join("\n"));
  return all.join("\n\n");
}
