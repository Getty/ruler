// The build scaffold: the Bun pin in package.json is the Bun that runs the
// suite, and the committed bundle runs on a recorded hook payload, exits 0
// and writes nothing to stdout.
import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, emptyBunfig } from "./testlib.js";

afterAll(cleanup);

const root = join(import.meta.dir, "..");

test("gettyBun.bunVersion is the Bun running the suite", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  expect(pkg.gettyBun).toEqual({ contractVersion: 1, bunVersion: Bun.version });
});

test("dist/hook.js answers a recorded SessionStart with exit 0 and no stdout", () => {
  const first = readFileSync(join(root, "t/fixtures/startup.jsonl"), "utf8").split("\n")[0]!;
  const payload = JSON.parse(first).payload;
  expect(payload.hook_event_name).toBe("SessionStart");
  const run = Bun.spawnSync(
    [process.execPath, "--no-install", `--config=${emptyBunfig()}`, "--no-env-file", join(root, "dist/hook.js"), "claude-code", "SessionStart"],
    { stdin: new TextEncoder().encode(JSON.stringify(payload)), stdout: "pipe", stderr: "pipe" },
  );
  expect(run.stderr.toString()).toBe("");
  expect(run.exitCode).toBe(0);
  expect(run.stdout.toString()).toBe("");
});
