/**
 * Test steps of a setup: check all of them at once, or demonstrate them one by one on the bench.
 * The pane also shows the sources of a setup and lets the user choose one of its programs.
 *
 * Savepoints are states of the circuit that can be reached with one tap: the states after chosen test steps
 * (checkpoints of the setup) and states the user saved. From a savepoint the circuit is operated as usual.
 */
import { ask, current, loadCircuit, notify, onBench, remember, save, send, sendSetup, setDisabledWires, setup, state as engineState, unitInfo } from "./bench";
import { $, html } from "./dom";
import * as panes from "./panes";
import { isolate, tr, trEngine } from "./i18n";
import { logger } from "./log";
import { stepsOf } from "./record";
import * as states from "./states";
import type { Action, Program, Savepoint, Step, StepResult } from "./types";

const log = logger("tests");
/** Most checkpoints offered as buttons; every step can still be reached from the list. */
const MAX_CHECKPOINTS = 12;
/** Models whose picture is what a test step expects. */
const DISPLAYS = ["LED", "DIGIT", "HEX_DISPLAY", "DECIMAL_DISPLAY", "BUZZER"];

/** The JSON text dialog, set by dialogs.ts; this avoids a circular import. */
export const ui = { shareState: (_saved: Savepoint): void => {}, textDialog: (_title: string, _help: string, _value: unknown, _done: (value: unknown) => void): void => {} };

