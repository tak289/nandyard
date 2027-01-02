/**
 * Nandyard Creator: users put boards of their own together from switches, LEDs, chips and the bus. The board lies on
 * the bench all the while, so it is wired and tried out as usual; this pane offers the parts and the properties.
 * Finished boards are kept in the browser and appear in the list of modules.
 */
import * as api from "./api";
import * as bench from "./bench";
import { setBuilt, builtBoard, builtPart } from "./bench/state";
import { $, errorText, html } from "./dom";
import { onLanguageChange, tr } from "./i18n";
import { logger } from "./log";
import { busSources, chipParts, cleanModules, innerWires, isOwn, newId, partTitle, canFeedBus, unitKey, withCount, withPart, withoutPart, type Part } from "./own";
import * as panes from "./panes";
import type { ModuleDef, UnitDef } from "./types";

const log = logger("creator");
const STORE = "nandyard-boards";

// ---------------------------------------------------------------- kept boards

/** The boards the user keeps in this browser, with their wires. */
export function myBoards(): ModuleDef[] {
  try { return cleanModules(JSON.parse(localStorage.getItem(STORE) || "[]")); } catch { return []; }
}
function storeBoards(list: ModuleDef[]): boolean {
  try { localStorage.setItem(STORE, JSON.stringify(list)); return true; }
  catch (error) { log.warn("boards not stored", error); bench.notify(tr("status.notStored")); return false; }
}

// ---------------------------------------------------------------- palette

/** The parts that are no chips. Their names come from the texts of the interface. */
function basicParts(): Part[] {
  const part = (title: string, base: string, max: number, start: number, side: 0 | 2, unit: Omit<UnitDef, "ref">, chip?: string): Part =>
    ({ key: unitKey(unit), title, base, max, start, side, unit, ...(chip ? { chip } : {}) });
  const out = ["Y"], low = { A: 0 }, digit = { "D[0:3]": 0 }, order = ["D0", "D1", "D2", "D3"];
  return [
    part(tr("creator.switch"), "S", 8, 0, 0, { model: "SWITCH", outputs: out }),
    part(tr("creator.push"), "T", 8, 1, 0, { model: "BUTTON", outputs: out }),
    part(tr("creator.clock"), "CLK", 1, -1, 0, { model: "CLOCK", outputs: out }),
    part("Reset", "RST", 1, -1, 0, { model: "BUTTON", outputs: ["nY"] }),
    part(tr("unit.fixed", 0), "K0_", 1, 1, 0, { model: "CONSTANT", outputs: out, params: { value: 0 } }),
    part(tr("unit.fixed", 1), "K1_", 1, 1, 0, { model: "CONSTANT", outputs: out, params: { value: 1 } }),
    part("LED", "L", 8, 0, 2, { model: "LED", inputs: low }),
    part(tr("creator.digit"), "Z", 4, 1, 2, { model: "DIGIT", inputs: digit, params: { order }, labels: { D0: "1", D1: "2", D2: "4", D3: "8" } }, "744511"),
    part("Hex", "HX", 2, 1, 2, { model: "HEX_DISPLAY", inputs: { "D[0:7]": 0 }, params: { order: [...order, "D4", "D5", "D6", "D7"] } }),
    part(tr("creator.buzzer"), "SU", 1, -1, 2, { model: "BUZZER", inputs: low }),
  ];
}
let chips: Part[] = [];
/** Fetches the chips of the catalog once the pane needs them, in the present language. */
async function loadChips(): Promise<void> {
  try { chips = chipParts(await Promise.all((await api.modules()).map((m) => api.module(m.id)))); }
  catch (error) { log.warn("chips not available", error); bench.notify(tr("status.catalogFailed", errorText(error))); }
}

// ---------------------------------------------------------------- the board being built

const visible = (): boolean => panes.isOpen("creator");
/** The board to go on with when the pane comes back into sight, for example after the test steps lay in front. */
let last: string | null = null;
/** The definition of the board being built, or null if there is none. */
function built(): ModuleDef | null {
  const b = builtBoard ? bench.board(builtBoard) : undefined;
  return b && isOwn(b.module) ? bench.moduleDef(b.module) : null;
}
/** Chooses the board that is being built and one of its parts, and shows both. */
function choose(ref: string | null, part = -1): void { last = ref; setBuilt(ref, part); bench.draw(); draw(); }
/** Takes over a changed board. */
function change(def: ModuleDef, part = builtPart): void {
  const before = bench.layout(def.id);
  setBuilt(builtBoard, part < def.groups.length ? part : -1);
  bench.rebuildOwn(def);
  // A board that has grown should still be seen as a whole.
  const now = bench.layout(def.id);
  if (now.w > before.w || now.h > before.h) bench.showAll();
  draw();
}

