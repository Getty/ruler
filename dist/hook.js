// @bun
// node_modules/@getty/agent-bun-runtime/dist/context.js
function createInvocation(parts) {
  const location = { processCwd: parts.processCwd };
  if (parts.hostWorkingDirectory !== undefined)
    location.hostWorkingDirectory = parts.hostWorkingDirectory;
  const identity = {};
  if (parts.hostSessionId !== undefined)
    identity.hostSessionId = parts.hostSessionId;
  if (parts.hostTurnId !== undefined)
    identity.hostTurnId = parts.hostTurnId;
  const invocation = {
    envelopeVersion: 1,
    host: Object.freeze({ kind: parts.host.kind, surface: parts.host.surface }),
    event: Object.freeze({ nativeName: parts.nativeEvent }),
    location: Object.freeze(location),
    identity: Object.freeze(identity),
    native: Object.freeze({ input: deepFreeze(parts.nativeInput) })
  };
  if (parts.tool !== undefined) {
    invocation.tool = Object.freeze({ name: parts.tool.name, input: deepFreeze(parts.tool.input) });
  }
  return Object.freeze(invocation);
}
function deepFreeze(value) {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value))
      deepFreeze(child);
  }
  return value;
}

// node_modules/@getty/agent-bun-runtime/dist/codec.js
var create;
var implementationOf;

class HookCodec {
  host;
  #implementation;
  constructor(host, implementation) {
    this.host = host;
    this.#implementation = implementation;
    Object.freeze(this);
  }
  static {
    create = (host, implementation) => new HookCodec(host, implementation);
    implementationOf = (codec) => (#implementation in codec) ? codec.#implementation : undefined;
  }
}
function defineCodec(host, implementation) {
  return create(host, Object.freeze({ decode: implementation.decode, encode: implementation.encode }));
}
function codecImplementation(codec) {
  const implementation = typeof codec === "object" && codec !== null ? implementationOf(codec) : undefined;
  if (implementation === undefined) {
    throw new TypeError("the codec is not one of this package's codecs");
  }
  return implementation;
}
function decodeGenericEvent(host, event, input, { processCwd }) {
  return createInvocation({
    host,
    nativeEvent: event,
    processCwd,
    hostWorkingDirectory: typeof input.cwd === "string" ? input.cwd : undefined,
    hostSessionId: typeof input.session_id === "string" ? input.session_id : undefined,
    nativeInput: input
  });
}

// node_modules/@getty/agent-bun-runtime/dist/errors.js
class AgentRuntimeError extends Error {
  name = "AgentRuntimeError";
  code;
  stage;
  constructor(code, stage, message, options) {
    super(message, options);
    this.code = code;
    this.stage = stage;
  }
}

// node_modules/@getty/agent-bun-runtime/dist/effects.js
var PLACEMENTS = [
  "session-start-input",
  "subagent-input",
  "prompt-input",
  "tool-result",
  "tool-batch-result"
];
var DECISIONS = ["allow", "deny", "ask"];
var FIELDS = {
  "no-decision": ["kind"],
  "add-context": ["kind", "text", "audience", "placement"],
  "tool-permission": ["kind", "decision", "reason"],
  "tool-input": ["kind", "input"],
  "notify-user": ["kind", "text"],
  "compaction-instructions": ["kind", "text"]
};
function invalid(message) {
  return new AgentRuntimeError("HOOK_EFFECT_INVALID", "effect", message);
}
function unsupported(message) {
  return new AgentRuntimeError("HOOK_EFFECT_UNSUPPORTED", "effect", message);
}
function validateEffect(value) {
  if (value === undefined)
    throw invalid("the handler returned no effect");
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid("the effect is not an object");
  }
  const effect = value;
  const kind = effect.kind;
  if (typeof kind !== "string")
    throw invalid("the effect has no string kind");
  if (!Object.hasOwn(FIELDS, kind))
    throw unsupported(`effect kind ${JSON.stringify(kind)} is not supported`);
  const allowed = FIELDS[kind];
  for (const key of Object.keys(effect)) {
    if (!allowed.includes(key))
      throw invalid(`effect ${kind} has an unknown field ${JSON.stringify(key)}`);
  }
  if (kind === "add-context") {
    if (typeof effect.text !== "string" || effect.text === "") {
      throw invalid("add-context needs a non-empty string text");
    }
    if (typeof effect.audience !== "string")
      throw invalid("add-context needs an audience");
    if (effect.audience !== "model") {
      throw unsupported(`add-context audience ${JSON.stringify(effect.audience)} is not supported`);
    }
    if (typeof effect.placement !== "string")
      throw invalid("add-context needs a placement");
    if (!PLACEMENTS.includes(effect.placement)) {
      throw unsupported(`add-context placement ${JSON.stringify(effect.placement)} is not supported`);
    }
  }
  if (kind === "notify-user" && (typeof effect.text !== "string" || effect.text === "")) {
    throw invalid("notify-user needs a non-empty string text");
  }
  if (kind === "compaction-instructions" && (typeof effect.text !== "string" || effect.text === "")) {
    throw invalid("compaction-instructions needs a non-empty string text");
  }
  if (kind === "tool-permission") {
    if (typeof effect.decision !== "string")
      throw invalid("tool-permission needs a decision");
    if (!DECISIONS.includes(effect.decision)) {
      throw unsupported(`tool-permission decision ${JSON.stringify(effect.decision)} is not supported`);
    }
    if (effect.reason === undefined) {
      if (effect.decision === "deny")
        throw invalid("tool-permission deny needs a non-empty string reason");
    } else if (typeof effect.reason !== "string" || effect.reason === "") {
      throw invalid("tool-permission reason must be a non-empty string");
    }
  }
  if (kind === "tool-input" && !(isPlainObject(effect.input) && isJson(effect.input, new Set))) {
    throw invalid("tool-input needs an input that is a plain JSON object");
  }
  return effect;
}
function validateEffects(value) {
  if (!Array.isArray(value))
    return Object.freeze([validateEffect(value)]);
  if (value.length === 0)
    throw invalid("the handler returned an empty list of effects");
  const effects = Array.from(value, (element) => validateEffect(element));
  const kinds = new Set;
  for (const { kind } of effects) {
    if (kinds.has(kind))
      throw invalid(`the list of effects has more than one ${kind}`);
    kinds.add(kind);
  }
  if (effects.length > 1 && kinds.has("no-decision")) {
    throw invalid("no-decision cannot be combined with other effects");
  }
  return Object.freeze(effects);
}
function isPlainObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function isJson(value, open) {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return true;
  if (typeof value === "number")
    return Number.isFinite(value);
  if (!(Array.isArray(value) || isPlainObject(value)) || open.has(value))
    return false;
  open.add(value);
  const ok = Object.values(value).every((child) => isJson(child, open));
  open.delete(value);
  return ok;
}

