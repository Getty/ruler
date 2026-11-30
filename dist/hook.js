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
  "tool-result"
];
var DECISIONS = ["allow", "deny", "ask"];
var FIELDS = {
  "no-decision": ["kind"],
  "add-context": ["kind", "text", "audience", "placement"],
  "tool-permission": ["kind", "decision", "reason"],
  "tool-input": ["kind", "input"],
  "notify-user": ["kind", "text"]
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
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError(`maxBytes must be a positive integer, got ${maxBytes}`);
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
async function writeStdout(bytes) {
  await Bun.write(Bun.stdout, bytes);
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
  await Bun.write(Bun.stderr, text);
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
    tool: true
  },
  PostToolUse: {
    placement: "tool-result",
    tool: true
  },
  CwdChanged: {}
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

// src/hook.ts
process.exit(await main({ codec: claudeCode, handler: () => ({ kind: "no-decision" }) }));