/** Puts a new, empty board on the bench and opens it for building. */
function create(): void { choose(bench.addOwn({ id: newId(), name: tr("creator.newName"), level: "own", groups: [] })); bench.showAll(); }
/** Puts a board of the user on the bench; if it lies there already, another one of the same kind. */
export function addMine(def: ModuleDef): void {
  const ref = bench.addOwn(def);
  if (visible()) choose(ref);
}

/** Keeps the board being built, with the wires it has now. */
function keep(): void {
  const def = built();
  if (!def || !builtBoard) return;
  const wires = innerWires(bench.setup().wires || [], builtBoard), whole: ModuleDef = { ...def, ...(wires.length ? { wires } : {}) };
  if (storeBoards([...myBoards().filter((known) => known.id !== def.id), whole])) bench.notify(tr("creator.kept", def.name));
  draw();
}

// ---------------------------------------------------------------- pane

let search = "";
/** A field of the form that takes over its value when it is left. */
function field(box: HTMLElement, label: string, value: string, length: number, done: (value: string) => void): HTMLInputElement {
  const row = html("label", { class: "field" }, box);
  html("span", {}, row, label);
  const input = html("input", { type: "text", value, maxlength: length }, row);
  input.onchange = () => done(input.value.trim());
  return input;
}
function check(box: HTMLElement, label: string, on: boolean, done: (on: boolean) => void): HTMLInputElement {
  const row = html("label", { class: "check" }, box), input = html("input", { type: "checkbox" }, row);
  html("span", {}, row, label);
  input.checked = on;
  input.onchange = () => done(input.checked);
  return input;
}
function button(box: HTMLElement, text: string, action: () => void, more: Record<string, string> = {}): HTMLButtonElement {
  const made = html("button", more, box, text);
  made.onclick = action;
  return made;
}

/** The list of kept boards, for a start or to go on with one of them. */
function drawMine(box: HTMLElement): void {
  const mine = myBoards();
  if (!mine.length) return;
  html("h3", {}, box, tr("creator.mine"));
  for (const def of mine) {
    const row = html("div", { class: "entry-pair" }, box);
    button(row, def.name || def.id, () => addMine(def), { class: "entry" });
    button(row, "✕", () => {
      if (confirmed !== def.id) { confirmed = def.id; return draw(); }
      storeBoards(myBoards().filter((known) => known.id !== def.id)); confirmed = ""; draw();
    }, { class: "entry-side" + (confirmed === def.id ? " danger" : ""), title: tr("creator.forget"), "aria-label": tr("creator.forget") }).append(confirmed === def.id ? " " + tr("creator.forget") : "");
  }
}
/** The kept board whose removal was asked for once; the second press removes it. */
let confirmed = "";

/** The properties of the chosen part. */
function drawPart(box: HTMLElement, def: ModuleDef, parts: Part[]): void {
  const group = def.groups[builtPart];
  if (!group) { html("p", { class: "small" }, box, tr(def.groups.length ? "creator.choosePart" : "creator.empty")); return; }
  const index = builtPart, part = parts.find((p) => p.key === unitKey(group.units[0]));
  const frame = html("div", { class: "part-box" }, box);
  field(frame, tr("creator.partName"), group.title, 60, (title) => change({ ...def, groups: def.groups.map((g, i) => (i === index ? { ...g, title: title || (part ? partTitle(part, g.units.length) : g.title) } : g)) }));
  const row = html("div", { class: "buttons" }, frame), count = group.units.length;
  if (part && part.max > 1) {
    button(row, "−", () => change(withCount(def, index, part, count - 1)), { title: tr("creator.count"), "aria-label": tr("creator.count") + " −" }).disabled = count <= 1;
    html("output", {}, row, String(count));
    button(row, "+", () => change(withCount(def, index, part, count + 1)), { title: tr("creator.count"), "aria-label": tr("creator.count") + " +" }).disabled = count >= part.max;
  }
  button(row, tr("creator.removePart"), () => change(withoutPart(def, index), -1));
}

