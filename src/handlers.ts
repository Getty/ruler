// What each hook does, as a pure function of the payload, the environment and a
// clock: the port of the dispatch in lib/ruler/hook.py. It returns what the hook
// has to say instead of printing it; the entry on the SDK codec (B3) turns that
// into stdout. Like hook.py's main(), handle() never throws: any failure is
// "say nothing".
import * as compact from "./compact.js";
import { PyFloat, round3 } from "./compat.js";
import * as core from "./core.js";
import * as log from "./log.js";
import * as restore from "./restore.js";
import { homedir } from "node:os";

// InstructionsLoaded hooks run concurrently with the hook that checks; this is
// how long the check waits for their lines.
export const GRACE = 1.0;
export const STEP = 0.05;

export interface Clock {
  /** Wall time in seconds, as time.time(). */
  now(): number;
  /** Seconds for measuring the wait, as time.monotonic(). */
  monotonic(): number;
  sleep(seconds: number): void;
}

export const systemClock: Clock = {
  now: () => Date.now() / 1000,
  monotonic: () => performance.now() / 1000,
  sleep: (seconds) => Bun.sleepSync(seconds * 1000),
};

export type CheckEvent = "PostToolBatch" | "UserPromptSubmit";

export type Output =
  | { kind: "none" }
  /** PreCompact: plain text Claude Code appends to the compaction instructions. */
  | { kind: "compaction-instructions"; text: string }
  /** hookSpecificOutput.additionalContext for the event that checked. */
  | { kind: "additional-context"; event: CheckEvent; context: string };

export interface Options {
  env: Record<string, string | undefined>;
  /** The event the starter names (hooks.json args), used when the payload names none. */
  event?: string;
  clock?: Clock;
  grace?: number;
  /**
   * Events whose additional-context the caller cannot deliver: a check there that
   * would attach says nothing and keeps the marker for the next check.
   */
  held?: ReadonlySet<string>;
}

const NONE: Output = { kind: "none" };

type Payload = Record<string, unknown>;

interface Context {
  payload: Payload;
  event: string;
  data: string;
  sessionId: string;
  env: Record<string, string | undefined>;
  clock: Clock;
  grace: number;
  held: ReadonlySet<string>;
}

export function handle(payload: unknown, options: Options): Output {
  try {
    return dispatch(payload, options);
  } catch {
    return NONE;
  }
}

function dispatch(payload: unknown, options: Options): Output {
  const data = options.env["CLAUDE_PLUGIN_DATA"];
  if (!data) return NONE;
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return NONE;
  const fields = payload as Payload;
  const named = fields["hook_event_name"];
  const event = core.truthy(named) ? named : options.event;
  const sessionId = fields["session_id"];
  const handler = typeof event === "string" && Object.hasOwn(HANDLERS, event) ? HANDLERS[event] : undefined;
  if (handler === undefined || !log.validId(sessionId)) return NONE;
  // A subagent shares the session id but has a context of its own.
  if (core.truthy(fields["agent_id"])) return NONE;
  return handler({
    payload: fields,
    event: event as string,
    data,
    sessionId,
    env: options.env,
    clock: options.clock ?? systemClock,
    grace: options.grace ?? GRACE,
    held: options.held ?? new Set(),
  });
}

function stamp(clock: Clock): PyFloat {
  return new PyFloat(round3(clock.now()));
}

function instructionsLoaded(c: Context): Output {
  const entry: log.Entry = {
    event: "loaded",
    t: stamp(c.clock),
    file_path: c.payload["file_path"] ?? null,
    load_reason: c.payload["load_reason"] ?? null,
    memory_type: c.payload["memory_type"] ?? null,
  };
  if (core.truthy(c.payload["parent_file_path"])) entry["parent_file_path"] = c.payload["parent_file_path"];
  if (core.truthy(entry["file_path"])) log.append(c.data, c.sessionId, entry);
  return NONE;
}

function preCompact(c: Context): Output {
  try {
    log.append(c.data, c.sessionId, { event: "precompact", t: stamp(c.clock), trigger: c.payload["trigger"] ?? null });
  } catch (error) {
    if (!log.isOsError(error)) throw error;
  }
  const files = coreOf(c);
  const text = compact.output(c.payload["custom_instructions"], files);
  return text ? { kind: "compaction-instructions", text } : NONE;
}

function sessionStart(c: Context): Output {
  const source = c.payload["source"];
  if (source === "startup") {
    log.prune(c.data, c.clock.now());
  } else if (source === "compact") {
    log.append(c.data, c.sessionId, { event: "compact", t: stamp(c.clock) });
    log.setPending(c.data, c.sessionId, 0);
  }
  return NONE;
}

function check(c: Context): Output {
  const state = log.getPending(c.data, c.sessionId);
  if (state === null) return NONE;
  if (state === 0) {
    // Claude Code reports the reloaded files only after the hook that follows the
    // compaction has returned (measured for both events), so the first one only
    // moves the marker.
    log.setPending(c.data, c.sessionId, 1);
    return NONE;
  }
  if (c.held.has(c.event)) {
    // Nothing said here: the marker stays unless there is nothing to attach. Only
    // that is decided, so one read without the grace wait.
    const files = missingFiles(c, 0);
    if (!(files.length && restore.build(files))) log.clearPending(c.data, c.sessionId);
    return NONE;
  }
  const files = missingFiles(c, c.grace);
  log.clearPending(c.data, c.sessionId);
  const context = files.length ? restore.build(files) : "";
  return context ? { kind: "additional-context", event: c.event as CheckEvent, context } : NONE;
}

function sessionEnd(c: Context): Output {
  log.cleanup(c.data, c.sessionId);
  return NONE;
}

function home(env: Record<string, string | undefined>): string {
  // Windows without Git Bash starts hooks with no HOME at all.
  return env["HOME"] || homedir();
}

/** log.read, or null where Python catches OSError and UnicodeError. */
function readLog(c: Context): log.Entry[] | null {
  try {
    return log.read(c.data, c.sessionId);
  } catch (error) {
    if (log.isOsError(error) || error instanceof TypeError) return null;
    throw error;
  }
}

function coreOf(c: Context): string[] {
  return core.of(readLog(c) ?? [], c.payload["cwd"], home(c.env));
}

function missingFiles(c: Context, grace: number): string[] {
  const deadline = c.clock.monotonic() + grace;
  for (;;) {
    const entries = readLog(c);
    if (entries === null) {
      // The check cannot be evaluated: better twice than not at all.
      const cwd = c.payload["cwd"];
      return core.discover(core.truthy(cwd) ? cwd : process.cwd(), home(c.env));
    }
    const files = restore.missing(entries, core.of(entries, c.payload["cwd"], home(c.env)));
    if (files.length === 0 || c.clock.monotonic() >= deadline) return files;
    c.clock.sleep(STEP);
  }
}

const HANDLERS: Record<string, (c: Context) => Output> = {
  InstructionsLoaded: instructionsLoaded,
  PreCompact: preCompact,
  SessionStart: sessionStart,
  PostToolBatch: check,
  UserPromptSubmit: check,
  SessionEnd: sessionEnd,
};
