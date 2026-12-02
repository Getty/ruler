// Drift check for the getty-bun starters and the gettyBun requirement, without
// skilletor (CI has none):
//
//   bun src/check-starters.ts [--source DIR]
//
// It reads the agent-bun-runtime source of .claude/skilletor.json (git URL, ref, path)
// and vars.bun_version, and checks that
// - package.json gettyBun is valid against the provider's requirement.schema.json,
//   and its bunVersion (and platforms) equal vars.bun_version (and vars.bun_platforms);
// - bootstrap/getty-bun.sh and .ps1 equal a fresh render of the getty-bun-install
//   template at that ref, rendered here the way skilletor's nunjucks renders it;
// - the same render equals the provider's own bootstrap/getty-bun.* at that ref when
//   those pin the same version (its CI renders the template through real nunjucks),
//   which checks the renderer below against nunjucks.
// The provider files come from raw.githubusercontent.com at the ref, or with --source
// from a local checkout of agent-bun-runtime that the caller has at that ref.
// Every finding is one "FAIL " line on stdout; exit 1 on any.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The template logic between the pin table and the tail, verbatim from v0.2.0. */
export const TEMPLATE_LOGIC =
  '{% set key = "pin " + vars.bun_version %}{% if key in pins %}{{ pins[key][0] }}' +
  "{% if vars.bun_platforms is defined %}{% set ps = vars.bun_platforms %}" +
  "{% if not ps or ps is string or ps.length is not defined or ps.length == 0 %}" +
  "{{ vars_bun_platforms_must_be_a_list_of_unique_linux_darwin_windows() }}{% endif %}" +
  '{% for p in ps %}{% if not (p in ["linux","darwin","windows"]) or ps.indexOf(p) != loop.index0 %}' +
  "{{ vars_bun_platforms_must_be_a_list_of_unique_linux_darwin_windows() }}{% endif %}{% endfor %}" +
  '# platforms {{ ps | join(" ") }}\n{% endif %}{{ pins[key][1] }}{% else %}' +
  "{{ vars_bun_version_is_missing_or_not_in_the_getty_bun_install_version_table() }}{% endif %}";

