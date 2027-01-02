#!/usr/bin/env node
// Drawing of a bench (boards, pins, wires) as a light SVG for print, without a browser. Deterministic.
//
//   node --experimental-strip-types tools/bench-svg.mjs [--used | --used=units] [--wires=ortho] [--labels=CLK,RESET] [--state '{"H.L0":1}'] <setup.json> <out.svg>
//
// --used    draw only the groups of each board that carry a wire; the font size stays the same
// --used=units  additionally keep only the units that carry a wire; three dots mark a group with omissions
// --wires=ortho  right-angled wires in tracks of their own, one colour per net; implies --used
// --labels=CLK,RESET  with --wires=ortho: these bus lines are not drawn as wires but named at the pin
// --state   component states to show, e.g. lit LEDs and switch positions, as JSON: reference -> value
// Module definitions are read from content/catalog/definitions.
// Setups in the German format of Nandyard before 1.4 are converted on reading.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const definitionsDir = path.join(here, "..", "content", "catalog", "definitions");
const { drawBench } = await import("../src/print/bench.ts");
const { upgradeSetup } = await import("../src/legacy.ts");
const { cleanModules } = await import("../src/own.ts");

const args = process.argv.slice(2), options = {}, rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--used") options.crop = true;
  else if (args[i] === "--used=units") { options.crop = true; options.units = true; }
  else if (args[i] === "--wires=ortho") { options.crop = true; options.wires = "ortho"; }
  else if (args[i].startsWith("--labels=")) options.labels = args[i].slice(9).split(",").filter(Boolean);
  else if (args[i] === "--state") options.state = JSON.parse(args[++i]);
  else rest.push(args[i]);
}
if (rest.length !== 2) {
  console.error("usage: bench-svg.mjs [--used | --used=units] [--wires=ortho] [--labels=CLK,RESET] [--state JSON] <setup.json> <out.svg>");
  process.exit(2);
}
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const definitions = {};
for (const file of fs.readdirSync(definitionsDir)) {
  const definition = readJson(path.join(definitionsDir, file));
  definitions[definition.id] = definition;
}
const setup = upgradeSetup(readJson(rest[0]));
// Boards built by users come with the setup.
for (const own of cleanModules(setup.modules)) definitions[own.id] = own;
fs.writeFileSync(rest[1], '<?xml version="1.0" encoding="UTF-8"?>\n' + drawBench(setup, definitions, options));
