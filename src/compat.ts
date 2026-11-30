// Python semantics ruler's files and outputs depend on. The log, the marker and
// the paths ruler prints were defined by the Python version (lib/ruler/), and a
// session can switch between the two in the middle (an auto-update), so this
// reproduces what CPython does where JS differs: posixpath, json.dumps with
// ensure_ascii, str.strip and the \s of re, round(x, 3), sorting by code point.
//
// Windows: Python uses ntpath there. This module falls back to node:path.win32
// for join, normpath and dirname, which is close but not ntpath; untested, as no
// Windows runs here (open point, docs/design.md, Offen).
import { win32 } from "node:path";

const WINDOWS = process.platform === "win32";

/** The characters str.isspace() and the \s of a str pattern match (CPython 3.13). */
export const WS = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const WS_SET = new RegExp(`^[${WS}]$`, "u");

function charsTest(chars: string | undefined): (c: string) => boolean {
  return chars === undefined ? (c) => WS_SET.test(c) : (c) => chars.includes(c);
}

/** str.strip(chars). */
export function strip(text: string, chars?: string): string {
  return rstrip(lstrip(text, chars), chars);
}

/** str.lstrip(chars). */
export function lstrip(text: string, chars?: string): string {
  const drop = charsTest(chars);
  let start = 0;
  while (start < text.length && drop(text[start]!)) start++;
  return text.slice(start);
}

/** str.rstrip(chars). */
export function rstrip(text: string, chars?: string): string {
  const drop = charsTest(chars);
  let end = text.length;
  while (end > 0 && drop(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/** Python's order of str: by code point, where JS sorts by UTF-16 unit. */
export function compareCodePoints(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** os.path.join. */
export function join(first: string, ...rest: string[]): string {
  if (WINDOWS) return win32.join(first, ...rest);
  let path = first;
  for (const part of rest) {
    if (part.startsWith("/")) path = part;
    else if (path === "" || path.endsWith("/")) path += part;
    else path += "/" + part;
  }
  return path;
}

/** os.path.normpath. */
export function normpath(path: string): string {
  if (WINDOWS) return win32.normalize(path);
  if (path === "") return ".";
  let initial = path.startsWith("/") ? 1 : 0;
  if (path.startsWith("//") && !path.startsWith("///")) initial = 2;
  const parts: string[] = [];
  for (const comp of path.split("/")) {
    if (comp === "" || comp === ".") continue;
    if (comp !== ".." || (!initial && parts.length === 0) || (parts.length > 0 && parts[parts.length - 1] === "..")) {
      parts.push(comp);
    } else if (parts.length > 0) {
      parts.pop();
    }
  }
  const joined = "/".repeat(initial) + parts.join("/");
  return joined || ".";
}

/** os.path.dirname. */
export function dirname(path: string): string {
  if (WINDOWS) return win32.dirname(path);
  const head = path.slice(0, path.lastIndexOf("/") + 1);
  return head && head !== "/".repeat(head.length) ? head.replace(/\/+$/, "") : head;
}

/** os.path.abspath; a str only, as os.fspath insists. */
export function abspath(path: unknown): string {
  if (typeof path !== "string") throw new TypeError("expected str, not " + typeof path);
  if (WINDOWS) return win32.resolve(path);
  return normpath(path.startsWith("/") ? path : join(process.cwd(), path));
}

/** A number Python holds as a float: json.dumps writes it with a point. */
export class PyFloat {
  constructor(readonly value: number) {}
}

/** round(x, 3) of a float. toFixed rounds the exact binary value correctly, as
 *  Python does, but an exact tie away from zero; Python takes the even digit.
 *  A float is exactly halfway at 3 decimals iff x * 16 is an odd integer
 *  (fraction k/16, k odd); x * 16 is exact. */
export function round3(x: number): number {
  const away = x.toFixed(3);
  if (!Number.isInteger(x * 16) || Math.abs(x * 16) % 2 !== 1) return Number(away);
  const toward = x.toFixed(4).slice(0, -1); // exact, ends in 5: cut it
  return Number(Number(toward.at(-1)) % 2 === 0 ? toward : away);
}

function floatRepr(x: number): string {
  // repr(float) and Number#toString agree on the digits; Python keeps ".0" on
  // whole numbers. Both use exponents beyond the range a time stamp reaches.
  const text = String(x);
  return Number.isInteger(x) && !/[eE]/.test(text) ? text + ".0" : text;
}

function quote(text: string): string {
  let out = '"';
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const ch = text[i]!;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    else if (c >= 0x20 && c <= 0x7e) out += ch;
    else out += "\\u" + c.toString(16).padStart(4, "0");
  }
  return out + '"';
}

/** json.dumps(value, separators=(",", ":")): ASCII only, keys in insertion
 *  order. A JS number is written as JS writes it, which is Python's int or
 *  float repr except for whole floats; those ruler writes are PyFloat. */
export function dumps(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof PyFloat) return floatRepr(value.value);
  if (typeof value === "string") return quote(value);
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return "[" + value.map(dumps).join(",") + "]";
  if (typeof value === "object") {
    return "{" + Object.entries(value).map(([k, v]) => quote(k) + ":" + dumps(v)).join(",") + "}";
  }
  throw new TypeError("not JSON serializable: " + typeof value);
}

/** Python's text mode: universal newlines. */
export function newlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}