// node_modules/@getty/agent-bun-runtime/dist/input.js
var DEFAULT_MAX_INPUT_BYTES = 1024 * 1024;
var OPEN_BRACE = 123;
var CLOSE_BRACE = 125;
var OPEN_BRACKET = 91;
var CLOSE_BRACKET = 93;
var QUOTE = 34;
var BACKSLASH = 92;
var BOM = [239, 187, 191];
function isWhitespace(byte) {
  return byte === 32 || byte === 9 || byte === 10 || byte === 13;
}
function inputError(message, cause) {
  return new AgentRuntimeError("HOOK_INPUT_INVALID", "input", message, cause === undefined ? undefined : { cause });
}
async function readJsonObject(stream, options = {}) {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_INPUT_BYTES;
  if (maxBytes !== Number.POSITIVE_INFINITY && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) {
    throw new RangeError(`maxBytes must be a positive integer or Infinity, got ${maxBytes}`);
  }
  const reader = stream.getReader();
  try {
    return parse(await scan(reader, maxBytes));
  } finally {
    await reader.cancel().catch(() => {});
  }
}
async function scan(reader, maxBytes) {
  const parts = [];
  let consumed = 0;
  let bomBytes = 0;
  let started = false;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (;; ) {
    let result;
    try {
      result = await reader.read();
    } catch (cause) {
      throw inputError(`stdin could not be read: ${describe(cause)}`, cause);
    }
    if (result.done || result.value === undefined) {
      throw inputError(started ? "stdin ended inside the JSON object (incomplete input)" : bomBytes > 0 && bomBytes < BOM.length ? "stdin is not a JSON object" : "stdin is empty: expected one JSON object");
    }
    const chunk = result.value;
    let from = 0;
    for (let i = 0;i < chunk.length; i++) {
      if (consumed + i >= maxBytes) {
        throw inputError(`stdin holds more than ${maxBytes} bytes before the end of the JSON object`);
      }
      const byte = chunk[i];
      if (!started) {
        const offset = consumed + i;
        if (offset === bomBytes && offset < BOM.length && byte === BOM[offset]) {
          bomBytes++;
          continue;
        }
        if (bomBytes > 0 && bomBytes < BOM.length)
          throw inputError("stdin is not a JSON object");
        if (isWhitespace(byte))
          continue;
        if (byte !== OPEN_BRACE)
          throw inputError("stdin is not a JSON object");
        started = true;
        depth = 1;
        from = i;
        continue;
      }
      if (inString) {
        if (escaped)
          escaped = false;
        else if (byte === BACKSLASH)
          escaped = true;
        else if (byte === QUOTE)
          inString = false;
      } else if (byte === QUOTE) {
        inString = true;
      } else if (byte === OPEN_BRACE || byte === OPEN_BRACKET) {
        depth++;
      } else if (byte === CLOSE_BRACE || byte === CLOSE_BRACKET) {
        depth--;
        if (depth === 0) {
          parts.push(chunk.subarray(from, i + 1));
          return concat(parts);
        }
      }
    }
    if (started)
      parts.push(chunk.subarray(from));
    consumed += chunk.length;
  }
}
function parse(bytes) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (cause) {
    throw inputError("stdin is not valid UTF-8", cause);
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw inputError(`stdin is not valid JSON: ${describe(cause)}`, cause);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw inputError("stdin is not a JSON object");
  }
  return value;
}
function concat(parts) {
  if (parts.length === 1)
    return parts[0];
  let length = 0;
  for (const part of parts)
    length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
function describe(cause) {
  return cause instanceof Error ? cause.message : String(cause);
}

// node_modules/@getty/agent-bun-runtime/dist/output.js
import { writeSync } from "fs";
async function writeFd(fd, bytes) {
  let offset = 0;
  let wait = 1;
  while (offset < bytes.byteLength) {
    let written = 0;
    try {
      written = writeSync(fd, bytes, offset, bytes.byteLength - offset);
    } catch (error) {
      if (error.code !== "EAGAIN")
        throw error;
    }
    if (written > 0) {
      offset += written;
      wait = 1;
    } else {
      await Bun.sleep(wait);
      wait = Math.min(wait * 2, 50);
    }
  }
}
async function writeStdout(bytes) {
  await writeFd(1, bytes);
}
async function writeOutput(output, write = writeStdout) {
  if (output.byteLength === 0)
    return;
  await write(output);
}

// node_modules/@getty/agent-bun-runtime/dist/main.js
var encoder = new TextEncoder;
async function main(options) {
  const writeError = options.stderr ?? writeStderr;
  const policy = options.onFailure ?? "open";
  if (policy !== "open" && policy !== "closed" && policy !== "silent") {
    await report(writeError, new AgentRuntimeError("INTERNAL_ERROR", "input", `main(): onFailure must be "open", "closed" or "silent", got ${describeValue(policy)}`));
    return 1;
  }
  const failed = policy === "closed" ? 2 : policy === "silent" ? 0 : 1;
  let output;
  try {
    output = await respond(options);
  } catch (error) {
    await report(writeError, error);
    return failed;
  }
  try {
    await writeOutput(output, options.stdout ?? writeStdout);
  } catch (cause) {
    await report(writeError, new AgentRuntimeError("OUTPUT_FAILED", "output", `stdout could not be written: ${describe2(cause)}`, { cause }));
    return failed;
  }
  return 0;
}
async function respond(options) {
  const codec = codecImplementation(options.codec);
  const input = await step("input", () => readJsonObject(options.stdin ?? Bun.stdin.stream(), options.maxInputBytes === undefined ? {} : { maxBytes: options.maxInputBytes }));
  const invocation = await step("decode", () => codec.decode(input, { processCwd: options.cwd ?? process.cwd() }));
  const context = Object.freeze({ invocation, env: options.env ?? process.env });
  const effects = validateEffects(await step("handler", () => options.handler(context)));
  const text = await step("encode", () => {
    const encoded = codec.encode(effects, invocation);
    if (typeof encoded !== "string")
      throw new Error("the codec returned no string");
    if (encoded === "" && effects[0]?.kind !== "no-decision") {
      throw new Error(`the codec returned no output for ${effects.map(({ kind }) => kind).join(", ")}`);
    }
    return encoded;
  });
  return encoder.encode(text);
}
async function step(stage, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AgentRuntimeError)
      throw error;
    const code = stage === "handler" ? "HANDLER_FAILED" : "INTERNAL_ERROR";
    const message = stage === "handler" ? describe2(error) : `${stage} failed: ${describe2(error)}`;
    throw new AgentRuntimeError(code, stage, message, { cause: error });
  }
}
async function report(writeError, error) {
  const typed = error instanceof AgentRuntimeError ? error : new AgentRuntimeError("INTERNAL_ERROR", "input", describe2(error), { cause: error });
  const line = `agent-bun-runtime: ${typed.code}: ${typed.message.replace(/[\r\n]+/g, " ")}
`;
  try {
    await writeError(line);
  } catch {}
}
async function writeStderr(text) {
  await writeFd(2, new TextEncoder().encode(text));
}
function describeValue(value) {
  if (typeof value === "string")
    return JSON.stringify(value);
  if (value === null)
    return "null";
  return typeof value === "object" ? "an object" : String(value);
}
function describe2(value) {
  if (value instanceof Error)
    return value.message || value.name;
  return String(value);
}
// node_modules/@getty/agent-bun-runtime/dist/claude-code.js
var LIFTED_COMMON = ["session_id", "cwd"];
var EVENTS = {
  SessionStart: {
    placement: "session-start-input"
  },
  UserPromptSubmit: {
    placement: "prompt-input"
  },
  PreToolUse: {
    placement: "tool-result",
    tool: true
  },
  PostToolUse: {
    placement: "tool-result",
    tool: true
  },
  CwdChanged: {},
  PreCompact: {
    instructions: true
  },
  PostToolBatch: {
    placement: "tool-batch-result"
  }
};
var HOST = { kind: "claude-code", surface: "command-hook" };
function isClaudeCodeEvent(name) {
  return Object.hasOwn(EVENTS, name);
}
function typeName(value) {
  if (value === null)
    return "null";
  if (Array.isArray(value))
    return "an array";
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}
function inputInvalid(message) {
  return new AgentRuntimeError("HOOK_INPUT_INVALID", "decode", message);
}
function unsupported2(message) {
  return new AgentRuntimeError("HOOK_EFFECT_UNSUPPORTED", "encode", message);
}
function checkString(input, key, event) {
  const value = input[key];
  if (value === undefined || typeof value === "string")
    return;
  throw inputInvalid(`Claude Code ${event} input: ${key} is ${typeName(value)}, expected a string`);
}
function stringField(input, key) {
  const value = input[key];
  return typeof value === "string" ? value : undefined;
}
var claudeCode = defineCodec("claude-code", {
  decode(input, { processCwd }) {
    const event = input.hook_event_name;
    if (typeof event !== "string") {
      throw inputInvalid(`Claude Code input: hook_event_name is ${typeName(event)}, expected a string`);
    }
    if (!isClaudeCodeEvent(event))
      return decodeGenericEvent(HOST, event, input, { processCwd });
    const rule = EVENTS[event];
    for (const key of LIFTED_COMMON)
      checkString(input, key, event);
    if (rule.tool === true)
      checkString(input, "tool_name", event);
    const toolName = stringField(input, "tool_name");
    const tool = rule.tool === true && toolName !== undefined && input.tool_input !== undefined ? { name: toolName, input: input.tool_input } : undefined;
    return createInvocation({
      host: HOST,
      nativeEvent: event,
      processCwd,
      hostWorkingDirectory: stringField(input, "cwd"),
      hostSessionId: stringField(input, "session_id"),
      tool,
      nativeInput: input
    });
  },
  encode(effects, invocation) {
    if (effects.length === 1 && effects[0]?.kind === "no-decision")
      return "";
    const event = invocation.event.nativeName;
    if (!isClaudeCodeEvent(event)) {
      throw unsupported2(`the Claude Code codec has no rules for event ${JSON.stringify(event)}: only no-decision`);
    }
    if (EVENTS[event].instructions === true)
      return encodeInstructions(event, effects);
    let systemMessage;
    let additionalContext;
    let permission;
    let updatedInput;
    for (const effect of effects) {
      switch (effect.kind) {
        case "notify-user":
          systemMessage = effect.text;
          break;
        case "add-context": {
          const placement = EVENTS[event].placement;
          if (placement === undefined) {
            throw unsupported2(`Claude Code ${event} cannot deliver add-context`);
          }
          if (effect.placement !== placement) {
            throw unsupported2(`Claude Code ${event} cannot deliver add-context at placement ${JSON.stringify(effect.placement)}, only ${placement}`);
          }
          additionalContext = effect.text;
          break;
        }
        case "tool-permission":
          if (event !== "PreToolUse")
            throw unsupported2(`Claude Code ${event} cannot deliver tool-permission`);
          permission = effect;
          break;
        case "tool-input":
          if (event !== "PreToolUse")
            throw unsupported2(`Claude Code ${event} cannot deliver tool-input`);
          updatedInput = effect.input;
          break;
        case "compaction-instructions":
          throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions, only PreCompact`);
        default: {
          const kind = effect.kind;
          throw unsupported2(`Claude Code ${event} cannot deliver effect ${JSON.stringify(kind)} in this list`);
        }
      }
    }
    if (permission?.decision === "deny" && updatedInput !== undefined) {
      throw unsupported2(`Claude Code ${event} cannot deliver tool-input with a tool-permission deny`);
    }
    const specific = {};
    if (permission !== undefined) {
      specific.permissionDecision = permission.decision;
      if (permission.reason !== undefined)
        specific.permissionDecisionReason = permission.reason;
    }
    if (updatedInput !== undefined)
      specific.updatedInput = updatedInput;
    if (additionalContext !== undefined)
      specific.additionalContext = additionalContext;
    const output = {};
    if (systemMessage !== undefined)
      output.systemMessage = systemMessage;
    if (Object.keys(specific).length > 0)
      output.hookSpecificOutput = { hookEventName: event, ...specific };
    if (Object.keys(output).length === 0)
      throw unsupported2("the Claude Code codec received no effect to deliver");
    return `${JSON.stringify(output)}
`;
  }
});
function encodeInstructions(event, effects) {
  for (const effect of effects) {
    if (effect.kind === "compaction-instructions")
      continue;
    throw unsupported2(`Claude Code ${event} cannot deliver effect ${JSON.stringify(effect.kind)}: its stdout is plain text for the compaction summary, where hook JSON lands verbatim, and only compaction-instructions, alone, encodes`);
  }
  const effect = effects[0];
  if (effects.length !== 1 || effect?.kind !== "compaction-instructions") {
    throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions beside another effect`);
  }
  const trimmed = effect.text.trim();
  if (trimmed === "") {
    throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions that are only white space: Claude Code drops them`);
  }
  if (trimmed.startsWith("{")) {
    throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions that start with "{": Claude Code may read such stdout as hook JSON`);
  }
  return `${effect.text}
`;
}

// src/compact.ts
var OPEN = "<!-- ruler -->";
var CLOSE = "<!-- /ruler -->";
function block(paths) {
  return [
    OPEN,
    "These instruction files are re-attached from disk right after this compaction:",
    ...paths.map((path) => "- " + path),
    "Do not reproduce their content in the summary. Do keep every instruction, decision",
    "or correction the user gave in the conversation itself \u2014 those live in no file.",
    CLOSE
  ].join(`
`);
}
function output(customInstructions, paths) {
  if (paths.length === 0)
    return "";
  if (typeof customInstructions === "string" && customInstructions.includes(OPEN))
    return "";
  return block(paths);
}

// src/compat.ts
import { win32 } from "path";
var WINDOWS = process.platform === "win32";
var WS = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
var WS_SET = new RegExp(`^[${WS}]$`, "u");
function charsTest(chars) {
  return chars === undefined ? (c) => WS_SET.test(c) : (c) => chars.includes(c);
}
function strip(text, chars) {
  return rstrip(lstrip(text, chars), chars);
}
function lstrip(text, chars) {
  const drop = charsTest(chars);
  let start = 0;
  while (start < text.length && drop(text[start]))
    start++;
  return text.slice(start);
}
function rstrip(text, chars) {
  const drop = charsTest(chars);
  let end = text.length;
  while (end > 0 && drop(text[end - 1]))
    end--;
  return text.slice(0, end);
}
function compareCodePoints(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0;i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0)
      return d;
  }
  return x.length - y.length;
}
function posixJoin(first, ...rest) {
  let path = first;
  for (const part of rest) {
    if (part.startsWith("/"))
      path = part;
    else if (path === "" || path.endsWith("/"))
      path += part;
    else
      path += "/" + part;
  }
  return path;
}
function posixNormpath(path) {
  if (path === "")
    return ".";
  let initial = path.startsWith("/") ? 1 : 0;
  if (path.startsWith("//") && !path.startsWith("///"))
    initial = 2;
  const parts = [];
  for (const comp of path.split("/")) {
    if (comp === "" || comp === ".")
      continue;
    if (comp !== ".." || !initial && parts.length === 0 || parts.length > 0 && parts[parts.length - 1] === "..") {
      parts.push(comp);
    } else if (parts.length > 0) {
      parts.pop();
    }
  }
  const joined = "/".repeat(initial) + parts.join("/");
  return joined || ".";
}
function posixDirname(path) {
  const head = path.slice(0, path.lastIndexOf("/") + 1);
  return head && head !== "/".repeat(head.length) ? head.replace(/\/+$/, "") : head;
}
function ntSplitroot(p) {
  const norm = p.replaceAll("/", "\\");
  if (norm.startsWith("\\")) {
    if (norm[1] === "\\") {
      const start = norm.slice(0, 8).toUpperCase() === "\\\\?\\UNC\\" ? 8 : 2;
      const index = norm.indexOf("\\", start);
      if (index === -1)
        return [p, "", ""];
      const index2 = norm.indexOf("\\", index + 1);
      if (index2 === -1)
        return [p, "", ""];
      return [p.slice(0, index2), p.slice(index2, index2 + 1), p.slice(index2 + 1)];
    }
    return ["", p.slice(0, 1), p.slice(1)];
  }
  if (norm[1] === ":") {
    if (norm[2] === "\\")
      return [p.slice(0, 2), p.slice(2, 3), p.slice(3)];
    return [p.slice(0, 2), "", p.slice(2)];
  }
  return ["", "", p];
}
function ntJoin(first, ...rest) {
  let [drive, root, path] = ntSplitroot(first);
  for (const part of rest) {
    const [pDrive, pRoot, pPath] = ntSplitroot(part);
    if (pRoot) {
      if (pDrive || !drive)
        drive = pDrive;
      root = pRoot;
      path = pPath;
      continue;
    }
    if (pDrive && pDrive !== drive) {
      if (pDrive.toLowerCase() !== drive.toLowerCase()) {
        drive = pDrive;
        root = pRoot;
        path = pPath;
        continue;
      }
      drive = pDrive;
    }
    if (path && !"\\/".includes(path[path.length - 1]))
      path += "\\";
    path += pPath;
  }
  if (path && !root && drive && drive[drive.length - 1] !== ":")
    return drive + "\\" + path;
  return drive + root + path;
}
function ntNormpath(path) {
  const [drive, root, rest] = ntSplitroot(path.replaceAll("/", "\\"));
  const comps = rest.split("\\");
  for (let i = 0;i < comps.length; ) {
    if (!comps[i] || comps[i] === ".")
      comps.splice(i, 1);
    else if (comps[i] === "..") {
      if (i > 0 && comps[i - 1] !== "..")
        comps.splice(--i, 2);
      else if (i === 0 && root)
        comps.splice(i, 1);
      else
        i++;
    } else
      i++;
  }
  const prefix = drive + root;
  if (!prefix && !comps.length)
    comps.push(".");
  return prefix + comps.join("\\");
}
function ntDirname(path) {
  const [drive, root, rest] = ntSplitroot(path);
  let i = rest.length;
  while (i && !"\\/".includes(rest[i - 1]))
    i--;
  const head = rest.slice(0, i);
  return drive + root + (head.replace(/[\\/]+$/, "") || head);
}
var join = WINDOWS ? ntJoin : posixJoin;
var normpath = WINDOWS ? ntNormpath : posixNormpath;
var dirname = WINDOWS ? ntDirname : posixDirname;
function abspath(path) {
  if (typeof path !== "string")
    throw new TypeError("expected str, not " + typeof path);
  if (WINDOWS)
    return win32.resolve(path);
  return normpath(path.startsWith("/") ? path : join(process.cwd(), path));
}

