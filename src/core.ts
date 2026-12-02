// The core: the instruction files Claude Code loads at session start.
// Port of lib/ruler/core.py; paths are built and compared as Python does
// (compat.ts), since they end up in front of the model and in the log.
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { WS, abspath, compareCodePoints, dirname, join, lstrip, newlines, normpath, rstrip, strip } from "./compat.js";
import type { Entry } from "./log.js";

export const MAX_IMPORT_HOPS = 4;
export const MAX_FILE_SIZE = 4 * 1024 * 1024;

const FENCE = new RegExp(`^[${WS}]*(?:\`\`\`|~~~)`, "u");
const SPAN = /`[^`\n]*`/gu;
const IMPORT = new RegExp(`(?:^|(?<=[${WS}]))@((?:\\\\ |[^${WS}])+)`, "gu");
// ^paths\s*: with re.MULTILINE: Python starts a line after \n only.
const PATHS = new RegExp(`(?:^|\\n)paths[${WS}]*:`, "u");

/** Python truthiness of a JSON value. */
export function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (value !== null && typeof value === "object") return Object.keys(value).length > 0;
  return Boolean(value);
}

export function loads(entries: Entry[]): Entry[] {
  return entries.filter((e) => e["event"] === "loaded" && truthy(e["file_path"]));
}

export function hasSessionStart(entries: Entry[]): boolean {
  return loads(entries).some((e) => e["load_reason"] === "session_start");
}

/**
 * Core files from the log, in the order they first appear.
 *
 * Hooks write concurrently, so an include can precede its parent in the log.
 */
export function derive(entries: Entry[]): string[] {
  const found = loads(entries);
  const core: string[] = [];
  const seen = new Set<string>();
  for (const entry of found) {
    if (entry["load_reason"] === "session_start" || entry["load_reason"] === "compact") {
      add(core, seen, entry["file_path"]);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const entry of found) {
      if (entry["load_reason"] !== "include") continue;
      const parent = entry["parent_file_path"];
      if (truthy(parent) && seen.has(key(parent)) && !seen.has(key(entry["file_path"]))) {
        add(core, seen, entry["file_path"]);
        changed = true;
      }
    }
  }
  return core;
}

/** Core files from disk, for a session whose start ruler has not seen. */
export function discover(cwd: unknown, home: string = homedir()): string[] {
  const core: string[] = [];
  const seen = new Set<string>();
  const user = join(home, ".claude");
  const roots = [join(user, "CLAUDE.md"), ...rules(join(user, "rules"))];
  for (const directory of ancestors(cwd)) {
    roots.push(join(directory, "CLAUDE.md"));
    roots.push(join(directory, ".claude", "CLAUDE.md"));
    roots.push(...rules(join(directory, ".claude", "rules")));
    roots.push(join(directory, "CLAUDE.local.md"));
  }
  for (const path of roots) collect(path, home, core, seen, 0);
  return core;
}

/** The core of a session: from the log, completed from disk if the start is missing. */
export function of(entries: Entry[], cwd: unknown, home: string = homedir()): string[] {
  const core = derive(entries);
  if (hasSessionStart(entries)) return core;
  const merged = truthy(cwd) ? discover(cwd, home) : [];
  const seen = new Set(merged.map(key));
  for (const path of core) add(merged, seen, path);
  return merged;
}

export function hasPaths(text: string): boolean {
  const front = splitFrontmatter(text)[0];
  return front !== null && PATHS.test(front);
}

/** [yaml, body]; yaml is null without leading --- markers. */
export function splitFrontmatter(text: string): [string | null, string] {
  const lines = text.split("\n");
  if (lines.length && strip(lines[0]!) === "---") {
    for (let index = 1; index < lines.length; index++) {
      if (strip(lines[index]!) === "---") {
        return [lines.slice(1, index).join("\n"), lstrip(lines.slice(index + 1).join("\n"), "\n")];
      }
    }
  }
  return [null, text];
}

/** Paths named by @imports outside code spans and fenced code blocks. */
export function imports(text: string, base: string, home: string): string[] {
  const found: string[] = [];
  let fenced = false;
  for (const line of splitFrontmatter(text)[1].split("\n")) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    for (const match of line.replace(SPAN, " ").matchAll(IMPORT)) {
      found.push(resolve(match[1]!.replaceAll("\\ ", " "), base, home));
    }
  }
  return found;
}

const lenientUtf8 = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });

/** The text of an instruction file, or null if it cannot be loaded. As Python's
 *  text mode: invalid UTF-8 replaced, a BOM kept, line ends made \n. */
export function readText(path: string): string | null {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > MAX_FILE_SIZE) return null;
    return newlines(lenientUtf8.decode(readFileSync(path)));
  } catch {
    return null;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function collect(path: string, home: string, core: string[], seen: Set<string>, hops: number): void {
  if (seen.has(key(path))) return;
  const text = readText(path);
  if (text === null) return;
  add(core, seen, path);
  if (hops >= MAX_IMPORT_HOPS) return;
  for (const target of imports(text, dirname(path), home)) {
    for (const candidate of [target, rstrip(target, ".,;:!?)")]) {
      if (isFile(candidate)) {
        collect(candidate, home, core, seen, hops + 1);
        break;
      }
    }
  }
}

/** os.walk(directory, followlinks=True), top-down; the caller may empty dirs. */
function* walk(top: string): Generator<[string, string[], string[]]> {
  let names: string[];
  try {
    names = readdirSync(top);
  } catch {
    return;
  }
  const dirs: string[] = [];
  const files: string[] = [];
  for (const name of names) {
    let isDir = false;
    try {
      isDir = statSync(join(top, name)).isDirectory();
    } catch {
      // A broken link is no directory, as DirEntry.is_dir() says.
    }
    (isDir ? dirs : files).push(name);
  }
  yield [top, dirs, files];
  for (const name of dirs) yield* walk(join(top, name));
}

function realpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return abspath(path);
  }
}

/** Rules without paths: below a rules directory, symlinks followed, sorted. */
function rules(directory: string): string[] {
  const found: string[] = [];
  const visited = new Set<string>();
  for (const [root, dirs, files] of walk(directory)) {
    const real = realpath(root);
    if (visited.has(real)) {
      dirs.length = 0;
      continue;
    }
    visited.add(real);
    dirs.sort(compareCodePoints);
    for (const name of [...files].sort(compareCodePoints)) {
      if (!name.endsWith(".md")) continue;
      const path = join(root, name);
      const text = readText(path);
      if (text !== null && !hasPaths(text)) found.push(path);
    }
  }
  return found;
}

/** Directories from the filesystem root down to cwd. */
function ancestors(cwd: unknown): string[] {
  let directory = abspath(cwd);
  const chain = [directory];
  for (;;) {
    const parent = dirname(directory);
    if (parent === directory) break;
    chain.push(parent);
    directory = parent;
  }
  return chain.reverse();
}

function resolve(target: string, base: string, home: string): string {
  if (target === "~" || target.startsWith("~/")) target = join(home, target.slice(2));
  return normpath(join(base, target));
}

/**
 * What makes two paths the same file: on Windows case and slash direction do
 * not count (Claude Code reports C:\x\CLAUDE.md, an @import may name
 * c:/x/claude.md). On Linux and macOS the path itself. A str only, as
 * os.path.normcase insists. Windows: toLowerCase is close to, not the same as,
 * ntpath's LCMapStringEx; untested here (open point, docs/design.md, Offen).
 */
export function key(path: unknown): string {
  if (typeof path !== "string") throw new TypeError("expected str, not " + typeof path);
  return process.platform === "win32" ? path.replaceAll("/", "\\").toLowerCase() : path;
}

function add(core: string[], seen: Set<string>, path: unknown): void {
  const k = key(path);
  if (!seen.has(k)) {
    seen.add(k);
    core.push(path as string);
  }
}
