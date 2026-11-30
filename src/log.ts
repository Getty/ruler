// Per-session event log and pending marker, both under the plugin data directory.
// Port of lib/ruler/log.py; the files are byte for byte what the Python version
// writes, so either version reads what the other left behind.
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeSync, writeFileSync } from "node:fs";
import { dirname, dumps, join, newlines, strip } from "./compat.js";

export const MAX_AGE = 7 * 24 * 3600;

// Python's $ also matches before a final newline; kept, so both versions take
// the same ids and name the same files.
const ID = /^[A-Za-z0-9_-]{1,128}\n?$/;

export type Entry = Record<string, unknown>;

export function validId(sessionId: unknown): sessionId is string {
  return typeof sessionId === "string" && ID.test(sessionId);
}

export function logPath(data: string, sessionId: string): string {
  return join(data, "sessions", sessionId + ".jsonl");
}

export function pendingPath(data: string, sessionId: string): string {
  return join(data, "pending", sessionId);
}

/** True for the errors Python raises as OSError (and FileNotFoundError for ENOENT). */
export function isOsError(error: unknown, code?: string): boolean {
  const found = (error as { code?: unknown } | null)?.code;
  return typeof found === "string" && (code === undefined || found === code);
}

/**
 * Appends one line with a single write, so concurrent hooks never interleave.
 *
 * POSIX: O_APPEND makes every write land at the end, atomically. Windows: the
 * Python version opens the file with FILE_APPEND_DATA only, through CreateFileW,
 * because the C runtime emulates O_APPEND (seek, then write). Whether Bun's "a"
 * maps to FILE_APPEND_DATA there is unmeasured; open point (docs/design.md,
 * Offen), to be settled by a run on Windows before this replaces log.py.
 */
export function append(data: string, sessionId: string, entry: Entry): void {
  const path = logPath(data, sessionId);
  mkdirSync(dirname(path), { recursive: true });
  const line = Buffer.from(dumps(entry) + "\n", "utf8");
  const fd = openSync(path, "a", 0o600);
  try {
    writeSync(fd, line);
  } finally {
    closeSync(fd);
  }
}

const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** The entries of a session. A missing log is empty; an unreadable one throws. */
export function read(data: string, sessionId: string): Entry[] {
  let bytes: Buffer;
  try {
    bytes = readFileSync(logPath(data, sessionId));
  } catch (error) {
    if (isOsError(error, "ENOENT")) return [];
    throw error;
  }
  const entries: Entry[] = [];
  for (const line of newlines(strictUtf8.decode(bytes)).split("\n")) {
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry !== null && typeof entry === "object" && !Array.isArray(entry)) entries.push(entry as Entry);
  }
  return entries;
}

/** The state of the pending marker, or null if there is none. */
export function getPending(data: string, sessionId: string): number | null {
  let text: string;
  try {
    text = strip(newlines(strictUtf8.decode(readFileSync(pendingPath(data, sessionId)))));
  } catch (error) {
    if (isOsError(error, "ENOENT")) return null;
    throw error;
  }
  // int(): an optional sign, digits, single underscores between them.
  return /^[+-]?[0-9]+(?:_[0-9]+)*$/.test(text) ? Number(text.replaceAll("_", "")) : 0;
}

export function setPending(data: string, sessionId: string, state: number): void {
  const path = pendingPath(data, sessionId);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${state}\n`);
  renameSync(tmp, path);
}

export function clearPending(data: string, sessionId: string): void {
  remove(pendingPath(data, sessionId));
}

export function cleanup(data: string, sessionId: string): void {
  remove(logPath(data, sessionId));
  clearPending(data, sessionId);
}

/** Removes logs and markers of sessions that ended without SessionEnd. */
export function prune(data: string, now = Date.now() / 1000, maxAge = MAX_AGE): void {
  for (const sub of ["sessions", "pending"]) {
    const directory = join(data, sub);
    let names: string[];
    try {
      names = readdirSync(directory);
    } catch (error) {
      if (isOsError(error)) continue;
      throw error;
    }
    for (const name of names) {
      const path = join(directory, name);
      try {
        if (now - statSync(path).mtimeMs / 1000 > maxAge) unlinkSync(path);
      } catch (error) {
        if (isOsError(error)) continue;
        throw error;
      }
    }
  }
}

function remove(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if (!isOsError(error, "ENOENT")) throw error;
  }
}
