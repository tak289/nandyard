#!/usr/bin/env node
// Exports a setup for the Wokwi simulator, without a browser.
//
//   node --experimental-strip-types tools/wokwi-project.mjs <setup.json> <directory>
//   node --experimental-strip-types tools/wokwi-project.mjs --chips <directory>     every chip of the parts library
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const content = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "content");
const { wokwiProject } = await import("../src/bb/wokwi.ts");
const { assembly, hasChip, wokwiChip } = await import("../src/bb/wokwi-chips.ts");
const { upgradeSetup } = await import("../src/legacy.ts");
const { cleanModules } = await import("../src/own.ts");

const [input, output] = process.argv.slice(2);
if (!input || !output) { console.error("usage: wokwi-project.mjs <setup.json> <directory>"); process.exit(2); }
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const chips = readJson(path.join(content, "parts", "chips.json"));
fs.mkdirSync(output, { recursive: true });
if (input === "--chips") {
  // Memory contents and equations for the test of the chips: see tests/test_wokwi_chips.py
  const params = {
    ROM: { contents: Array.from({ length: 200 }, (_, i) => (i * 37 + 11) & 255) }, RAM: { contents: [1, 2, 3] },
    LOGIC: { registered: { O1: "I1 & !O2 | O1 & I3", O2: "O1 ^ I2" }, outputs: { O3: "!(O1 | I4) ^ I5", O4: "I6 & (I7 | !I8)" } },
  };
  for (const type in chips) {
    if (!hasChip(chips[type])) continue;
    const chip = wokwiChip(type, chips[type], params[chips[type].implements] || {});
    fs.writeFileSync(path.join(output, type + ".chip.c"), chip.c);
    fs.writeFileSync(path.join(output, type + ".chip.json"), chip.json);
  }
  fs.writeFileSync(path.join(output, "params.json"), JSON.stringify(params));
  // The parts beside the breadboards: transistors, converter, microcontroller and displays
  const row = (name, n) => Array.from({ length: n }, (_, i) => name + i), beside = {};
  for (const [name, model, pins, parameters] of [
    ["NMOS", "NMOS", ["S", "G", "D"]], ["PMOS", "PMOS", ["S", "G", "D"]], ["DAC", "DAC_COMPARATOR", [...row("D", 8), "Y"]], ["MCU", "BRIDGE", [...row("E", 8), ...row("D", 8)]],
    ["HEX", "HEX_DISPLAY", row("B", 8), { order: row("B", 8) }], ["HEX4", "HEX_DISPLAY", row("D", 4), { order: row("D", 4).reverse(), active_low: ["D1"] }],
    ["DEC", "DECIMAL_DISPLAY", row("D", 8), { order: row("D", 8) }], ["SIGNED", "DECIMAL_DISPLAY", [...row("D", 8), "SIGN"], { order: row("D", 8), sign: "SIGN" }],
  ]) {
    const inner = pins.map((pin) => ({ name: pin })), part = { type: name, model, params: parameters, pins: model.endsWith("MOS") ? inner : [{ name: "+5V" }, ...inner, { name: "GND" }] };
    const found = assembly(part), chip = wokwiChip(found.title, found.chip, found.params, true);
    beside[name] = { model, params: parameters || {}, pins: Object.fromEntries(pins.map((pin) => [pin, found.pin(pin)])) };
    fs.writeFileSync(path.join(output, name + ".chip.c"), chip.c);
    fs.writeFileSync(path.join(output, name + ".chip.json"), chip.json);
  }
  fs.writeFileSync(path.join(output, "beside.json"), JSON.stringify(beside));
} else {
  const definitions = {}, directory = path.join(content, "catalog", "definitions");
  for (const file of fs.readdirSync(directory)) { const definition = readJson(path.join(directory, file)); definitions[definition.id] = definition; }
  const setup = upgradeSetup(readJson(input));
  // Boards built by users come with the setup.
  for (const own of cleanModules(setup.modules)) definitions[own.id] = own;
  const project = wokwiProject({ boards: setup.boards, wires: setup.wires || [], params: setup.params }, definitions, chips);
  for (const name in project.files) fs.writeFileSync(path.join(output, name), project.files[name]);
  console.log(`${Object.keys(project.files).length} files, ${project.boards} breadboards` + (project.missing.length ? ", missing: " + project.missing.join("; ") : ""));
}
