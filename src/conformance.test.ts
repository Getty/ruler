// The shared conformance suite of @getty/agent-bun-runtime/testing against ruler's
// entry, for the Claude Code events the hooks handle (hooks/hooks.json): the
// bundled dist/hook.js as a process (also through the getty-bun starter on a ready
// slot) and ruler's options(argv) in process with the handler replaced.
//
// The suite's input is valid for the codec, not a recording of Claude Code; what
// ruler's handlers read from the payloads is checked against t/fixtures/ in the
// other tests. PreCompact answers as plain text with LF only; the suite's CRLF
// scenario runs on Windows only and is registered as a skip elsewhere.
import { conformance } from "@getty/agent-bun-runtime/testing";
import { join } from "node:path";
import { HOST, maxInputBytes, options } from "./entry.js";
import { ROOT } from "./testlib.js";

const EVENTS = ["InstructionsLoaded", "PreCompact", "SessionStart", "PostToolBatch", "UserPromptSubmit"];
const ENTRY = join(ROOT, "dist", "hook.js");

conformance({
  name: "ruler",
  host: HOST,
  events: EVENTS,
  entry: ENTRY,
  argv: (event) => [HOST, event],
  env: (sb) => ({ CLAUDE_PLUGIN_DATA: join(sb.tmp, "data") }),
  options: (argv) => options(argv),
  onFailure: "silent",
  maxInputBytes,
});

conformance({
  name: "ruler through the starter",
  host: HOST,
  events: EVENTS,
  entry: ENTRY,
  via: "starter",
  root: ROOT,
  argv: (event) => [HOST, event],
  env: (sb) => ({ CLAUDE_PLUGIN_DATA: join(sb.tmp, "data") }),
  onFailure: "silent",
  maxInputBytes,
});