export const tests = {
  /** The result of each step once it has run. */
  results: [] as (StepResult | undefined)[],
  /** The next step when demonstrating one by one. */
  next: 0,
  /** Index of the step whose answer is awaited, or null. */
  waiting: null as number | null,
  /** True while a check of all steps is under way. */
  running: false,
  /** Number of the present run. What an earlier one gets as an answer comes too late and is not shown. */
  turn: 0,
  /** True while the user puts test steps together by operating the circuit. */
  building: false,
  /** Index of the chosen program of the setup, or -1. */
  program: -1,

  steps(): Step[] { return Array.isArray(current.meta.steps) ? current.meta.steps : []; },
  isOpen(): boolean { return panes.isOpen("tests"); },

  show(open: boolean): void {
    panes.show("tests", open);
    this.draw();
  },

  /** Forgets all results. */
  reset(): void { this.begin(); this.draw(); },
  /** Forgets all results for a new run and returns its number. */
  begin(): number { this.results = []; this.next = 0; this.waiting = null; this.running = false; return ++this.turn; },
  /** True while the engine works on a run: the buttons then wait for its end. */
  get busy(): boolean { return this.waiting !== null || this.running; },

  /**
   * Waits for the answer to a question of a run.
   * @returns the answer, or null if it failed or another run has begun since
   */
  async answer<T>(turn: number, question: Promise<T>): Promise<T | null> {
    try {
      const answer = await question;
      return turn === this.turn ? answer : null;
    } catch (error) {
      log.warn("no answer", error);
      if (turn === this.turn) { this.waiting = null; this.running = false; this.draw(); }
      return null;
    }
  },

  /** Describes a step in words: what it sets, presses and clocks, and what it expects. */
  describe(step: Step): string {
    const parts: string[] = [];
    const pairs = (o: Record<string, number | boolean | null>) => Object.entries(o).map(([k, v]) => k + " = " + (v === null ? tr("test.open") : v)).join(", ");
    if (step.set) parts.push(tr("test.set", pairs(step.set)));
    if (step.press) parts.push(tr("test.press", step.press));
    if (step.clock) parts.push(step.clock === 1 ? tr("test.oneClock") : tr("test.clocks", step.clock));
    if (step.wait) parts.push(tr("test.wait", step.wait));
    if (step.expect) parts.push(tr("test.expect", pairs(step.expect)));
    return parts.join(" · ") || tr("test.emptyStep");
  },

  /** Checks all steps on a fresh copy of the circuit inside the engine. The bench itself is not touched. */
  async runAll(): Promise<void> {
    if (!this.steps().length) return;
    const turn = this.begin();
    this.running = true;
    this.draw();
    log.info("verifying", this.steps().length, "steps");
    const answer = await this.answer(turn, ask({ t: "verify", setup: { ...setup(), steps: this.steps() } }));
    if (!answer) return;
    this.running = false;
    if (answer.result.error) notify(tr("test.impossible", trEngine(answer.result.error)));
    else { this.results = answer.result.steps; this.next = this.results.length; }
    this.draw();
  },

  /**
   * Starts over with a fresh circuit: switches off, flip-flops and counters empty.
   * @returns true once it is there, false if it failed or something else came in between
   */
  async startOver(): Promise<boolean> {
    const turn = this.begin();
    this.draw();
    send({ t: "clear" });
    return !!await this.answer(turn, loadCircuit());
  },

  /** Runs the next step on the bench, so that its effect can be watched. */
  async runNext(): Promise<void> {
    const steps = this.steps();
    if (this.waiting !== null) return;
    if (this.next >= steps.length) return notify(tr("test.allDone"));
    if (this.next === 0) { this.begin(); send({ t: "clear" }); sendSetup(); }
    const turn = this.turn, index = this.waiting = this.next;
    const answer = await this.answer(turn, ask({ t: "step", step: steps[index] }));
    if (!answer) return;
    this.results[index] = answer.step;
    this.next = index + 1;
    this.waiting = null;
    this.draw();
  },

  /**
   * Puts the circuit into the state after a step: starts over and runs all steps up to it in one go.
   * @param index index of the step, counted from 0
   * @returns true once it is there, false if it failed or something else came in between
   */
  async goTo(index: number): Promise<boolean> {
    if (index < 0 || index >= this.steps().length) return false;
    log.info("jumping to the state after step", index + 1);
    return this.play(index + 1, []);
  },

  /**
   * Starts over, runs the first test steps and then recorded actions, all in one go.
   * @param after number of test steps to run
   * @returns true once it is there, false if it failed or something else came in between
   */
  async play(after: number, actions: Action[]): Promise<boolean> {
    const steps = this.steps().slice(0, after), turn = this.begin();
    this.running = steps.length > 0;
    this.draw();
    send({ t: "clear" });
    let last: Promise<unknown> = this.answer(turn, loadCircuit());
    if (steps.length) last = this.answer(turn, ask({ t: "steps", steps })).then((answer) => {
      if (!answer) return null;
      this.running = false;
      this.results = answer.steps || []; this.next = this.results.length;
      this.draw();
      return answer;
    });
    let batch: Action[] = [];
    // What the recorded actions answer is not part of the test steps.
    const flush = (): void => { if (batch.length) { last = this.answer(turn, ask({ t: "steps", steps: batch })); batch = []; } };
    for (const action of actions) {
      // The wiring changes on the bench, everything else in the engine.
      if (action.off) { flush(); setDisabledWires(action.off); } else batch.push(action);
    }
    flush();
    return !!await last;
  },

  /**
   * The steps whose resulting states are offered as savepoints: those named by the setup, otherwise the steps
   * that carry an explanation, otherwise all of them. A long list is thinned out evenly.
   * @returns indices of steps, counted from 0
   */
  checkpoints(): number[] {
    const steps = this.steps();
    let list: number[];
    if (Array.isArray(current.meta.checkpoints)) list = current.meta.checkpoints.map((n) => Number(n) - 1).filter((i) => Number.isInteger(i) && i >= 0 && i < steps.length);
    else {
      list = steps.map((_, i) => i).filter((i) => steps[i].text);
      if (list.length < 2) list = steps.map((_, i) => i);
      if (list.length > MAX_CHECKPOINTS) {
        const all = list, last = all.length - 1;
        list = [...new Set(Array.from({ length: MAX_CHECKPOINTS }, (_, k) => all[Math.round(k * last / (MAX_CHECKPOINTS - 1))]))];
      }
    }
    return list;
  },

  savepoints(): Savepoint[] { return Array.isArray(current.meta.savepoints) ? current.meta.savepoints : []; },

  /** Asks the engine for the present state; the answer becomes a new savepoint. */
  async saveState(): Promise<void> {
    const bench = current;
    let data = "";
    try { data = (await ask({ t: "snapshot" })).data; } catch (error) { log.warn("state not saved", error); }
    // Nothing to save, or it belongs to a bench that is gone.
    if (!data || bench !== current) return;
    remember();
    const list = this.savepoints();
    // Number new savepoints onwards from the highest number in use.
    const number = list.reduce((n, s) => Math.max(n, Number(/(\d+)$/.exec(s.name)?.[1] || 0)), 0) + 1;
    const saved: Savepoint = { name: tr("save.name", number), data, step: this.next };
    states.complete(saved);
    list.push(saved);
    current.meta.savepoints = list;
    save();
    notify(tr("save.saved", saved.name));
    this.draw();
  },

  /** Puts the circuit back into a saved state. */
  restoreState(index: number): void {
    const saved = this.savepoints()[index];
    if (!saved) return;
    log.info("restoring savepoint", saved.name);
    this.begin(); this.next = Math.min(saved.step || 0, this.steps().length);
    if (saved.program !== undefined) this.program = saved.program;
    states.restore(saved);
    this.draw();
  },

  /** Gives a saved state another name; an empty name keeps the old one. */
  renameState(index: number, name: string): void {
    const saved = this.savepoints()[index], clean = name.trim().slice(0, 40);
    if (saved && clean && clean !== saved.name) { remember(); saved.name = clean; save(); }
    this.draw();
  },

  /** Deletes a saved state. */
  deleteState(index: number): void {
    remember();
    this.savepoints().splice(index, 1);
    save();
    this.draw();
  },

  /** Chooses a program of the setup: swaps the memory contents and the test steps that go with it, then restarts. */
  selectProgram(index: number): void {
    const program: Program | undefined = (current.meta.programs || [])[index];
    if (!program) return;
    remember();
    for (const ref in program.params) current.params[ref] = { ...(current.params[ref] || {}), ...program.params[ref] };
    if (Array.isArray(program.steps)) current.meta.steps = program.steps;
    this.program = index;
    log.info("program", program.name);
    void this.startOver();
    save();
  },

  /** A tap on a step: goes there, unless the engine is still busy with another run. */
  jump(index: number): void { if (!this.busy) void this.goTo(index); },

  /** Draws the list of steps with their results and the summary line. */
  draw(): void {
    if (!this.isOpen()) return;
    $("tests-build").textContent = tr(this.building ? "build.done" : "build.button");
    $("tests-build").classList.toggle("on", this.building);
    $("tests-add").hidden = !this.building;
    const list = $("tests-list"), steps = this.steps();
    list.replaceChildren();
    $("tests-title").textContent = current.meta.title || current.meta.name || tr("test.title");
    this.drawHead();
    let passed = 0, failed = 0;
    steps.forEach((step, i) => {
      const result = this.results[i];
      // null: not run yet.
      const ok = result ? !result.error && result.checks.every((c) => c.ok) : null;
      if (ok === true) passed++;
      if (ok === false) failed++;
      const item = html("li", { class: ok === null ? (i === this.next ? "current" : "") : ok ? "pass" : "fail" }, list);
      const badge = html("button", { class: "step-badge", title: tr("save.jump", i + 1) }, item, ok === null ? String(i + 1) : ok ? "✓" : "✗");
      badge.onclick = () => this.jump(i);
      const body = html("div", {}, item);
      const id = states.stepId(i + 1);
      if (id) this.drawId(body, id);
      if (step.text) html("strong", {}, body, step.text);
      html("span", { class: "small" }, body, this.describe(step));
      if (this.building) this.drawStepTools(body, step, i);
      if (result && result.error) html("span", { class: "error" }, body, trEngine(result.error));
      // A check that expected "false" and got "true" is a problem report of the engine (conflict, oscillation),
      // whose target is the message itself.
      if (result) for (const c of result.checks) if (!c.ok)
        html("span", { class: "error" }, body, c.expected === false && c.actual === true ? trEngine(c.target) : tr("test.mismatch", c.target, String(c.actual), String(c.expected)));
    });
    if (!steps.length) html("li", { class: "small" }, list, tr("test.none"));
    const summary = $("tests-summary");
    summary.textContent = !steps.length ? "" : this.running ? tr("test.running") : failed ? tr("test.failedCount", failed, steps.length)
      : passed === steps.length ? (current.meta.task ? tr("task.solved", steps.length) : tr("test.allPassed", steps.length)) : tr("test.passedCount", passed, steps.length);
    summary.className = failed ? "error" : passed === steps.length && steps.length ? "ok-text" : "small";
  },

  /** Draws the program chooser and the sources above the list of steps. */
  drawHead(): void {
    const box = $("tests-head");
    box.replaceChildren();
    const programs = current.meta.programs || [];
    if (programs.length) {
      const row = html("label", { class: "program" }, box, tr("program.label") + " ");
      const select = html("select", { id: "program-select" }, row);
      html("option", { value: "-1" }, select, tr("program.none"));
      programs.forEach((p, i) => html("option", { value: i }, select, p.name));
      select.value = String(this.program);
      select.onchange = () => this.selectProgram(Number(select.value));
      const chosen = programs[this.program];
      if (chosen && chosen.text) html("p", { class: "small" }, box, chosen.text);
    }
    this.drawSavepoints(box);
    const sources = current.meta.sources || [];
    if (sources.length) {
      const p = html("p", { class: "small source" }, box, tr("source.label") + " ");
      sources.forEach((source, i) => {
        if (i) p.append("; ");
        // Only web addresses become links; anything else in the data is shown as text.
        if (source.url && /^https?:\/\//.test(source.url)) { const a = html("a", { href: source.url, target: "_blank", rel: "noopener noreferrer" }, p, source.text); a.title = source.url; }
        else p.append(source.text);
      });
    }
  },

  /** Draws what changes a step while steps are put together: its explanation and the button that removes it. */
  drawStepTools(box: HTMLElement, step: Step, index: number): void {
    const row = html("span", { class: "step-tools" }, box);
    const field = html("input", { type: "text", value: step.text || "", maxlength: 200, placeholder: tr("build.explain"), "aria-label": tr("build.explain") }, row);
    field.onchange = () => this.explainStep(index, field.value);
    html("button", { title: tr("build.remove"), "aria-label": tr("build.remove") }, row, "✕").onclick = () => { void this.removeStep(index); };
  },

  /** Draws the last four characters of an ID as a button that copies the whole ID. */
  drawId(box: HTMLElement, id: string): void {
    html("button", { class: "state-id", title: tr("id.copyHint", states.idText(id)) }, box, id.slice(8) || states.idText(id)).onclick = () => { void states.copyId(id); };
  },

  /** Draws the row of savepoints: one button per checkpoint of the setup, the saved states, and the save button. */
  drawSavepoints(box: HTMLElement): void {
    const steps = this.steps(), row = html("div", { class: "savepoints" }, box);
    html("span", { class: "small" }, row, tr("save.title"));
    for (const i of this.checkpoints()) {
      const text = steps[i].text || this.describe(steps[i]), pair = html("span", { class: "savepoint-pair" }, row), id = states.stepId(i + 1);
      const chip = html("button", { class: "savepoint" + (this.next === i + 1 ? " active" : ""), title: tr("save.jump", i + 1) + ": " + text }, pair);
      html("b", {}, chip, String(i + 1));
      chip.append(" " + (text.length > 26 ? text.slice(0, 25) + "…" : text));
      chip.onclick = () => this.jump(i);
      if (id) this.drawId(pair, id);
    }
    for (const state of states.namedStates()) {
      const pair = html("span", { class: "savepoint-pair" }, row);
      html("button", { class: "savepoint named" }, pair, state.text || state.id).onclick = () => { void states.goTo(state); };
      this.drawId(pair, states.fullId(state));
    }
    this.savepoints().forEach((saved, i) => {
      const pair = html("span", { class: "savepoint-pair" }, row);
      html("button", { class: "savepoint own", title: tr("save.restore") }, pair, "★ " + saved.name).onclick = () => this.restoreState(i);
      // The ID of an own state is known to this browser only, so its button opens the dialog with the full link.
      const id = saved.id;
      if (id) html("button", { class: "state-id own", title: tr("id.linkHint", states.idText(id)) }, pair, id.slice(8)).onclick = () => ui.shareState(saved);
      html("button", { class: "savepoint own middle", title: tr("save.rename"), "aria-label": tr("save.rename") }, pair, "✎").onclick = () => {
        // The name becomes a text field in place; Enter or leaving the field takes the new name over.
        const field = html("input", { class: "savepoint-name", value: saved.name, maxlength: 40, "aria-label": tr("save.rename") });
        pair.replaceChildren(field);
        field.focus(); field.select();
        let done = false;
        const finish = (keep: boolean) => { if (done) return; done = true; this.renameState(i, keep ? field.value : saved.name); };
        field.onkeydown = (e) => { if (e.key === "Enter") finish(true); else if (e.key === "Escape") finish(false); };
        field.onblur = () => finish(true);
      };
      html("button", { class: "savepoint own remove", title: tr("save.delete"), "aria-label": tr("save.delete") }, pair, "✕").onclick = () => this.deleteState(i);
    });
    html("button", { class: "savepoint add", id: "tests-save", title: tr("save.addHint") }, row, tr("save.add")).onclick = () => { void this.saveState(); };
  },

  /** Starts or ends putting steps together. At the start the circuit goes to the end of the present steps. */
  async build(on: boolean): Promise<void> {
    this.building = on;
    this.show(true);
    if (on) { await this.play(this.steps().length, []); notify(tr("build.started")); }
  },

  /** What the displays with a wire show right now: the expectation of a new step. */
  shown(): Record<string, number> {
    const wired = new Set(current.wires.filter((w) => !w.disabled).flatMap((w) => [w.a.pin, w.b.pin])), result: Record<string, number> = {};
    for (const [ref, unit] of unitInfo) {
      const value = engineState?.units[ref]?.display;
      if (value !== undefined && DISPLAYS.includes(unit.model) && unit.inputs.some((pin) => wired.has(ref + "." + pin))) result[ref] = value;
    }
    return result;
  },

  /** Turns what was done since the last step into further steps; the last one expects what the displays show. */
  async addStep(): Promise<void> {
    const actions = states.sinceStep(this.steps().length);
    if (!actions) { notify(tr("build.restarted")); await this.play(this.steps().length, []); return; }
    const expect = this.shown(), fresh = stepsOf(actions, (ref) => unitInfo.get(ref)?.model === "BUTTON");
    if (!Object.keys(expect).length) return notify(tr("build.noDisplay"));
    if (!fresh.length) fresh.push({});
    // A pulse that had only begun is completed by the step, so the displays are read again below.
    const last = fresh[fresh.length - 1];
    last.expect = expect;
    remember();
    const steps = current.meta.steps = [...this.steps(), ...fresh];
    save();
    await this.play(steps.length, []);
    const settled = this.shown();
    if (steps === current.meta.steps && JSON.stringify(settled) !== JSON.stringify(expect)) { last.expect = settled; save(); await this.play(steps.length, []); }
    notify(tr("build.added", steps.length));
  },

  /** Changes the explanation of a step; an empty one is removed. */
  explainStep(index: number, text: string): void {
    const step = this.steps()[index], clean = text.trim().slice(0, 200);
    if (!step || clean === (step.text || "")) return this.draw();
    remember();
    const { text: _old, ...rest } = step;
    current.meta.steps = this.steps().map((s, i) => (i === index ? { ...rest, ...(clean ? { text: clean } : {}) } : s));
    save(); this.draw();
  },

  /** Takes a step away and goes to the end of the others. */
  async removeStep(index: number): Promise<void> {
    remember();
    current.meta.steps = this.steps().filter((_, i) => i !== index);
    save();
    await this.play(this.steps().length, []);
  },

  /** Opens the test steps as JSON for editing. */
  edit(): void {
    ui.textDialog(tr("test.edit"), tr("test.editHelp") + " " + isolate('[{"set": {"H.S0": 1}, "expect": {"H.L0": 1}}]'), this.steps(), (value) => {
      if (!Array.isArray(value) || value.some((x) => !x || typeof x !== "object" || Array.isArray(x))) throw new Error(tr("test.needList"));
      remember();
      current.meta.steps = value as Step[];
      save();
      this.reset();
    });
  },
};

$("tests-all").onclick = () => { void tests.runAll(); };
$("tests-next").onclick = () => { void tests.runNext(); };
$("tests-restart").onclick = () => { void tests.startOver(); };
$("tests-edit").onclick = () => tests.edit();
$("tests-build").onclick = () => { void tests.build(!tests.building); };
$("tests-add").onclick = () => { void tests.addStep(); };
panes.register({ id: "tests", title: "test.title", element: $("p-tests"), button: $("b-tests"), dock: "right", onToggle: () => tests.draw() });
onBench.push((_setup, options) => { if (!options.keep) { tests.program = -1; tests.building = false; } tests.reset(); });
