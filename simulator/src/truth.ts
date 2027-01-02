/**
 * Truth table pane: tries every combination of the wired switches and buttons, notes the levels of the wired
 * LEDs and shows the table together with a shortest formula for every output.
 */
import * as bench from "./bench";
import { $, fileName, html } from "./dom";
import { onLanguageChange, tr } from "./i18n";
import { shareLink } from "./dialogs";
import { formula, karnaugh, minimize } from "./logic";
import { logger } from "./log";
import * as panes from "./panes";
import type { TruthTarget } from "./types";

const log = logger("truth");
/** More inputs would give a table too long to read. */
const MAX_INPUTS = 8;
/** Formulas are worked out up to this number of inputs. */
const MAX_FORMULA_INPUTS = 6;
/** Karnaugh maps are drawn for this many inputs. */
const MIN_MAP_INPUTS = 2, MAX_MAP_INPUTS = 4;

/** A finished table: pin names and one row of levels per input combination. */
interface Table { inputs: string[]; outputs: string[]; rows: number[][]; memory: boolean }
let table: Table | null = null, running = false;

/** The unit a pin belongs to: "H.S0.Y" -> "H.S0". */
const unitOf = (pin: string): string => pin.split(".").slice(0, 2).join(".");
/** Short name of a unit for headings and formulas: "H.S0" -> "S0", but the board stays if there are several. */
const shortName = (unit: string): string => (bench.current.boards.length > 1 ? unit : unit.split(".")[1]);

/** The wired switches and buttons, and the wired LED pins, in the order of the boards. */
function findPins(): { inputs: string[]; outputs: string[] } {
  const inputs = new Set<string>(), outputs = new Set<string>();
  const wired = new Set(bench.current.wires.filter((w) => !w.disabled).flatMap((w) => [w.a.pin, w.b.pin]));
  for (const [ref, unit] of bench.unitInfo) {
    if ((unit.model === "SWITCH" || unit.model === "BUTTON") && [...wired].some((pin) => unitOf(pin) === ref)) inputs.add(ref);
    if (unit.model === "LED") for (const pin of wired) if (unitOf(pin) === ref) outputs.add(pin);
  }
  return { inputs: [...inputs], outputs: [...outputs] };
}

/** Sets all inputs to the bits of a row number (first input = highest bit) and returns the output levels. */
async function measure(inputs: string[], outputs: string[], row: number): Promise<number[]> {
  const { levels } = (await bench.ask({ t: "inputs", values: Object.fromEntries(inputs.map((ref, i) => [ref, (row >> (inputs.length - 1 - i)) & 1])) })).state;
  return outputs.map((pin) => (levels[pin] ? 1 : 0));
}

