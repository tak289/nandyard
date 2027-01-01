/** Timing diagram: records the levels of chosen pins over the last steps and draws them. */
import { current, notify, onBench, onExport, onSelection, onState, pinOf, save, selectedPin, state, unitInfo } from "./bench";
import { $, el, fileName } from "./dom";
import * as panes from "./panes";
import { tr } from "./i18n";
import { INPUT_MODELS, OUTPUT_MODELS, pinLabel } from "./layout";
import { expand } from "./names";
import { logger } from "./log";
import type { EditorData, EngineMessage, Setup } from "./types";

const log = logger("timing");

/** Recorded points kept, row height, width of the name column, width of one point, most signals, most rows shown by default. */
const MAX_POINTS = 400, ROW = 26, NAME_W = 236, STEP_W = 10, LIMIT = 24, VISIBLE = 12;
const BUS_CLOCK = "BUS.CLK";
type Level = number | null;

export const timing = {
  /** Recorded pins such as "H.FF1.Q" or "BUS.CLK". */
  signals: [] as string[],
  /** One list of levels per point in time, in the order of signals. */
  data: [] as Level[][],
  /** Hidden signals: not drawn, but still recorded. */
  hidden: new Set<string>(),

  isOpen(): boolean { return panes.isOpen("timing"); },

  show(open: boolean): void { panes.show("timing", open); },

  /** Adds the pin that is selected on the bench. */
  addSelected(): void {
    if (!selectedPin) return notify(tr("timing.selectPinFirst"));
    const pin = pinOf(selectedPin);
    if (this.signals.includes(pin)) return notify(tr("timing.alreadyRecorded", pin));
    if (this.signals.length >= LIMIT) return notify(tr("timing.tooMany", LIMIT));
    this.signals.push(pin);
    this.data.forEach((point) => point.push(null));
    this.draw(); save(); this.updateButton();
  },

  /**
   * Adds all wired pins of one kind.
   * @param kind "inputs": switches, buttons, clock and sensors; "outputs": LEDs and displays
   */
  addGroup(kind: "inputs" | "outputs"): void {
    const wired = new Set<string>();
    for (const wire of current.wires) { wired.add(wire.a.pin); wired.add(wire.b.pin); }
    const found: string[] = [];
    for (const [ref, unit] of unitInfo) {
      const matches = kind === "inputs" ? INPUT_MODELS.includes(unit.model) && unit.model !== "CONSTANT" : OUTPUT_MODELS.includes(unit.model);
      if (!matches) continue;
      // An input part is watched at its outputs, a display at its inputs.
      for (const pin of kind === "inputs" ? unit.outputs : unit.inputs) {
        const name = ref + "." + pin;
        if (wired.has(name) && !this.signals.includes(name) && !found.includes(name)) found.push(name);
      }
    }
    // The clock on the bus counts as an input if something is wired to it.
    if (kind === "inputs" && state && BUS_CLOCK in state.levels && !this.signals.includes(BUS_CLOCK)
        && (wired.has(BUS_CLOCK) || wired.has("BUS.NCLK"))) found.unshift(BUS_CLOCK);
    if (!found.length) return notify(tr(kind === "inputs" ? "timing.noMoreInputs" : "timing.noMoreOutputs"));
    const room = LIMIT - this.signals.length;
    if (room <= 0) return notify(tr("timing.tooMany", LIMIT));
    for (const name of found.slice(0, room)) { this.signals.push(name); this.data.forEach((point) => point.push(null)); }
    if (found.length > room) notify(tr("timing.partlyAdded", room, found.length, LIMIT));
    this.draw(); save();
  },

  /** The text of the add button shows which pin would be added. */
  updateButton(): void {
    const button = $("timing-add");
    button.textContent = selectedPin ? "+ " + pinOf(selectedPin) : tr("timing.addPin");
    button.classList.toggle("on", !!selectedPin && !this.signals.includes(pinOf(selectedPin)));
  },

  /** Removes signal i together with its recorded levels. */
  remove(i: number): void {
    this.hidden.delete(this.signals[i]);
    this.signals.splice(i, 1);
    this.data.forEach((point) => point.splice(i, 1));
    this.draw(); save();
  },

  /**
   * Moves signal i by one visible row.
   * @param direction -1 for up, +1 for down
   */
  moveBy(i: number, direction: number): void {
    let j = i + direction;
    while (j >= 0 && j < this.signals.length && this.hidden.has(this.signals[j])) j += direction;
    if (j < 0 || j >= this.signals.length) return;
    const swap = <T>(list: T[]) => { const x = list[i]; list[i] = list[j]; list[j] = x; };
    swap(this.signals); this.data.forEach(swap);
    this.draw(); save();
  },

  /** Puts the signal at position i to position j (dragging its name); the others close up. */
  moveTo(i: number, j: number): void {
    if (i === j || j < 0 || j >= this.signals.length) return;
    const move = <T>(list: T[]) => { list.splice(j, 0, list.splice(i, 1)[0]); };
    move(this.signals); this.data.forEach(move);
    this.draw(); save();
  },

  /** Hides a signal or shows it again. A hidden signal leaves the picture but is still recorded. */
  setHidden(name: string, hide: boolean): void {
    if (hide) this.hidden.add(name); else this.hidden.delete(name);
    this.draw(); save();
  },

  /** Forgets everything recorded; the signals stay. */
  clear(): void { this.data = []; this.draw(); },

  /** Adds the diagram to the editor section, for export, share link and the copy stored in the browser. */
  store(editor: EditorData): void {
    if (this.signals.length) editor.timing = this.signals.slice();
    const hidden = this.signals.filter((s) => this.hidden.has(s));
    if (hidden.length) editor.timingHidden = hidden;
    if (this.isOpen()) editor.timingOpen = true;
  },

  /**
   * Proposes signals for a setup from its test steps: first what the steps operate, then what they check.
   * @returns the signals, and those among them that start hidden because the picture would get too full
   */
  suggest(setup: Setup): { list: string[]; hidden: Set<string> } {
    const inputs: string[] = [], outputs: string[] = [];
    /** Adds the pins meant by a target of a step, which may be a pin, a vector or a whole unit. */
    const collect = (target: string, into: string[]) => {
      if (typeof target !== "string" || target === "conflict") return;
      for (const name of expand(target)) {
        if (name.startsWith("BUS.")) { into.push(name); continue; }
        const unit = unitInfo.get(name);
        if (unit) {
          // A whole part is named: switches stand for their output, displays for their inputs.
          if (INPUT_MODELS.includes(unit.model)) for (const p of unit.outputs) into.push(name + "." + p);
          else if (OUTPUT_MODELS.includes(unit.model)) for (const p of unit.inputs) into.push(name + "." + p);
          continue;
        }
        const dot = name.lastIndexOf("."), owner = unitInfo.get(name.slice(0, dot));
        if (owner && (owner.inputs.includes(name.slice(dot + 1)) || owner.outputs.includes(name.slice(dot + 1)))) into.push(name);
      }
    };
    let clocked = false;
    for (const step of setup.steps || []) {
      if (step.clock) clocked = true;
      for (const target in step.set || {}) collect(target, inputs);
      if (step.press) collect(step.press, inputs);
      for (const target in step.expect || {}) collect(target, outputs);
    }
    const wired = new Set<string>();
    for (const wire of current.wires) { wired.add(wire.a.pin); wired.add(wire.b.pin); }
    if (clocked) inputs.unshift(BUS_CLOCK);
    // Switches and LEDs only count if a wire is plugged into them.
    const isControl = (name: string) => { const unit = unitInfo.get(name.slice(0, name.lastIndexOf("."))); return !!unit && (INPUT_MODELS.includes(unit.model) || OUTPUT_MODELS.includes(unit.model)); };
    const list = [...new Set([...inputs, ...outputs])].filter((n) => n.startsWith("BUS.") || wired.has(n) || !isControl(n)).slice(0, LIMIT);
    // If not everything fits, the clock, a few inputs and the outputs stay visible; the rest is recorded hidden.
    const hidden = new Set<string>();
    if (list.length > VISIBLE) {
      const isInput = new Set(inputs);
      const outs = list.filter((n) => !isInput.has(n)), ins = list.filter((n) => isInput.has(n));
      const inputRoom = Math.max(4, VISIBLE - outs.length);
      ins.slice(inputRoom).forEach((n) => hidden.add(n));
      outs.slice(Math.max(0, VISIBLE - Math.min(ins.length, inputRoom))).forEach((n) => hidden.add(n));
    }
    return { list, hidden };
  },

  /**
   * Records a new point from an engine answer. Clock, waiting and test steps always count as time passing;
   * anything else, such as flipping a switch, only adds a point if a level changed.
   */
  record(message: EngineMessage): void {
    if (message.t !== "state" || !this.signals.length) return;
    const levels: Level[] = this.signals.map((s) => (s in message.state.levels ? message.state.levels[s] : null));
    const last = this.data[this.data.length - 1];
    const timePassed = message.kind === "clock" || message.kind === "wait" || message.kind === "step";
    if (!timePassed && last && last.every((v, i) => v === levels[i])) return;
    this.data.push(levels);
    if (this.data.length > MAX_POINTS) this.data.shift();
    if (this.isOpen()) this.draw();
  },

  /**
   * The recorded diagram as data in the format "bitbench-timing", version 2, as tools/timing.py writes it:
   * one row per visible signal and the list of connections. What was recorded has no steps, so there is one
   * section over the whole time, and `recorded` marks the origin.
   */
  exportData(): Record<string, unknown> {
    /** Splits a pin into the parts of the format: board, unit, label and model. */
    const describe = (pin: string) => {
      if (pin.startsWith("BUS.")) return { pin, board: "", unit: "BUS", label: pin.slice(4), group: "Bus" };
      const ref = pin.slice(0, pin.lastIndexOf(".")), name = pin.slice(ref.length + 1), unit = unitInfo.get(ref);
      const dot = ref.indexOf(".");
      return { pin, board: ref.slice(0, dot), unit: ref.slice(dot + 1), label: pinLabel(name, unit?.labels), group: "", model: unit?.model || "" };
    };
    const signals = this.signals.map((source, i) => ({ source, i })).filter((s) => !this.hidden.has(s.source)).map(({ source, i }) => {
      const parts = describe(source), model = "model" in parts ? parts.model : "";
      const role = source === BUS_CLOCK || source === "BUS.NCLK" || model === "CLOCK" ? "clock"
        : INPUT_MODELS.includes(model || "") ? "input" : OUTPUT_MODELS.includes(model || "") ? "output" : "internal";
      // A part with a single pin of interest is named by its unit alone, as in the tool.
      const single = role === "input" || role === "clock" || (role === "output" && (unitInfo.get(source.slice(0, source.lastIndexOf(".")))?.inputs.length || 0) === 1);
      const name = parts.unit === "BUS" ? parts.label : single ? parts.unit : parts.unit + " " + parts.label;
      return { name, source, role, values: this.data.map((point) => (point[i] === null || point[i] === undefined ? "Z" : String(point[i] ? 1 : 0))).join("") };
    });
    return {
      format: "bitbench-timing", version: 2, recorded: true,
      example: current.meta.name || "", code: current.meta.code || "", title: current.meta.title || "",
      signals,
      sections: this.data.length ? [{ step: 1, from: 0, to: this.data.length, passed: null }] : [],
      connections: current.wires.filter((w) => !w.disabled).map((w) => ({ from: describe(w.a.pin), to: describe(w.b.pin) })),
    };
  },

  /** Offers the recorded diagram as a JSON file. */
  exportFile(): void {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(this.exportData(), null, 1) + "\n"], { type: "application/json" }));
    a.download = fileName(current.meta.name, ".timing.json");
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    log.info("timing data exported:", this.signals.length, "signals,", this.data.length, "points");
  },

  /** Draws the diagram: one row per visible signal with its buttons, name and trace. */
  draw(): void {
    if (!this.isOpen()) return;
    const svg = $("timing-chart") as unknown as SVGSVGElement, width = $("p-timing").clientWidth - 8;
    // Only as many of the newest points as fit beside the names.
    const fitting = Math.max(2, Math.floor((width - NAME_W - 10) / STEP_W));
    const data = this.data.slice(-fitting);
    const rows = this.signals.map((_, i) => i).filter((i) => !this.hidden.has(this.signals[i]));
    svg.replaceChildren();
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(Math.max(1, rows.length) * ROW + 6));
    this.drawHidden();
    if (!this.signals.length) { el("text", { x: 10, y: 20 }, svg, tr("timing.empty")); return; }
    if (!rows.length) { el("text", { x: 10, y: 20 }, svg, tr("timing.allHidden")); return; }

    /** A small button in front of a row; without a symbol it shows an eye (hide). */
    const button = (kind: string, x: number, y0: number, i: number, symbol: string, title: string) => {
      const g = el("g", { class: "timing-button control screen-only", "data-kind": kind, "data-index": i }, svg);
      el("rect", { x, y: y0 + 3, width: 20, height: 18, rx: 4 }, g);
      if (symbol) el("text", { class: "t14", x: x + 10, y: y0 + 17, "text-anchor": "middle" }, g, symbol);
      else {
        el("path", { class: "timing-eye", d: `M${x + 3} ${y0 + 12}Q${x + 10} ${y0 + 4} ${x + 17} ${y0 + 12}Q${x + 10} ${y0 + 20} ${x + 3} ${y0 + 12}Z` }, g);
        el("circle", { class: "timing-pupil", cx: x + 10, cy: y0 + 12, r: 2.2 }, g);
      }
      el("title", {}, g, title);
    };

    rows.forEach((i, row) => {
      const y0 = row * ROW + 4, high = y0 + 4, low = y0 + ROW - 6;
      button("remove", 2, y0, i, "✕", tr("timing.remove"));
      button("hide", 24, y0, i, "", tr("timing.hide"));
      if (row > 0) button("up", 46, y0, i, "▲", tr("timing.moveUp"));
      if (row < rows.length - 1) button("down", 68, y0, i, "▼", tr("timing.moveDown"));
      el("text", { class: "timing-name", x: 94, y: y0 + 17, "data-index": i, "data-row": row }, svg, this.signals[i]);
      el("line", { class: "timing-grid", x1: NAME_W, x2: width, y1: low + 3, y2: low + 3 }, svg);
      // The trace: a horizontal piece per point, with a vertical edge where the level changes.
      // Points without a level (the signal was added later) leave a gap.
      let d = "";
      let previous: Level = null;
      data.forEach((point, k) => {
        const level = point[i], x = NAME_W + k * STEP_W;
        if (level === null || level === undefined) { previous = null; return; }
        const y = level ? high : low;
        d += previous === null ? `M${x} ${y}` : `L${x} ${previous ? high : low}L${x} ${y}`;
        d += `L${x + STEP_W} ${y}`;
        previous = level;
      });
      if (d) el("path", { class: "timing-trace" + (data.length && data[data.length - 1][i] ? " high" : ""), d }, svg);
    });
  },

  /** Lists the hidden signals below the picture; a tap on one shows it again. */
  drawHidden(): void {
    const box = $("timing-hidden");
    const names = this.signals.filter((n) => this.hidden.has(n));
    box.replaceChildren();
    box.hidden = !names.length;
    if (!names.length) return;
    const label = document.createElement("span"); label.textContent = tr("timing.hiddenLabel"); box.append(label);
    for (const name of names) {
      const b = document.createElement("button");
      b.textContent = name; b.dataset.name = name; b.title = tr("timing.showAgain");
      box.append(b);
    }
    if (names.length > 1) { const b = document.createElement("button"); b.textContent = tr("timing.showAll"); b.dataset.name = "*"; box.append(b); }
  },
};