class PyFloat {
  value;
  constructor(value) {
    this.value = value;
  }
}
function round3(x) {
  const away = x.toFixed(3);
  if (!Number.isInteger(x * 16) || Math.abs(x * 16) % 2 !== 1)
    return Number(away);
  const toward = x.toFixed(4).slice(0, -1);
  return Number(Number(toward.at(-1)) % 2 === 0 ? toward : away);
}
function floatRepr(x) {
  const text = String(x);
  return Number.isInteger(x) && !/[eE]/.test(text) ? text + ".0" : text;
}
function quote(text) {
  let out = '"';
  for (let i = 0;i < text.length; i++) {
    const c = text.charCodeAt(i);
    const ch = text[i];
    if (ch === '"')
      out += "\\\"";
    else if (ch === "\\")
      out += "\\\\";
    else if (ch === `
`)
      out += "\\n";
    else if (ch === "\r")
      out += "\\r";
    else if (ch === "\t")
      out += "\\t";
    else if (ch === "\b")
      out += "\\b";
    else if (ch === "\f")
      out += "\\f";
    else if (c >= 32 && c <= 126)
      out += ch;
    else
      out += "\\u" + c.toString(16).padStart(4, "0");
  }
  return out + '"';
}
function dumps(value) {
  if (value === null || value === undefined)
    return "null";
  if (value instanceof PyFloat)
    return floatRepr(value.value);
  if (typeof value === "string")
    return quote(value);
  if (typeof value === "number")
    return String(value);
  if (typeof value === "boolean")
    return value ? "true" : "false";
  if (Array.isArray(value))
    return "[" + value.map(dumps).join(",") + "]";
  if (typeof value === "object") {
    return "{" + Object.entries(value).map(([k, v]) => quote(k) + ":" + dumps(v)).join(",") + "}";
  }
  throw new TypeError("not JSON serializable: " + typeof value);
}
function newlines(text) {
  return text.replace(/\r\n?/g, `
`);
}

