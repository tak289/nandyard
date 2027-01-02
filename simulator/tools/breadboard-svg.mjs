#!/usr/bin/env node
// Breadboard drawing of a setup as SVG, without a browser. The output is deterministic.
//
//   node --experimental-strip-types tools/breadboard-svg.mjs <setup.json> <out.svg>
//
// Module definitions and the chip library are read from content/.
// Setups in the German format of Nandyard before 1.4 are converted on reading.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), content = path.join(here, "..", "content");
const { planBreadboard } = await import("../src/bb/plan.ts");
const { drawBreadboard } = await import("../src/bb/svg.ts");
const { upgradeSetup } = await import("../src/legacy.ts");
const { cleanModules } = await import("../src/own.ts");

const [input, output] = process.argv.slice(2);
if (!input || !output) { console.error("usage: breadboard-svg.mjs <setup.json> <out.svg>"); process.exit(2); }
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const definitionsDir = path.join(content, "catalog", "definitions");
const definitions = {};
for (const file of fs.readdirSync(definitionsDir)) {
  const definition = readJson(path.join(definitionsDir, file));
  definitions[definition.id] = definition;
}
const setup = upgradeSetup(readJson(input));
// Boards built by users come with the setup.
for (const own of cleanModules(setup.modules)) definitions[own.id] = own;
const plan = planBreadboard({ boards: setup.boards, wires: setup.wires || [], params: setup.params }, definitions, readJson(path.join(content, "parts", "chips.json")));
fs.writeFileSync(output, '<?xml version="1.0" encoding="UTF-8"?>\n' + drawBreadboard(plan, { arrangement: setup.breadboard }));
console.log(`${plan.parts.length} parts, ${plan.jumpers.length} connections, ${plan.boards} breadboards`);
