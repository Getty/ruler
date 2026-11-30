// Instructions for the compaction summary. Port of lib/ruler/compact.py.
//
// Claude Code appends what a PreCompact hook prints to the instructions the user
// gave to /compact, so ruler prints its block and never sees or replaces theirs.

export const OPEN = "<!-- ruler -->";
export const CLOSE = "<!-- /ruler -->";

export function block(paths: string[]): string {
  return [
    OPEN,
    "These instruction files are re-attached from disk right after this compaction:",
    ...paths.map((path) => "- " + path),
    "Do not reproduce their content in the summary. Do keep every instruction, decision",
    "or correction the user gave in the conversation itself — those live in no file.",
    CLOSE,
  ].join("\n");
}

/** What the hook prints: the block, or nothing if it is already in place. */
export function output(customInstructions: unknown, paths: string[]): string {
  if (paths.length === 0) return "";
  if (typeof customInstructions === "string" && customInstructions.includes(OPEN)) return "";
  return block(paths);
}
