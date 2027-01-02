/**
 * Two helpers for learning: "From formula" wires a circuit for formulas out of free gates and chips, and the
 * fault hunt hides a broken wire in a working circuit that has to be found.
 */
import * as bench from "./bench";
import { showList, textDialog } from "./dialogs";
import { $ } from "./dom";
import { onLanguageChange, tr } from "./i18n";
import { logger } from "./log";
import { expand } from "./names.ts";
import { FormulaError, parseFormulas, synthesize, type Supply } from "./synth";
import { truth } from "./truth";

const log = logger("formula");
/** Gate models that can realize a formula, by the operation they perform. */
const GATE_KINDS: Record<string, "and" | "or" | "xor" | "not"> = { AND: "and", OR: "or", XOR: "xor", NOT: "not" };
/** Displays that show a number. */
const DISPLAYS = ["DIGIT", "HEX_DISPLAY", "DECIMAL_DISPLAY"];
/** Chips that a formula can use, and the board of the catalog that has them, by the block they serve for. */
const CHIPS = ["74283", "7485", "74157", "74153", "74151", "74175", "DFF"];
const BOARDS: Record<string, string> = { adder: "M09", comparator: "M09", mux: "M07", register: "M04" };
/** The formula offered when there is nothing better: exclusive or. */
const EXAMPLE = "L0 = S0·¬S1 + ¬S0·S1";
let lastText = "";

/**
 * Collects what the bench offers: switches and buttons as inputs, LEDs and digits as outputs, fixed levels, and
 * the gates and chips no wire touches yet. Units are known by their full reference ("H.S0") and, if no other
 * board has a unit of that name, by the short one ("S0"). Pins that are wired on the board itself cannot be
 * plugged, so a unit that has such pins does not count as free.
 */
function supply(): Supply {
  const taken = new Set<string>(), pins = new Set<string>();
  const words: Record<string, string[]> = {}, chips: Record<string, string[]> = {}, idle: Record<string, number> = {};
  const result: Supply = { inputs: {}, outputs: {}, words, constants: {}, taken, pins, chips, idle, gates: { and: [], or: [], xor: [], not: [] } };
  const wired = new Set(bench.current.wires.flatMap((w) => [w.a.pin, w.b.pin]).map((pin) => pin.split(".").slice(0, 2).join(".")));
  for (const w of bench.current.wires) if (!w.disabled) { taken.add(w.a.pin); taken.add(w.b.pin); }
  const shortNames = new Map<string, number>();
  for (const ref of bench.unitInfo.keys()) { const short = ref.split(".")[1]; shortNames.set(short, (shortNames.get(short) || 0) + 1); }
  const named = <T>(table: Record<string, T>, ref: string, value: T): void => {
    table[ref] = value;
    const short = ref.split(".")[1];
    if (shortNames.get(short) === 1) table[short] = value;
  };
  for (const [ref, unit] of bench.unitInfo) {
    for (const pin of unit.outputs) pins.add(ref + "." + pin);
    if (unit.model === "SWITCH" || unit.model === "BUTTON") { if (unit.outputs.includes("Y")) named(result.inputs, ref, ref + ".Y"); }
    else if (unit.model === "LED" && unit.inputs.length === 1) named(result.outputs, ref, ref + "." + unit.inputs[0]);
    else if (DISPLAYS.includes(unit.model)) {
      const order = (unit.params?.order as string[] | undefined) || unit.inputs;
      if (order.length && order.every((pin) => unit.inputs.includes(pin))) named(words, ref, order.map((pin) => ref + "." + pin));
    }
    else if (unit.model === "CONSTANT" && unit.params) result.constants[unit.params.value ? 1 : 0] = ref + ".Y";
    else if (!wired.has(ref) && !unit.internalCount && unit.outputs.length) {
      const kind = GATE_KINDS[unit.model], inputs = unit.inputs.join(",");
      if (kind && inputs === (kind === "not" ? "A" : "A,B")) result.gates[kind].push(ref);
      if (CHIPS.includes(unit.model)) (chips[unit.model] ||= []).push(ref);
    }
  }
  for (const b of bench.current.boards) {
    const def = bench.layout(b.module).def;
    if (Object.values(def.bus || {}).includes("CLK")) { result.clock = "BUS.CLK"; result.reset = "BUS.RESET"; }
    for (const unit of def.groups.flatMap((group) => group.units)) for (const [name, level] of Object.entries(unit.inputs || {})) for (const pin of expand(name))
      for (let k = 0; k < (unit.count || 1); k++) idle[`${b.ref}.${unit.ref}${"count" in unit ? k + 1 : ""}.${pin}`] = level ? 1 : 0;
  }
  return result;
}