const SHAPE = /^\{#[^#]*#\}\{% raw %\}([\s\S]*?)\{% endraw %\}\{% set pins = (\{[\s\S]*?\}) %\}(\{% set key = [\s\S]*?)\{% raw %\}([\s\S]*?)\{% endraw %\}$/;

export interface Vars {
  bun_version?: unknown;
  bun_platforms?: unknown;
}

/**
 * The template rendered with vars, for the one shape getty-bun-install has
 * (raw head, pin table, TEMPLATE_LOGIC, raw tail); any other shape throws.
 * Only renders without bun_platforms.
 */
export function renderStarter(template: string, vars: Vars): string {
  const m = SHAPE.exec(template);
  if (!m || m[3] !== TEMPLATE_LOGIC) throw new Error("template has a shape this check does not know; compare it with TEMPLATE_LOGIC");
  const [, head, table, , tail] = m as unknown as [string, string, string, string, string];
  if (vars.bun_platforms !== undefined) throw new Error("vars.bun_platforms is set; this check renders only without it");
  if (typeof vars.bun_version !== "string") throw new Error("vars.bun_version is missing");
  const pins = JSON.parse(table) as Record<string, unknown>;
  const pin = Object.hasOwn(pins, "pin " + vars.bun_version) ? pins["pin " + vars.bun_version] : undefined;
  if (!Array.isArray(pin) || pin.length !== 2 || !pin.every((p) => typeof p === "string")) {
    throw new Error(`vars.bun_version ${vars.bun_version} is not in the template's version table`);
  }
  return head + pin[0] + pin[1] + tail;
}

const KNOWN = new Set([
  "$schema", "title", "description", "type", "additionalProperties", "required", "properties",
  "const", "pattern", "items", "enum", "minItems", "uniqueItems",
]);

/** Findings of value against a JSON schema that uses only the keywords in KNOWN. */
export function checkSchema(schema: Record<string, unknown>, value: unknown, at = "gettyBun"): string[] {
  const unknown = Object.keys(schema).filter((k) => !KNOWN.has(k));
  if (unknown.length) return unknown.map((k) => `schema keyword ${k} at ${at} is not supported by this check`);
  const out: string[] = [];
  const type = schema["type"];
  if (type === "object" && (typeof value !== "object" || value === null || Array.isArray(value))) return [`${at}: must be an object`];
  if (type === "string" && typeof value !== "string") return [`${at}: must be a string`];
  if (type === "array" && !Array.isArray(value)) return [`${at}: must be an array`];
  if (type !== undefined && !["object", "string", "array"].includes(type as string)) return [`schema type ${String(type)} at ${at} is not supported by this check`];
  if ("const" in schema && value !== schema["const"]) out.push(`${at}: must be ${JSON.stringify(schema["const"])}`);
  if (Array.isArray(schema["enum"]) && !schema["enum"].includes(value)) out.push(`${at}: must be one of ${JSON.stringify(schema["enum"])}`);
  if (typeof schema["pattern"] === "string" && typeof value === "string" && !new RegExp(schema["pattern"], "u").test(value)) {
    out.push(`${at}: ${JSON.stringify(value)} does not match ${schema["pattern"]}`);
  }
  if (type === "object") {
    const obj = value as Record<string, unknown>;
    const props = (schema["properties"] ?? {}) as Record<string, Record<string, unknown>>;
    for (const key of (schema["required"] ?? []) as string[]) if (!(key in obj)) out.push(`${at}: ${key} is required`);
    for (const [key, v] of Object.entries(obj)) {
      if (Object.hasOwn(props, key)) out.push(...checkSchema(props[key]!, v, `${at}.${key}`));
      else if (schema["additionalProperties"] === false) out.push(`${at}.${key}: not allowed`);
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema["minItems"] === "number" && value.length < schema["minItems"]) out.push(`${at}: needs at least ${schema["minItems"]} items`);
    if (schema["uniqueItems"] === true && new Set(value).size !== value.length) out.push(`${at}: items must be unique`);
    const items = schema["items"] as Record<string, unknown> | undefined;
    if (items) value.forEach((v, i) => out.push(...checkSchema(items, v, `${at}[${i}]`)));
  }
  return out;
}

const STARTERS = ["getty-bun.sh", "getty-bun.ps1"];

async function main(argv: string[]): Promise<number> {
  const root = join(import.meta.dir, "..");
  const json = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));
  let local: string | undefined;
  if (argv.length === 2 && argv[0] === "--source") local = argv[1];
  else if (argv.length) {
    console.log("usage: bun src/check-starters.ts [--source DIR]");
    return 1;
  }
  const config = json(".claude/skilletor.json");
  const source = config.sources?.["agent-bun-runtime"];
  const vars: Vars = config.vars ?? {};
  const repo = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/.exec(source?.git ?? "");
  if (!repo || typeof source.ref !== "string") {
    console.log("FAIL .claude/skilletor.json: sources.agent-bun-runtime needs a github.com git URL and a ref");
    return 1;
  }
  const skills = typeof source.path === "string" ? source.path + "/" : "";
  const from = local ?? `https://raw.githubusercontent.com/${repo[1]}/${source.ref}`;
  const fetchText = async (path: string): Promise<string> => {
    if (local !== undefined) return readFileSync(join(local, path), "utf8");
    const res = await fetch(`${from}/${path}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`${from}/${path}: HTTP ${res.status}`);
    return res.text();
  };
  console.log(`provider: agent-bun-runtime ${source.ref} from ${from}`);

  let failed = 0;
  const fail = (line: string) => {
    console.log("FAIL " + line);
    failed++;
  };
  const gettyBun = json("package.json").gettyBun;
  const schema = JSON.parse(await fetchText(skills + "getty-bun-integration/assets/requirement.schema.json"));
  const findings = checkSchema(schema, gettyBun);
  for (const f of findings) fail(`package.json ${f}`);
  if (!findings.length) console.log("ok   package.json gettyBun is valid against requirement.schema.json");
  if (gettyBun?.bunVersion !== vars.bun_version) {
    fail(`package.json gettyBun.bunVersion ${gettyBun?.bunVersion} differs from vars.bun_version ${String(vars.bun_version)} in .claude/skilletor.json`);
  }
  if (JSON.stringify(gettyBun?.platforms) !== JSON.stringify(vars.bun_platforms)) {
    fail("package.json gettyBun.platforms differs from vars.bun_platforms in .claude/skilletor.json");
  }
  for (const name of STARTERS) {
    const committed = readFileSync(join(root, "bootstrap", name), "utf8");
    let rendered: string;
    try {
      rendered = renderStarter(await fetchText(`${skills}getty-bun-install/bootstrap/${name}.njk`), vars);
    } catch (e) {
      fail(`${name}.njk: ${(e as Error).message}`);
      continue;
    }
    if (rendered === committed) console.log(`ok   bootstrap/${name} equals a fresh render, bun_version ${String(vars.bun_version)}`);
    else fail(`bootstrap/${name} differs from a fresh render of getty-bun-install ${source.ref}, bun_version ${String(vars.bun_version)}`);
    const published = await fetchText("bootstrap/" + name);
    const version = (text: string) => /^# version (\S+)$/m.exec(text)?.[1];
    if (version(published) !== version(rendered)) console.log(`skip bootstrap/${name}: the provider's own starter pins ${version(published)}, not ${version(rendered)}`);
    else if (published === rendered) console.log(`ok   the render of ${name}.njk equals the provider's bootstrap/${name}`);
    else fail(`the render of ${name}.njk differs from the provider's bootstrap/${name}: the renderer here is wrong`);
  }
  return failed ? 1 : 0;
}

if (import.meta.main) {
  main(Bun.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.log("FAIL " + (e instanceof Error ? e.message : String(e)));
      process.exit(1);
    },
  );
}