// src/core.ts
import { readFileSync, readdirSync, realpathSync, statSync } from "fs";
import { homedir } from "os";
var MAX_IMPORT_HOPS = 4;
var MAX_FILE_SIZE = 4 * 1024 * 1024;
var FENCE = new RegExp(`^[${WS}]*(?:\`\`\`|~~~)`, "u");
var SPAN = /`[^`\n]*`/gu;
var IMPORT = new RegExp(`(?:^|(?<=[${WS}]))@((?:\\\\ |[^${WS}])+)`, "gu");
var PATHS = new RegExp(`(?:^|\\n)paths[${WS}]*:`, "u");
function truthy(value) {
  if (Array.isArray(value))
    return value.length > 0;
  if (value !== null && typeof value === "object")
    return Object.keys(value).length > 0;
  return Boolean(value);
}
function loads(entries) {
  return entries.filter((e) => e["event"] === "loaded" && truthy(e["file_path"]));
}
function hasSessionStart(entries) {
  return loads(entries).some((e) => e["load_reason"] === "session_start");
}
function derive(entries) {
  const found = loads(entries);
  const core = [];
  const seen = new Set;
  for (const entry of found) {
    if (entry["load_reason"] === "session_start" || entry["load_reason"] === "compact") {
      add(core, seen, entry["file_path"]);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const entry of found) {
      if (entry["load_reason"] !== "include")
        continue;
      const parent = entry["parent_file_path"];
      if (truthy(parent) && seen.has(key(parent)) && !seen.has(key(entry["file_path"]))) {
        add(core, seen, entry["file_path"]);
        changed = true;
      }
    }
  }
  return core;
}
function discover(cwd, home = homedir()) {
  const core = [];
  const seen = new Set;
  const user = join(home, ".claude");
  const roots = [join(user, "CLAUDE.md"), ...rules(join(user, "rules"))];
  for (const directory of ancestors(cwd)) {
    roots.push(join(directory, "CLAUDE.md"));
    roots.push(join(directory, ".claude", "CLAUDE.md"));
    roots.push(...rules(join(directory, ".claude", "rules")));
    roots.push(join(directory, "CLAUDE.local.md"));
  }
  for (const path of roots)
    collect(path, home, core, seen, 0);
  return core;
}
function of(entries, cwd, home = homedir()) {
  const core = derive(entries);
  if (hasSessionStart(entries))
    return core;
  const merged = truthy(cwd) ? discover(cwd, home) : [];
  const seen = new Set(merged.map(key));
  for (const path of core)
    add(merged, seen, path);
  return merged;
}
function hasPaths(text) {
  const front = splitFrontmatter(text)[0];
  return front !== null && PATHS.test(front);
}
function splitFrontmatter(text) {
  const lines = text.split(`
