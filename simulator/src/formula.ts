/**
 * Two helpers for learning: "From formula" wires a circuit for Boolean formulas out of free gates, and the
 * fault hunt hides a broken wire in a working circuit that has to be found.
 */
import * as bench from "./bench";
import { showList, textDialog } from "./dialogs";
import { $ } from "./dom";
import { onLanguageChange, tr } from "./i18n";
import { logger } from "./log";
import { FormulaError, parseFormulas, synthesize, type Supply } from "./synth";
import { truth } from "./truth";

const log = logger("formula");
/** Gate models that can realize a formula, by the operation they perform. */
const GATE_KINDS: Record<string, "and" | "or" | "xor" | "not"> = { AND: "and", OR: "or", XOR: "xor", NOT: "not" };
/** The formula offered when there is nothing better: exclusive or. */
const EXAMPLE = "L0 = S0·¬S1 + ¬S0·S1";
let lastText = "";

/**
 * Collects what the bench offers: switches and buttons as inputs, LEDs as outputs, fixed levels and the
 * gates no wire touches yet. Units are known by their full reference ("H.S0") and, if no other board has a
 * unit of that name, by the short one ("S0").
 */
function supply(): Supply {
  const taken = new Set<string>();
  const result: Supply = { inputs: {}, outputs: {}, constants: {}, taken, gates: { and: [], or: [], xor: [], not: [] } };
  const wired = new Set(bench.current.wires.flatMap((w) => [w.a.pin, w.b.pin]).map((pin) => pin.split(".").slice(0, 2).join(".")));
  for (const w of bench.current.wires) if (!w.disabled) { taken.add(w.a.pin); taken.add(w.b.pin); }
  const shortNames = new Map<string, number>();
  for (const ref of bench.unitInfo.keys()) { const short = ref.split(".")[1]; shortNames.set(short, (shortNames.get(short) || 0) + 1); }
  const named = (table: Record<string, string>, ref: string, pin: string): void => {
    table[ref] = pin;
    const short = ref.split(".")[1];
    if (shortNames.get(short) === 1) table[short] = pin;
  };
  for (const [ref, unit] of bench.unitInfo) {
    if (unit.model === "SWITCH" || unit.model === "BUTTON") named(result.inputs, ref, ref + ".Y");
    else if (unit.model === "LED" && unit.inputs.length === 1) named(result.outputs, ref, ref + "." + unit.inputs[0]);
    else if (unit.model === "CONSTANT" && unit.params) result.constants[unit.params.value ? 1 : 0] = ref + ".Y";
    else {
      const kind = GATE_KINDS[unit.model], inputs = unit.inputs.join(",");
      if (kind && !wired.has(ref) && inputs === (kind === "not" ? "A" : "A,B")) result.gates[kind].push(ref);
    }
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
    case "formula.noConstant": return tr("formula.noConstant", e.detail);
    default: return tr("formula.outputTwice", e.detail);
  }
}

/**
 * Wires the circuit for the given formulas.
 * @returns the number of gates used and wires plugged
 * @throws an Error with a readable message if the formulas cannot be built
 */
export function build(text: string): { gates: number; wires: number } {
  let plan: ReturnType<typeof synthesize>;
  try { plan = synthesize(parseFormulas(text), supply()); } catch (e) { throw new Error(errorMessage(e)); }
  const added = bench.addWires(plan.wires);
  log.info("built from formula:", plan.gates.length, "gates,", added, "wires");
  return { gates: plan.gates.length, wires: added };
}

/** Opens the dialog for the formulas; it starts with the formulas of the truth table if there is one. */
function open(): void {
  const fromTable = [...document.querySelectorAll(".truth-formulas li")].map((li) => li.textContent || "").join("\n");
  textDialog(tr("formula.title"), tr("formula.help"), lastText || (truth.table() && fromTable) || EXAMPLE, (value) => {
    lastText = String(value);
    const done = build(lastText);
    bench.notify(tr("formula.done", done.gates, done.wires));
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

/** Resolves when the engine has worked off all commands. */
function settled(): Promise<void> {
  return new Promise((resolve) => {
    const check = () => (bench.pendingCommands() ? setTimeout(check, 15) : resolve());
    setTimeout(check, 15);
  });
}

/**
 * Hides a fault: one of the wires stops conducting, although it looks the same. A wire is preferred whose
 * failure shows at once in some level, so that there is something to find.
 */
export async function startHunt(): Promise<void> {
  const candidates = bench.current.wires.filter((w) => !w.disabled);
  if (candidates.length < 2) return bench.notify(tr("fault.needWires"));
  for (let i = candidates.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [candidates[i], candidates[j]] = [candidates[j], candidates[i]]; }
  await settled();
  const before = JSON.stringify(bench.state ? bench.state.levels : {});
  let chosen = candidates[0];
  for (const wire of candidates.slice(0, 12)) {
    bench.setBrokenWire(wire);
    await settled();
    if (JSON.stringify(bench.state ? bench.state.levels : {}) !== before) { chosen = wire; break; }
  }
  bench.setBrokenWire(chosen);
  bench.selectWire(-1);
  attempts = 0;
  log.info("fault hunt started");
  showButton();
  bench.notify(tr("fault.started"));
}

/** Ends the hunt and repairs the wire; with reveal the broken wire is selected so that it can be seen. */
export function endHunt(reveal: boolean): void {
  const broken = bench.brokenWireNow();
  bench.setBrokenWire(null);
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

$("b-fault").onclick = () => { if (hunting()) checkWire(); else void startHunt(); };
// Loading another bench or undoing removes the broken wire from the bench; the hunt is over then.
bench.onBench.push(showButton);
bench.onWires.push(showButton);
onLanguageChange(showButton);
showButton();
