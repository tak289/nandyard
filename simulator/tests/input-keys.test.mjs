// Keys of the inputs: every example gives each input it works with a key of its own.
//   node --experimental-strip-types --no-warnings tests/input-keys.test.mjs
import { readFileSync, readdirSync } from "node:fs";
import { computeLayout } from "../src/layout.ts";
import { assignKeys, fixedMeaning, inputsOf, isInputKey, isKeyTable, usedInputs } from "../src/input-keys.ts";

let failures = 0;
const check = (name, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log((ok ? "ok      " : "FAILED  ") + name + (ok ? "" : "   got " + JSON.stringify(actual) + ", expected " + JSON.stringify(expected)));
  if (!ok) failures++;
};
const folder = new URL("../public/api/v1/en/", import.meta.url), read = (path) => JSON.parse(readFileSync(new URL(path, folder), "utf8"));
const layouts = new Map();
const layout = (id) => { if (!layouts.has(id)) layouts.set(id, computeLayout(read(`modules/${id}.json`))); return layouts.get(id); };
const keysOf = (setup, chosen = {}) => { const all = inputsOf(setup.boards, layout); return assignKeys(all, chosen, usedInputs(setup, all)); };

const without = [], twice = [], unusable = [];
for (const file of readdirSync(new URL("examples/", folder)).sort()) {
  const setup = read("examples/" + file);
  for (const own of setup.modules || []) layouts.set(own.id, computeLayout(own));
  const keys = keysOf(setup), list = Object.values(keys);
  if (process.env.SHOW) console.log(file, JSON.stringify(keys));
  const used = [...usedInputs(setup, inputsOf(setup.boards, layout))];
  if (used.some((id) => !keys[id])) without.push(setup.name);
  if (new Set(list).size !== list.length) twice.push(setup.name);
  if (!list.every(isInputKey)) unusable.push(setup.name);
}
check("every input in use has a key in every example", without, []);
check("no key belongs to two inputs", twice, []);
check("no key hides a fixed one", unusable, []);

const bench = { boards: [{ ref: "H", module: "mainboard" }], wires: [] };
const empty = keysOf(bench);
check("main board: the switches have 1 to 8, reset has 0", [empty["H.S0"], empty["H.S7"], empty["H.RST"]], ["1", "8", "0"]);
const few = keysOf({ ...bench, wires: [["H.S2.Y", "H.L0.A"], ["H.T1.Y", "H.L1.A"]] });
check("inputs in use come first", [few["H.S2"], few["H.T1"]], ["1", "2"]);
check("a wire more changes no key", keysOf({ ...bench, wires: [["H.S5.Y", "H.L0.A"]] }, empty), empty);
const own = keysOf(bench, { "H.S0": "q", "H.S1": "", "H.S2": "s", "H.S3": "q" });
check("chosen keys stay, an input can be without one, fixed and doubled keys are replaced", [own["H.S0"], own["H.S1"], own["H.S2"] !== "s" && !!own["H.S2"], own["H.S3"] !== "q" && !!own["H.S3"]], ["q", "", true, true]);
check("keys with a fixed meaning are named", [fixedMeaning("s"), fixedMeaning("1"), isInputKey("Space"), isInputKey("Shift+s"), isInputKey("ä")], ["toolbar.stepHint", "", false, true, true]);
check("tables of keys from links are checked", [{ "H.S0": "1", "S.DG+": "Shift+a", "M.MC.D0": "" }, { "H.S0": 1 }, { "H.S0": "Mod+w" }, { "<b>": "1" }, [], null].map(isKeyTable), [true, false, false, false, false, false]);
console.log(failures ? failures + " checks failed" : "all checks passed");
process.exit(failures ? 1 : 0);