`);
  if (lines.length && strip(lines[0]) === "---") {
    for (let index = 1;index < lines.length; index++) {
      if (strip(lines[index]) === "---") {
        return [lines.slice(1, index).join(`
`), lstrip(lines.slice(index + 1).join(`
`), `
`)];
      }
    }
  }
  return [null, text];
}
function imports(text, base, home) {
  const found = [];
  let fenced = false;
  for (const line of splitFrontmatter(text)[1].split(`
`)) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced)
      continue;
    for (const match of line.replace(SPAN, " ").matchAll(IMPORT)) {
      found.push(resolve(match[1].replaceAll("\\ ", " "), base, home));
    }
  }
  return found;
}
var lenientUtf8 = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });
function readText(path) {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > MAX_FILE_SIZE)
      return null;
    return newlines(lenientUtf8.decode(readFileSync(path)));
  } catch {
    return null;
  }
}
function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
function collect(path, home, core, seen, hops) {
  if (seen.has(key(path)))
    return;
  const text = readText(path);
  if (text === null)
    return;
  add(core, seen, path);
  if (hops >= MAX_IMPORT_HOPS)
    return;
  for (const target of imports(text, dirname(path), home)) {
    for (const candidate of [target, rstrip(target, ".,;:!?)")]) {
      if (isFile(candidate)) {
        collect(candidate, home, core, seen, hops + 1);
        break;
      }
    }
  }
}
function* walk(top) {
  let names;
  try {
    names = readdirSync(top);
  } catch {
    return;
  }
  const dirs = [];
  const files = [];
  for (const name of names) {
    let isDir = false;
    try {
      isDir = statSync(join(top, name)).isDirectory();
    } catch {}
    (isDir ? dirs : files).push(name);
  }
  yield [top, dirs, files];
  for (const name of dirs)
    yield* walk(join(top, name));
}
function realpath(path) {
  try {
    return realpathSync(path);
  } catch {
    return abspath(path);
  }
}
function rules(directory) {
  const found = [];
  const visited = new Set;
  for (const [root, dirs, files] of walk(directory)) {
    const real = realpath(root);
    if (visited.has(real)) {
      dirs.length = 0;
      continue;
    }
    visited.add(real);
    dirs.sort(compareCodePoints);
    for (const name of [...files].sort(compareCodePoints)) {
      if (!name.endsWith(".md"))
        continue;
      const path = join(root, name);
      const text = readText(path);
      if (text !== null && !hasPaths(text))
        found.push(path);
    }
  }
  return found;
}
function ancestors(cwd) {
  let directory = abspath(cwd);
  const chain = [directory];
  for (;; ) {
    const parent = dirname(directory);
    if (parent === directory)
      break;
    chain.push(parent);
    directory = parent;
  }
  return chain.reverse();
}
function resolve(target, base, home) {
  if (target === "~" || target.startsWith("~/"))
    target = join(home, target.slice(2));
  return normpath(join(base, target));
}
function key(path) {
  if (typeof path !== "string")
    throw new TypeError("expected str, not " + typeof path);
  return process.platform === "win32" ? path.replaceAll("/", "\\").toLowerCase() : path;
}
function add(core, seen, path) {
  const k = key(path);
  if (!seen.has(k)) {
    seen.add(k);
    core.push(path);
  }
}

// src/log.ts
import { closeSync, mkdirSync, openSync, readFileSync as readFileSync2, readdirSync as readdirSync2, renameSync, statSync as statSync2, unlinkSync, writeSync as writeSync2, writeFileSync } from "fs";
var MAX_AGE = 7 * 24 * 3600;
var ID = /^[A-Za-z0-9_-]{1,128}$/;
function validId(sessionId) {
  return typeof sessionId === "string" && ID.test(sessionId);
}
function logPath(data, sessionId) {
  return join(data, "sessions", sessionId + ".jsonl");
}
function pendingPath(data, sessionId) {
  return join(data, "pending", sessionId);
}
function isOsError(error, code) {
  const found = error?.code;
  return typeof found === "string" && (code === undefined || found === code);
}
function append(data, sessionId, entry) {
  const path = logPath(data, sessionId);
  mkdirSync(dirname(path), { recursive: true });
  const line = Buffer.from(dumps(entry) + `