$("timing-add").onclick = () => timing.addSelected();
$("timing-inputs").onclick = () => timing.addGroup("inputs");
$("timing-outputs").onclick = () => timing.addGroup("outputs");
$("timing-clear").onclick = () => timing.clear();
panes.register({
  id: "timing", title: "toolbar.timing", element: $("p-timing"), button: $("b-timing"), dock: "bottom",
  onToggle: (visible) => {
    // An empty diagram starts with the clock, so that something is recorded right away.
    if (visible && !timing.signals.length && state && BUS_CLOCK in state.levels) timing.signals.push(BUS_CLOCK);
    timing.draw(); save();
  },
});
panes.onResize.push(() => { if (timing.isOpen()) timing.draw(); });
$("timing-chart").addEventListener("click", (e) => {
  const target = e.target instanceof Element ? e.target.closest<SVGElement>(".timing-button") : null;
  if (!target) return;
  const i = Number(target.dataset.index), kind = target.dataset.kind;
  if (kind === "remove") timing.remove(i);
  else if (kind === "hide") timing.setHidden(timing.signals[i], true);
  else timing.moveBy(i, kind === "up" ? -1 : 1);
});
$("timing-hidden").addEventListener("click", (e) => {
  const name = e.target instanceof HTMLElement ? e.target.dataset.name : undefined;
  if (!name) return;
  if (name === "*") { timing.hidden.clear(); timing.draw(); save(); } else timing.setHidden(name, false);
});

