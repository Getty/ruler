// The hook entry, bundled to dist/hook.js: `claude-code <Event>` from the hook
// command. Every path exits 0 (onFailure "silent"); what still exits non-zero
// is the starter's: a missing dist/hook.js or a throw while the bundle loads.
import { main } from "@getty/agent-bun-runtime";
import { options } from "./entry.js";

const opts = options(process.argv.slice(2));
if (opts === null) {
  process.stderr.write(`ruler: not a claude-code hook command: ${JSON.stringify(process.argv.slice(2))}\n`);
  process.exit(0);
}
let code = 0;
try {
  code = await main(opts);
} catch {
  // main() returns its exit code and is not meant to throw; if it does, fail open.
}
process.exit(code);