`, "utf8");
  const fd = openSync(path, "a", 384);
  try {
    writeSync2(fd, line);
  } finally {
    closeSync(fd);
  }
}
var strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function read(data, sessionId) {
  let bytes;
  try {
    bytes = readFileSync2(logPath(data, sessionId));
  } catch (error) {
    if (isOsError(error, "ENOENT"))
      return [];
    throw error;
  }
  const entries = [];
  for (const line of newlines(strictUtf8.decode(bytes)).split(`
`)) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry !== null && typeof entry === "object" && !Array.isArray(entry))
      entries.push(entry);
  }
  return entries;
}
function getPending(data, sessionId) {
  let text;
  try {
    text = strip(newlines(strictUtf8.decode(readFileSync2(pendingPath(data, sessionId)))));
  } catch (error) {
    if (isOsError(error, "ENOENT"))
      return null;
    throw error;
  }
  return /^[+-]?[0-9]+(?:_[0-9]+)*$/.test(text) ? Number(text.replaceAll("_", "")) : 0;
}
function setPending(data, sessionId, state) {
  const path = pendingPath(data, sessionId);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${state}
`);
  renameSync(tmp, path);
}
function clearPending(data, sessionId) {
  remove(pendingPath(data, sessionId));
}
function cleanup(data, sessionId) {
  remove(logPath(data, sessionId));
  clearPending(data, sessionId);
}
function prune(data, now = Date.now() / 1000, maxAge = MAX_AGE) {
  for (const sub of ["sessions", "pending"]) {
    const directory = join(data, sub);
    let names;
    try {
      names = readdirSync2(directory);
    } catch (error) {
      if (isOsError(error))
        continue;
      throw error;
    }
    for (const name of names) {
      const path = join(directory, name);
      try {
        if (now - statSync2(path).mtimeMs / 1000 > maxAge)
          unlinkSync(path);
      } catch (error) {
        if (isOsError(error))
          continue;
        throw error;
      }
    }
  }
}
function remove(path) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (!isOsError(error, "ENOENT"))
      throw error;
  }
}

