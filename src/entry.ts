// What dist/hook.js runs: main() of @getty/agent-bun-runtime on the claude-code
// codec, with the options the hook command's arguments select. The starter line
// is `run-ready dist/hook.js claude-code <Event>`, so argv is [host, event].
import { DEFAULT_MAX_INPUT_BYTES, type HookEffect, type MainOptions } from "@getty/agent-bun-runtime";
import { claudeCode } from "@getty/agent-bun-runtime/claude-code";
import { handle, type Options, type Output } from "./handlers.js";

export const HOST = "claude-code";

const MiB = 1024 * 1024;

// The bound applies before the payload is parsed, so the event comes from argv.
// PostToolBatch carries every tool_response of the batch; too small a bound
// means silently not checked, right where it counts.
export const MAX_INPUT_BYTES: Readonly<Record<string, number>> = {
  InstructionsLoaded: MiB,
  PreCompact: MiB,
  SessionStart: MiB,
  PostToolBatch: 64 * MiB,
  UserPromptSubmit: 16 * MiB,
};

export function maxInputBytes(event: string | undefined): number {
  return event !== undefined && Object.hasOwn(MAX_INPUT_BYTES, event) ? MAX_INPUT_BYTES[event]! : DEFAULT_MAX_INPUT_BYTES;
}

const PLACEMENT = { UserPromptSubmit: "prompt-input", PostToolBatch: "tool-batch-result" } as const;

// A text the codec refuses (compaction instructions that are blank or start
// with "{") is not filtered here: main() fails, and "silent" makes that exit 0
// with nothing on stdout.
export function effectOf(output: Output): HookEffect {
  switch (output.kind) {
    case "additional-context":
      return { kind: "add-context", text: output.context, audience: "model", placement: PLACEMENT[output.event] };
    case "compaction-instructions":
      return { kind: "compaction-instructions", text: output.text };
    default:
      return { kind: "no-decision" };
  }
}

/** main() options for argv, or null when argv names another host. */
export function options(argv: readonly string[], extra: Pick<Options, "clock" | "grace"> = {}): MainOptions | null {
  const [host, event] = argv;
  if (host !== HOST) return null;
  return {
    codec: claudeCode,
    handler: ({ invocation, env }) =>
      effectOf(handle(invocation.native.input, { env, ...(event === undefined ? {} : { event }), ...extra })),
    onFailure: "silent",
    maxInputBytes: maxInputBytes(event),
  };
}
