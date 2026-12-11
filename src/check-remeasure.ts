// `bun run check-remeasure`: runs the developer skill's own test of its scripts
// (.claude/skills/ruler-remeasure/scripts/test_config_dir.py, k26) as `python3 -I`.
// ruler itself needs no Python; this check does, so a missing Python 3 is a red run with
// a message, never a skip. Development tooling only: not part of the plugin or its hooks.
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(
  new URL("../.claude/skills/ruler-remeasure/scripts/test_config_dir.py", import.meta.url),
);

// `python3` on Linux and macOS; Windows runners may only have `python` (the Microsoft Store
// stub `python3.exe` fails the probe and is passed over).
export const CANDIDATES = ["python3", "python"];

function probe(cmd: string): boolean {
  try {
    const r = Bun.spawnSync([cmd, "-I", "-c", "import sys; sys.exit(sys.version_info[0] != 3)"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    return r.exitCode === 0;
  } catch {
    return false;
  }
}

export function findPython(candidates: string[] = CANDIDATES): string {
  for (const c of candidates) if (probe(c)) return c;
  throw new Error(`no Python 3 found (tried ${candidates.join(", ")})`);
}

export function runRemeasureCheck(
  candidates: string[] = CANDIDATES,
  log: (line: string) => void = (l) => console.error(l),
): number {
  let python: string;
  try {
    python = findPython(candidates);
  } catch (e) {
    log(`FAIL python3 is required for the ruler-remeasure script test: ${(e as Error).message}`);
    return 1;
  }
  const r = Bun.spawnSync([python, "-I", SCRIPT], { stdout: "inherit", stderr: "inherit" });
  return r.exitCode ?? 1;
}

if (import.meta.main) process.exit(runRemeasureCheck());