/** The parts on offer. A tap puts one on the board. */
function drawPalette(box: HTMLElement, def: ModuleDef, basic: Part[]): void {
  const offer = (parts: Part[], place: HTMLElement): void => {
    place.replaceChildren();
    for (const part of parts) {
      const made = button(place, part.title, () => change(withPart(def, part), def.groups.length), { class: "palette-part" });
      if (part.chip) html("small", {}, made, " " + part.chip);
    }
  };
  html("h3", {}, box, tr("creator.inputs"));
  offer(basic.filter((p) => p.side === 0), html("div", { class: "palette" }, box));
  html("h3", {}, box, tr("creator.outputs"));
  offer(basic.filter((p) => p.side === 2), html("div", { class: "palette" }, box));
  html("h3", {}, box, tr("creator.chips"));
  const find = html("input", { type: "search", value: search, placeholder: tr("creator.search"), "aria-label": tr("creator.search") }, box), list = html("div", { class: "palette" });
  box.append(list);
  const filter = (): void => { search = find.value; const wanted = search.trim().toLowerCase(); offer(chips.filter((p) => !wanted || (p.title + " " + (p.chip || "") + " " + p.unit.model).toLowerCase().includes(wanted)), list); };
  find.oninput = filter;
  filter();
}

/** Draws the pane: the start with the kept boards, or the board being built. */
export function draw(): void {
  const box = $("p-creator");
  if (!visible()) return;
  const scroll = box.parentElement?.scrollTop || 0;
  box.replaceChildren();
  const own = bench.current.boards.filter((b) => isOwn(b.module) && !b.hidden), def = built();
  if (!def) {
    html("p", {}, box, tr("creator.intro"));
    button(box, tr("creator.new"), create, { class: "primary", id: "creator-new" });
    for (const b of own) button(box, tr("creator.goOn", bench.moduleDef(b.module).name), () => choose(b.ref));
    return drawMine(box);
  }
  const basic = basicParts();
  const head = html("div", { class: "buttons" }, box);
  button(head, tr("creator.keep"), keep, { class: "primary", id: "creator-keep", title: tr("creator.keepHint") });
  button(head, tr("creator.finish"), () => choose(null), { id: "creator-finish" });
  field(box, tr("creator.name"), def.name, 60, (name) => change({ ...def, name: name || tr("creator.newName") }));
  field(box, tr("creator.purpose"), def.purpose || "", 500, (purpose) => { const { purpose: _old, ...rest } = def; change(purpose ? { ...rest, purpose } : rest); });
  check(box, tr("creator.strip"), def.strip !== false, (on) => {
    const { strip: _strip, bus, ...rest } = def;
    change(on ? { ...rest, ...(bus ? { bus } : {}) } : { ...rest, strip: false });
  });
  if (def.strip !== false && canFeedBus(def)) check(box, tr("creator.feedBus"), !!def.bus, (on) => { const { bus: _bus, ...rest } = def; change(on ? { ...rest, bus: busSources(def) } : rest); });
  drawPart(box, def, [...basic, ...chips]);
  drawPalette(box, def, basic);
  if (box.parentElement) box.parentElement.scrollTop = scroll;
}

bench.ui.part = (index) => choose(builtBoard, index === builtPart ? -1 : index);
panes.register({
  id: "creator", title: "creator.title", element: $("p-creator"), button: $("b-creator"), dock: "right",
  onToggle: (shown) => {
    if (!shown) { if (builtBoard) { setBuilt(null); bench.draw(); } return; }
    const before = last ? bench.board(last) : undefined;
    if (before && isOwn(before.module)) choose(last); else draw();
    if (!chips.length) void loadChips().then(draw);
  },
});
// A bench that was loaded, also by undo, keeps the choice if the board is still there.
const refresh = (): void => { if (builtBoard && !built()) setBuilt(null); draw(); };
bench.onBench.push(refresh);
bench.onWires.push(() => { if (builtBoard && !built()) refresh(); });
onLanguageChange(() => { if (chips.length) void loadChips().then(draw); });