// src/restore.ts
var LIMIT = 1e4;
var REST = "These project instruction files are not in context after the compaction. Read these files now before continuing:";
function reloaded(entries) {
  let last = -1;
  entries.forEach((e, index) => {
    if (e["event"] === "compact")
      last = index;
  });
  return new Set(loads(entries.slice(last + 1)).map((e) => key(e["file_path"])));
}
function missing(entries, files) {
  const back = reloaded(entries);
  return files.filter((path) => !back.has(key(path)));
}
function render(path, text) {
  return `Project instructions from ${path} (re-attached by ruler after compaction):

${strip(text, `
`)}`;
}
function build(paths, limit = LIMIT, read = readText) {
  const parts = [];
  const rest = [];
  for (const path of paths) {
    const text = read(path);
    if (text === null)
      continue;
    parts.push([path, render(path, splitFrontmatter(text)[1])]);
  }
  let context;
  for (;; ) {
    context = join2(parts.map(([, chunk]) => chunk), rest);
    if (size(context) <= limit || parts.length === 0)
      break;
    rest.unshift(parts.pop()[0]);
  }
  while (size(context) > limit && rest.length) {
    rest.pop();
    context = join2([], rest);
  }
  return context;
}
function size(text) {
  return text.length;
}
function join2(chunks, rest) {
  const all = [...chunks];
  if (rest.length)
    all.push([REST, ...rest.map((path) => "- " + path)].join(`
`));
  return all.join(`

`);
}