export const truth = {
  isOpen(): boolean { return panes.isOpen("truth"); },
  /** The table determined last, for tests. */
  table(): Table | null { return table; },

  /** Tries all combinations, then puts the switches back as they were. */
  async run(): Promise<void> {
    if (running) return;
    const { inputs, outputs } = findPins();
    table = null;
    if (!inputs.length || !outputs.length) return this.draw(tr("truth.empty"));
    if (inputs.length > MAX_INPUTS) return this.draw(tr("truth.tooMany", MAX_INPUTS, inputs.length));
    running = true;
    try {
      // What the switches show once everything sent before has been worked off.
      const { units } = (await bench.ask({ t: "inputs", values: {} })).state, before = inputs.map((ref) => (units[ref]?.Y ? 1 : 0));
      const count = 1 << inputs.length, rows: number[][] = [];
      for (let row = 0; row < count; row++) rows.push(await measure(inputs, outputs, row));
      // A circuit that remembers something answers differently when a combination follows another one. So
      // the combinations are tried again in other orders: backwards, and in Gray code in both directions,
      // where neighbours differ in a single input.
      const gray = Array.from({ length: count }, (_, i) => i ^ (i >> 1));
      const orders = [Array.from({ length: count }, (_, i) => count - 1 - i), [gray[count - 1], ...gray], [gray[0], ...gray.slice().reverse()]];
      let memory = false;
      for (const order of orders) {
        for (const row of order) {
          const levels = await measure(inputs, outputs, row);
          if (levels.some((level, i) => level !== rows[row][i])) memory = true;
        }
        if (memory) break;
      }
      await bench.ask({ t: "inputs", values: Object.fromEntries(inputs.map((ref, i) => [ref, before[i]])) });
      table = { inputs, outputs, rows, memory };
      log.info("truth table:", inputs.length, "inputs,", outputs.length, "outputs", memory ? "(circuit has memory)" : "");
    } catch (error) { log.warn("truth table not determined", error); } finally { running = false; }
    this.draw();
  },

  /** The target table of the exercise, if the setup has one. */
  target(): TruthTarget | null {
    const t = bench.current.meta.target;
    return t && Array.isArray(t.inputs) && Array.isArray(t.outputs) && Array.isArray(t.rows) && t.rows.length === 1 << t.inputs.length && t.rows.every(Array.isArray)
      && [...t.inputs, ...t.outputs].every((pin) => typeof pin === "string") ? t : null;
  },

  /** Makes the table determined last the goal of an exercise, or removes the goal. */
  setTarget(on: boolean): void {
    if (on && (!table || table.memory)) return;
    bench.remember();
    if (on && table) bench.current.meta.target = { inputs: [...table.inputs], outputs: [...table.outputs], rows: table.rows.map((row) => [...row]) };
    else delete bench.current.meta.target;
    bench.save();
    log.info(on ? "target table set" : "target table removed");
    this.draw();
  },

  /**
   * Compares the determined table with the target.
   * @returns null without a target or table; otherwise the pins the target names but the table lacks, and
   *          per row and target output whether the level is right
   */
  compare(): { missing: string[]; right: boolean[][]; correctRows: number } | null {
    const goal = this.target();
    if (!goal || !table) return null;
    const t = table;
    const missing = [...goal.inputs.filter((ref) => !t.inputs.includes(ref)), ...goal.outputs.filter((pin) => !t.outputs.includes(pin))];
    // Further wired switches would change the row numbers, so they count as a difference as well.
    const extra = t.inputs.filter((ref) => !goal.inputs.includes(ref));
    if (missing.length || extra.length) return { missing: missing.length ? missing : extra, right: [], correctRows: 0 };
    // The inputs may stand in another order in the table than in the target.
    const position = goal.inputs.map((ref) => t.inputs.indexOf(ref)), n = goal.inputs.length;
    const right = goal.rows.map((levels, goalRow) => {
      let row = 0;
      position.forEach((at, i) => { if ((goalRow >> (n - 1 - i)) & 1) row |= 1 << (n - 1 - at); });
      return levels.map((level, i) => t.rows[row][t.outputs.indexOf(goal.outputs[i])] === level);
    });
    return { missing: [], right, correctRows: right.filter((row) => row.every(Boolean)).length };
  },

  /** Shows the table, the formulas and notes; or only a message. */
  draw(message?: string): void {
    const content = $("truth-content"), goal = this.target();
    $<HTMLButtonElement>("truth-csv").disabled = !table;
    $<HTMLButtonElement>("truth-target").disabled = !goal && (!table || table.memory);
    $("truth-target").textContent = goal ? tr("truth.clearTarget") : tr("truth.setTarget");
    $("truth-task").hidden = !goal;
    // Without a determined table the pane shows the hint, or the target as the task to solve.
    const shown: Table | null = table || (goal ? { ...goal, memory: false } : null);
    if (message || !shown) { content.replaceChildren(html("p", { class: "small" }, null, message || tr("truth.hint"))); return; }
    const t = shown, names = t.inputs.map(shortName), outputNames = t.outputs.map((pin) => shortName(unitOf(pin)));
    const result = this.compare(), parts: HTMLElement[] = [];
    if (!table) parts.push(html("p", { class: "truth-note" }, null, tr("truth.targetTask")));
    else if (result && result.missing.length) parts.push(html("p", { class: "truth-note" }, null, tr("truth.targetPins", result.missing.map((pin) => shortName(unitOf(pin))).join(", "))));
    else if (result) parts.push(html("p", { class: result.correctRows === t.rows.length ? "truth-right" : "truth-wrong", id: "truth-result" }, null,
      result.correctRows === t.rows.length ? tr("truth.allCorrect") : tr("truth.someWrong", result.correctRows, t.rows.length)));
    // Cells of the determined table that differ from the target are marked; the comparison is by pin name.
    const goalRows = result && !result.missing.length && goal ? goal : null;
    const wrong = (row: number, output: number): boolean => {
      if (!goalRows || !result) return false;
      const position = goalRows.inputs.map((ref) => t.inputs.indexOf(ref)), n = names.length;
      let goalRow = 0;
      position.forEach((at, i) => { if ((row >> (n - 1 - at)) & 1) goalRow |= 1 << (n - 1 - i); });
      const column = goalRows.outputs.indexOf(t.outputs[output]);
      return column >= 0 && !result.right[goalRow][column];
    };
    const grid = html("table", { class: "truth-table" }), head = html("tr", null, html("thead", null, grid));
    for (const name of names) html("th", null, head, name);
    outputNames.forEach((name, i) => html("th", { class: i ? "out" : "out first" }, head, name));
    const body = html("tbody", null, grid);
    t.rows.forEach((levels, row) => {
      const line = html("tr", null, body);
      names.forEach((_, i) => html("td", null, line, String((row >> (names.length - 1 - i)) & 1)));
      levels.forEach((level, i) => html("td", { class: (i ? "out" : "out first") + (level ? " high" : "") + (wrong(row, i) ? " wrong" : "") }, line, String(level)));
    });
    if (t.memory) parts.push(html("p", { class: "truth-note" }, null, tr("truth.memory")));
    parts.push(grid);
    if (t.inputs.length <= MAX_FORMULA_INPUTS && !t.memory) {
      parts.push(html("h3", null, null, tr("truth.formulas")));
      const list = html("ul", { class: "truth-formulas" });
      outputNames.forEach((name, i) => {
        const minterms = t.rows.flatMap((levels, row) => (levels[i] ? [row] : []));
        html("li", null, list, name + " = " + formula(minimize(names.length, minterms), names));
      });
      parts.push(list);
    }
    if (names.length >= MIN_MAP_INPUTS && names.length <= MAX_MAP_INPUTS && !t.memory) {
      parts.push(html("h3", null, null, tr("truth.maps")));
      const maps = html("div", { class: "truth-maps" }), map = karnaugh(names.length);
      const code = (value: number, bitCount: number) => value.toString(2).padStart(bitCount, "0");
      outputNames.forEach((name, output) => {
        const one = html("table", { class: "truth-map" }, maps);
        html("caption", null, one, name);
        const top = html("tr", null, one);
        // The corner names the variables of the rows and of the columns.
        html("th", { class: "corner" }, top, names.slice(0, map.rowBits).join("") + " \\ " + names.slice(map.rowBits).join(""));
        for (const column of map.columns) html("th", null, top, code(column, map.columnBits));
        for (const rowBitsValue of map.rows) {
          const line = html("tr", null, one);
          html("th", null, line, code(rowBitsValue, map.rowBits));
          for (const column of map.columns) {
            const level = t.rows[(rowBitsValue << map.columnBits) | column][output];
            html("td", { class: level ? "high" : "" }, line, String(level));
          }
        }
      });
      parts.push(maps);
    }
    content.replaceChildren(...parts);
  },

  /** The table as CSV text with a heading line. */
  csv(): string {
    if (!table) return "";
    const t = table, n = t.inputs.length;
    const lines = [[...t.inputs.map(shortName), ...t.outputs.map((pin) => shortName(unitOf(pin)))].join(";")];
    t.rows.forEach((levels, row) => lines.push([...t.inputs.map((_, i) => (row >> (n - 1 - i)) & 1), ...levels].join(";")));
    return lines.join("\n") + "\n";
  },

  /** Offers the table as a CSV file. */
  saveCsv(): void {
    if (!table) return;
    const a = html("a", { download: fileName(bench.current.meta.name, ".csv", "-truth-table") });
    a.href = URL.createObjectURL(new Blob([this.csv()], { type: "text/csv" }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
};

$("truth-run").onclick = () => { void truth.run(); };
$("truth-csv").onclick = () => truth.saveCsv();
$("truth-target").onclick = () => truth.setTarget(!truth.target());
$("truth-task").onclick = () => { void shareLink(true); };
// A changed circuit makes the table outdated.
const outdated = (): void => { if (running) return; table = null; if (truth.isOpen()) truth.draw(); };
bench.onWires.push(outdated);
bench.onBench.push(outdated);
onLanguageChange(() => { if (truth.isOpen()) truth.draw(); });
panes.register({ id: "truth", title: "toolbar.truth", element: $("p-truth"), button: $("b-truth"), dock: "right", onToggle: () => truth.draw() });
