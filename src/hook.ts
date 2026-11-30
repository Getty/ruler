// Placeholder entry for the build scaffold: answers every event with no
// decision. The real hook (the port of lib/ruler/hook.py) replaces it.
import { main } from "@getty/agent-bun-runtime";
import { claudeCode } from "@getty/agent-bun-runtime/claude-code";

process.exit(await main({ codec: claudeCode, handler: () => ({ kind: "no-decision" }) }));
