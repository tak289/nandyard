// Tests of the reader for files of an earlier version.
//   node --experimental-strip-types tests/legacy.test.mjs
import assert from "node:assert/strict";

// Names that every object knows are not renamed, and damaged entries are left to the check.
const { upgradeSetup } = await import("../src/legacy.ts");
{
  const old = { platinen: [{ ref: "H", modul: "hauptplatine" }, { ref: "X", modul: "constructor" }], kabel: [["H.TAKT.Y", "BUS.TAKT"]],
    param: { "H.RAM": { inhalt: [1], toString: 2 } }, schritte: [{ setze: { "H.S0.Y": 1 }, erwarte: { konflikt: 0 } }] };
  const now = upgradeSetup(old);
  assert.deepEqual(now.boards, [{ ref: "H", module: "mainboard" }, { ref: "X", module: "constructor" }]);
  assert.deepEqual(now.wires, [["H.CLK.Y", "BUS.CLK"]]);
  assert.deepEqual(now.params, { "H.RAM": { contents: [1], toString: 2 } });
  assert.deepEqual(now.steps, [{ set: { "H.S0.Y": 1 }, expect: { conflict: 0 } }]);
  assert.equal(upgradeSetup({ platinen: [{ ref: "H", modul: "hauptplatine" }], kabel: [["H.toString.Y", "H.L0.A"]] }).wires[0][0], "H.toString.Y");
  // entries that are null or numbers do not stop the reading
  const damaged = upgradeSetup({ platinen: [null, 5, { ref: "H", modul: 7 }], schritte: [null, 3], programme: [null, { name: "p", schritte: [null] }],
    editor: { kabel: [null], kabelAus: [null, 2] } });
  assert.equal(damaged.boards.length, 3);
  assert.deepEqual(damaged.steps, [null, 3]);
  assert.deepEqual(damaged.editor, { wires: [], disabledWires: [] });
  assert.doesNotThrow(() => upgradeSetup({ platinen: [], editor: 5, param: 5, schritte: [{ setze: 5, erwarte: "x" }] }));
}
console.log("files of an earlier version: all OK");