/** Message for an error of a formula, in the language of the user. */
function errorMessage(e: unknown): string {
  if (!(e instanceof FormulaError)) return String(e);
  switch (e.key) {
    case "formula.noOutput": return tr("formula.noOutput", e.detail);
    case "formula.empty": return tr("formula.empty");
    case "formula.syntax": return tr("formula.syntax", e.detail);
    case "formula.noGates": return tr("formula.noGates", e.detail);
    case "formula.unknownInput": return tr("formula.unknownInput", e.detail);
    case "formula.outputTaken": return tr("formula.outputTaken", e.detail);
    case "formula.unknownOutput": return tr("formula.unknownOutput", e.detail);
    case "formula.width": return tr("formula.width", e.detail);
    case "formula.brackets": return tr("formula.brackets", e.detail);
    case "formula.loop": return tr("formula.loop", e.detail);
    case "formula.noClock": return tr("formula.noClock", e.detail);
    case "formula.addBoard": return tr("formula.addBoard", BOARDS[e.detail] || e.detail);
    case "formula.noConstant": return tr("formula.noConstant", e.detail);
    default: return tr("formula.outputTwice", e.detail);
  }
}

/**
 * Wires the circuit for the given formulas.
 * @returns the number of gates and chips used and wires plugged
 * @throws an Error with a readable message if the formulas cannot be built
 */
export function build(text: string): { gates: number; chips: number; wires: number } {
  let plan: ReturnType<typeof synthesize>;
  try { plan = synthesize(parseFormulas(text), supply()); } catch (e) { throw new Error(errorMessage(e), { cause: e }); }
  const added = bench.addWires(plan.wires);
  log.info("built from formula:", plan.gates.length, "gates,", plan.chips.length, "chips,", added, "wires");
  return { gates: plan.gates.length, chips: plan.chips.length, wires: added };
}

/** Opens the dialog for the formulas; it starts with the formulas of the truth table if there is one. */
function open(): void {
  const fromTable = [...document.querySelectorAll(".truth-formulas li")].map((li) => li.textContent || "").join("\n");
  textDialog(tr("formula.title"), tr("formula.help") + "\n\n" + tr("formula.help2"), lastText || (truth.table() && fromTable) || EXAMPLE, (value) => {
    lastText = String(value);
    const done = build(lastText);
    bench.notify(done.chips ? tr("formula.doneChips", done.gates, done.chips, done.wires) : tr("formula.done", done.gates, done.wires));
  }, true);
}
$("b-formula").onclick = open;

// ---------------------------------------------------------------- fault hunt

let attempts = 0;
/** True while a fault is hidden on the bench. */
export const hunting = (): boolean => !!bench.brokenWireNow();

/** Shows on the button whether it starts a hunt or checks the selected wire. */
function showButton(): void {
  const on = hunting();
  $("b-fault").textContent = on ? tr("fault.check") : tr("toolbar.fault");
  $("b-fault").classList.toggle("on", on);
}

/**
 * Hides a fault: one of the wires stops conducting, although it looks the same. A wire is preferred whose
 * failure shows at once in some level, so that there is something to find.
 */
export async function startHunt(): Promise<void> {
  const candidates = bench.current.wires.filter((w) => !w.disabled);
  if (candidates.length < 2) return bench.notify(tr("fault.needWires"));
  for (let i = candidates.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [candidates[i], candidates[j]] = [candidates[j], candidates[i]]; }
  const before = JSON.stringify((await bench.setBrokenWire(null)).levels);
  let chosen = candidates[0];
  for (const wire of candidates.slice(0, 12)) {
    if (JSON.stringify((await bench.setBrokenWire(wire)).levels) !== before) { chosen = wire; break; }
  }
  await bench.setBrokenWire(chosen);
  bench.selectWire(-1);
  attempts = 0;
  log.info("fault hunt started");
  showButton();
  bench.notify(tr("fault.started"));
}

/** Ends the hunt and repairs the wire; with reveal the broken wire is selected so that it can be seen. */
export function endHunt(reveal: boolean): void {
  const broken = bench.brokenWireNow();
  bench.setBrokenWire(null).catch(() => { /* reported in the status line */ });
  if (reveal && broken) { bench.selectWire(bench.current.wires.indexOf(broken)); bench.notify(tr("fault.revealed")); }
  showButton();
}

/** Checks whether the selected wire is the broken one. */
export function checkWire(): void {
  const broken = bench.brokenWireNow(), selected = bench.current.wires[bench.selectedWireIndex()];
  if (!broken) return showButton();
  if (!selected) {
    // Nothing selected: offer to give up.
    showList(tr("fault.title"), [
      { text: tr("fault.keep"), small: tr("fault.started"), action: () => undefined },
      { text: tr("fault.reveal"), action: () => endHunt(true) },
    ]);
    return;
  }
  attempts++;
  if (selected === broken) { endHunt(false); bench.notify(tr("fault.right", attempts)); log.info("fault found after", attempts, "attempts"); }
  else bench.notify(tr("fault.wrong"));
}

$("b-fault").onclick = () => { if (hunting()) checkWire(); else startHunt().catch((error) => log.warn("no fault hunt without the engine", error)); };
// Loading another bench or undoing removes the broken wire from the bench; the hunt is over then.
bench.onBench.push(showButton);
bench.onWires.push(showButton);
onLanguageChange(showButton);
showButton();