// Changing the order by dragging a name up or down.
{
  let dragging: { index: number; row: number; y: number; targetRow: number } | null = null;
  const chart = $("timing-chart");
  chart.addEventListener("pointerdown", (e) => {
    const target = e.target instanceof Element ? e.target.closest<SVGElement>(".timing-name") : null;
    if (!target) return;
    dragging = { index: Number(target.dataset.index), row: Number(target.dataset.row), y: e.clientY, targetRow: Number(target.dataset.row) };
    chart.setPointerCapture(e.pointerId); e.preventDefault();
  });
  chart.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    dragging.targetRow = dragging.row + Math.round((e.clientY - dragging.y) / ROW);
    chart.classList.add("dragging");
  });
  chart.addEventListener("pointerup", () => {
    if (!dragging) return;
    const d = dragging; dragging = null; chart.classList.remove("dragging");
    // Rows count only visible signals, so translate the row back to a position in the full list.
    const visible = timing.signals.map((_, i) => i).filter((i) => !timing.hidden.has(timing.signals[i]));
    const row = Math.max(0, Math.min(visible.length - 1, d.targetRow));
    if (row !== d.row) timing.moveTo(d.index, visible[row]);
  });
  chart.addEventListener("pointercancel", () => { dragging = null; chart.classList.remove("dragging"); });
}
window.addEventListener("resize", () => timing.draw());
onState.push((message) => timing.record(message));
onSelection.push(() => timing.updateButton());
onExport.push((editor) => timing.store(editor));
onBench.push((setup, options) => {
  if (options.keep) return;
  const editor = setup.editor || {};
  const names = (list: unknown): string[] => (Array.isArray(list) ? list.filter((s): s is string => typeof s === "string" && s.length < 80) : []);
  if (Array.isArray(editor.timing)) {
    timing.signals = [...new Set(names(editor.timing))].slice(0, LIMIT);
    timing.hidden = new Set(names(editor.timingHidden).filter((s) => timing.signals.includes(s)));
  } else {
    // Examples and files without a diagram get a proposal from their test steps.
    const proposal = timing.suggest(setup);
    timing.signals = proposal.list; timing.hidden = proposal.hidden;
    log.debug("suggested signals", proposal.list.length, "hidden", proposal.hidden.size);
  }
  timing.data = [];
  if ("timingOpen" in editor || Array.isArray(editor.timing)) panes.show("timing", !!editor.timingOpen);
  timing.draw();
});
