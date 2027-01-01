// Tests of the hints for exercises: following them solves every example, also with other gates than the sample solution.
//   node --experimental-strip-types tests/hint.test.mjs
import { readFileSync, readdirSync } from "node:fs";
import { computeLayout, wirePairs } from "../src/layout.ts";
import { withoutMalformed } from "../src/names.ts";
import { compareWiring, partsOf, tracesOf } from "../src/solution.ts";

let failures = 0;
const ok = (name, good, detail = "") => { console.log((good ? "ok      " : "FAILED  ") + name + (good ? "" : "   " + JSON.stringify(detail))); if (!good) failures++; };
const catalog = new URL("../content/catalog/", import.meta.url), json = (path) => JSON.parse(readFileSync(new URL(path, catalog), "utf8"));
const layouts = {}, layoutOf = (id) => (layouts[id] ??= computeLayout(json(`definitions/${id}.json`)));
const examples = readdirSync(new URL("setups/", catalog)).filter((f) => f.endsWith(".json")).map((f) => json("setups/" + f)).filter((s) => s.wires?.length);
const compare = (setup, wires) => { const traces = tracesOf(setup.boards, layoutOf); return compareWiring(setup.wires, wires, partsOf(setup, layoutOf, traces), traces); };

{ // whoever does what the hints say arrives at the solution
  const stuck = [];
  for (const setup of examples) {
    const traces = tracesOf(setup.boards, layoutOf), parts = partsOf(setup, layoutOf, traces), wires = [], limit = setup.wires.flatMap(wirePairs).length;
    for (let i = 0; i <= limit; i++) {
      // long circuits: the comparison is made at every seventh wire, in between the list is followed
      const { missing, wrong } = compareWiring(setup.wires, wires, parts, traces);
      if (wrong.length) { stuck.push([setup.name, "wrong", wires[wrong[0]]]); break; }
      if (!missing.length) break;
      if (i === limit) { stuck.push([setup.name, "no end"]); break; }
      wires.push(...missing.slice(0, limit > 40 ? 7 : 1));
    }
  }
  ok(`following the hints solves ${examples.length} examples`, !stuck.length, stuck);
}

{ // the solution of every example has nothing to complain about, with the gates of each kind in reverse order as well
  const plain = [], turned = [];
  for (const setup of examples) {
    const pairs = setup.wires.flatMap(wirePairs), right = compare(setup, pairs);
    if (right.wrong.length || right.missing.length) plain.push(setup.name);
    const traces = tracesOf(setup.boards, layoutOf), kinds = Map.groupBy(partsOf(setup, layoutOf, traces), (part) => part.kind), other = new Map();
    for (const list of kinds.values()) list.forEach((part, i) => {
      const to = list[list.length - 1 - i];
      part.outputs.forEach((pin, k) => other.set(pin, to.outputs[k]));
      part.inputs.forEach((pin, k) => other.set(pin, part.symmetric ? to.inputs[to.inputs.length - 1 - k] : to.inputs[k]));
    });
    const result = compare(setup, pairs.map((pair) => pair.map((pin) => other.get(pin) ?? pin)));
    if (result.wrong.length || result.missing.length) turned.push([setup.name, result.wrong.length, result.missing.length, pairs.length]);
  }
  ok("a finished solution needs no hint", !plain.length, plain);
  ok("other gates of the same kind and swapped inputs are as good", !turned.length, turned);
}

const main = { boards: [{ ref: "H", module: "mainboard" }], steps: [{ set: { "H.S0": 1, "H.S1": 1 }, expect: { "H.L0.A": 1 } }], wires: [["H.S0.Y", "H.NA1.A"], ["H.S1.Y", "H.NA1.B"], ["H.NA1.Y", "H.NT1.A"], ["H.NT1.Y", "H.L0.A"]] };
ok("the first hint is the first connection", JSON.stringify(compare(main, []).missing[0]) === '["H.S0.Y","H.NA1.A"]', compare(main, []));
{ const r = compare(main, [["H.S0.Y", "H.NB3.B"], ["H.S1.Y", "H.NB3.A"]]);
  ok("the hint goes on with the gate the user has chosen", !r.wrong.length && r.missing[0][0] === "H.NB3.Y", r); }
ok("a switch is not as good as another one", compare(main, [["H.S2.Y", "H.NA1.A"], ["H.S0.Y", "H.NA1.B"]]).wrong.length === 1);
ok("a short circuit is found", compare(main, [["H.S0.Y", "H.NA1.A"], ["H.S0.Y", "H.L0.A"]]).wrong.join() === "1");

ok("a damaged solution is dropped", ["text", [["H.S0.Y", 5]], [["H.A[0:99999999]", "H.B"]], [5]].every((solution) => withoutMalformed({ boards: [], solution }).dropped.join() === "solution")
  && !withoutMalformed({ boards: [], solution: main.wires }).dropped.length);
process.exit(failures ? 1 : 0);
