// The pure parts of src/check-starters.ts: the render of the getty-bun-install
// template without skilletor, and the gettyBun check against the provider's schema.
// No network: the template and the schema here are built in the shape of the
// agent-bun-runtime v0.2.0 files.
import { expect, test } from "bun:test";
import { TEMPLATE_LOGIC, checkSchema, renderStarter } from "./check-starters.js";

const PINS = { "pin 1.2.3": ["# >>> pin >>>\n# version 1.2.3\n", "# target x a.zip 00 a/bun\n# <<< pin <<<"] };

function template(logic = TEMPLATE_LOGIC): string {
  return (
    "{# Generated; do not edit. #}{% raw %}#!/bin/sh\n# head\n{% endraw %}" +
    `{% set pins = ${JSON.stringify(PINS)} %}` +
    logic +
    "{% raw %}\nbody\n{% endraw %}"
  );
}

test("renders head, the version's pin block and the tail, as nunjucks does", () => {
  expect(renderStarter(template(), { bun_version: "1.2.3" })).toBe(
    "#!/bin/sh\n# head\n# >>> pin >>>\n# version 1.2.3\n# target x a.zip 00 a/bun\n# <<< pin <<<\nbody\n",
  );
});

test("a version the table does not carry fails, as the template does", () => {
  expect(() => renderStarter(template(), { bun_version: "9.9.9" })).toThrow("9.9.9");
  expect(() => renderStarter(template(), {})).toThrow("bun_version");
});

test("a template whose logic changed fails instead of rendering something else", () => {
  const changed = TEMPLATE_LOGIC.replace("pins[key][1]", "pins[key][2]");
  expect(() => renderStarter(template(changed), { bun_version: "1.2.3" })).toThrow("template");
});

test("bun_platforms fails: this check renders only the block without a platforms line", () => {
  expect(() => renderStarter(template(), { bun_version: "1.2.3", bun_platforms: ["linux"] })).toThrow("bun_platforms");
});

// The keywords of agent-bun-runtime v0.2.0 skills/getty-bun-integration/assets/requirement.schema.json.
const SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "t",
  description: "d",
  type: "object",
  additionalProperties: false,
  required: ["contractVersion", "bunVersion"],
  properties: {
    contractVersion: { const: 1 },
    bunVersion: { type: "string", pattern: "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$", description: "d" },
    platforms: { type: "array", items: { enum: ["linux", "darwin", "windows"] }, minItems: 1, uniqueItems: true },
  },
};

test("a valid gettyBun has no findings", () => {
  expect(checkSchema(SCHEMA, { contractVersion: 1, bunVersion: "1.4.5" })).toEqual([]);
  expect(checkSchema(SCHEMA, { contractVersion: 1, bunVersion: "1.4.5", platforms: ["linux", "darwin"] })).toEqual([]);
});

test("each violation is one finding with its path", () => {
  expect(checkSchema(SCHEMA, { contractVersion: 2, bunVersion: "1.4.5" })).toEqual(["gettyBun.contractVersion: must be 1"]);
  expect(checkSchema(SCHEMA, { contractVersion: 1, bunVersion: "v1.4.5" })).toHaveLength(1);
  expect(checkSchema(SCHEMA, { contractVersion: 1, bunVersion: 145 })).toHaveLength(1);
  expect(checkSchema(SCHEMA, { contractVersion: 1 })).toEqual(["gettyBun: bunVersion is required"]);
  expect(checkSchema(SCHEMA, { contractVersion: 1, bunVersion: "1.4.5", x: 1 })).toEqual(["gettyBun.x: not allowed"]);
  expect(checkSchema(SCHEMA, { contractVersion: 1, bunVersion: "1.4.5", platforms: [] })).toHaveLength(1);
  expect(checkSchema(SCHEMA, { contractVersion: 1, bunVersion: "1.4.5", platforms: ["linux", "linux"] })).toHaveLength(1);
  expect(checkSchema(SCHEMA, { contractVersion: 1, bunVersion: "1.4.5", platforms: ["bsd"] })).toHaveLength(1);
  expect(checkSchema(SCHEMA, undefined)).toEqual(["gettyBun: must be an object"]);
});

test("a schema keyword the check does not know is a finding, not ignored", () => {
  const schema = { ...SCHEMA, properties: { ...SCHEMA.properties, bunVersion: { type: "string", maxLength: 9 } } };
  expect(checkSchema(schema, { contractVersion: 1, bunVersion: "1.4.5" })).toEqual([
    "schema keyword maxLength at gettyBun.bunVersion is not supported by this check",
  ]);
});