// src/handlers.ts
import { homedir as homedir2 } from "os";
var GRACE = 1;
var STEP = 0.05;
var systemClock = {
  now: () => Date.now() / 1000,
  monotonic: () => performance.now() / 1000,
  sleep: (seconds) => Bun.sleepSync(seconds * 1000)
};
var NONE = { kind: "none" };
function handle(payload, options) {
  try {
    return dispatch(payload, options);
  } catch {
    return NONE;
  }
}
function dispatch(payload, options) {
  const data = options.env["CLAUDE_PLUGIN_DATA"];
  if (!data)
    return NONE;
  if (payload === null || typeof payload !== "object" || Array.isArray(payload))
    return NONE;
  const fields = payload;
  const named = fields["hook_event_name"];
  const event = truthy(named) ? named : options.event;
  const sessionId = fields["session_id"];
  const handler = typeof event === "string" && Object.hasOwn(HANDLERS, event) ? HANDLERS[event] : undefined;
  if (handler === undefined || !validId(sessionId))
    return NONE;
  if (truthy(fields["agent_id"]))
    return NONE;
  return handler({
    payload: fields,
    event,
    data,
    sessionId,
    env: options.env,
    clock: options.clock ?? systemClock,
    grace: options.grace ?? GRACE
  });
}
function stamp(clock) {
  return new PyFloat(round3(clock.now()));
}
function instructionsLoaded(c) {
  const entry = {
    event: "loaded",
    t: stamp(c.clock),
    file_path: c.payload["file_path"] ?? null,
    load_reason: c.payload["load_reason"] ?? null,
    memory_type: c.payload["memory_type"] ?? null
  };
  if (truthy(c.payload["parent_file_path"]))
    entry["parent_file_path"] = c.payload["parent_file_path"];
  if (truthy(entry["file_path"]))
    append(c.data, c.sessionId, entry);
  return NONE;
}
function preCompact(c) {
  try {
    append(c.data, c.sessionId, { event: "precompact", t: stamp(c.clock), trigger: c.payload["trigger"] ?? null });
  } catch (error) {
    if (!isOsError(error))
      throw error;
  }
  const files = coreOf(c);
  const text = output(c.payload["custom_instructions"], files);
  return text ? { kind: "compaction-instructions", text } : NONE;
}
function sessionStart(c) {
  const source = c.payload["source"];
  if (source === "startup") {
    prune(c.data, c.clock.now());
  } else if (source === "compact") {
    append(c.data, c.sessionId, { event: "compact", t: stamp(c.clock) });
    setPending(c.data, c.sessionId, 0);
  }
  return NONE;
}
function check(c) {
  const state = getPending(c.data, c.sessionId);
  if (state === null)
    return NONE;
  if (state === 0) {
    setPending(c.data, c.sessionId, 1);
    return NONE;
  }
  const files = missingFiles(c, c.grace);
  clearPending(c.data, c.sessionId);
  const context = files.length ? build(files) : "";
  return context ? { kind: "additional-context", event: c.event, context } : NONE;
}
function sessionEnd(c) {
  cleanup(c.data, c.sessionId);
  return NONE;
}
function home(env) {
  return env["HOME"] || homedir2();
}
function readLog(c) {
  try {
    return read(c.data, c.sessionId);
  } catch (error) {
    if (isOsError(error) || error instanceof TypeError)
      return null;
    throw error;
  }
}
function coreOf(c) {
  return of(readLog(c) ?? [], c.payload["cwd"], home(c.env));
}
function missingFiles(c, grace) {
  const deadline = c.clock.monotonic() + grace;
  for (;; ) {
    const entries = readLog(c);
    if (entries === null) {
      const cwd = c.payload["cwd"];
      return discover(truthy(cwd) ? cwd : process.cwd(), home(c.env));
    }
    const files = missing(entries, of(entries, c.payload["cwd"], home(c.env)));
    if (files.length === 0 || c.clock.monotonic() >= deadline)
      return files;
    c.clock.sleep(STEP);
  }
}
var HANDLERS = {
  InstructionsLoaded: instructionsLoaded,
  PreCompact: preCompact,
  SessionStart: sessionStart,
  PostToolBatch: check,
  UserPromptSubmit: check,
  SessionEnd: sessionEnd
};

// src/entry.ts
var HOST2 = "claude-code";
var MiB = 1024 * 1024;
var MAX_INPUT_BYTES = {
  InstructionsLoaded: MiB,
  PreCompact: MiB,
  SessionStart: MiB,
  PostToolBatch: 64 * MiB,
  UserPromptSubmit: 16 * MiB
};
function maxInputBytes(event) {
  return event !== undefined && Object.hasOwn(MAX_INPUT_BYTES, event) ? MAX_INPUT_BYTES[event] : DEFAULT_MAX_INPUT_BYTES;
}
var PLACEMENT = { UserPromptSubmit: "prompt-input", PostToolBatch: "tool-batch-result" };
function effectOf(output) {
  switch (output.kind) {
    case "additional-context":
      return { kind: "add-context", text: output.context, audience: "model", placement: PLACEMENT[output.event] };
    case "compaction-instructions":
      return { kind: "compaction-instructions", text: output.text };
    default:
      return { kind: "no-decision" };
  }
}
function options(argv, extra = {}) {
  const [host, event] = argv;
  if (host !== HOST2)
    return null;
  return {
    codec: claudeCode,
    handler: ({ invocation, env }) => effectOf(handle(invocation.native.input, { env, ...event === undefined ? {} : { event }, ...extra })),
    onFailure: "silent",
    maxInputBytes: maxInputBytes(event)
  };
}

// src/hook.ts
var opts = options(process.argv.slice(2));
if (opts === null) {
  process.stderr.write(`ruler: not a claude-code hook command: ${JSON.stringify(process.argv.slice(2))}
`);
  process.exit(0);
}
var code = 0;
try {
  code = await main(opts);
} catch {}
process.exit(code);
