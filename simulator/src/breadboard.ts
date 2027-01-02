/**
 * Breadboard view: the circuit on the bench as a build of single chips on breadboards, with a parts list
 * and a wiring list, for printing (PDF) and as SVG.
 */
import { kicadNetlist } from "./bb/netlist";
import { wokwiProject } from "./bb/wokwi.ts";
import { zip } from "./zip.ts";
import * as api from "./api";
import * as bench from "./bench";
import { $, el, errorText, fileName, html } from "./dom";
import { language, onLanguageChange, tr } from "./i18n";
import { logger } from "./log";
import * as panes from "./panes";
import { planBreadboard, type Chips, type Jumper, type Plan, type PlanInput } from "./bb/plan.ts";
import { HEIGHT, WIDTH, boardOrder, boardPlaces, jumperCourses, jumperKey, usualAcross, type Arrangement } from "./bb/courses.ts";
import { dropCorner, moveCorner, movePiece } from "./cables";
import { roundedPath, simplify } from "./route";
import type { ModuleDef, Point } from "./types";
import { boardName, drawBreadboard, holeName, jumperColor } from "./bb/svg.ts";

const log = logger("breadboard");

let plan: Plan | null = null;
/** The circuit for which the plan was made, as text. */
let plannedFor = "";
let chips: Chips | null = null;
let zoom = 1;
let drawPending = false;
/** Index of the selected wire in the plan, or -1. */
let selected = -1;
/** The courses of the wires, and what they were computed for. */
let known: { plan: Plan; key: string; courses: Point[][] } | null = null;

/** What the user has arranged for this circuit. */
const arrangement = (): Arrangement => bench.current.meta.breadboard || {};
/** The courses of all wires, computed once per plan and arrangement. */
function courses(p: Plan): Point[][] {
  const key = JSON.stringify(arrangement());
  if (!known || known.plan !== p || known.key !== key) known = { plan: p, key, courses: jumperCourses(p, boardPlaces(p.boards, arrangement()), arrangement()) };
  return known.courses;
}
/** Changes the arrangement as one step that can be undone. */
function arrange(change: (a: Arrangement) => void): void {
  bench.remember();
  const next = JSON.parse(JSON.stringify(arrangement())) as Arrangement;
  change(next);
  bench.current.meta.breadboard = next;
  bench.save();
  showPicture();
}

/** Texts of the plan: keys such as "bb.led" are translated, everything else is shown as it is. */
const text = (s: string): string => (s.startsWith("bb.") ? tr(s) : s);
/** A hole in words: "A12", or for a supply rail "A + top". */
function hole(h: Jumper["a"]): string {
  const name = holeName(h);
  return name.rail ? `${name.place} ${name.rail} ${tr(name.bottom ? "bb.bottom" : "bb.top")}` : name.place;
}
const supplyName = (s: string): string => (s === "VCC" ? "+5 V" : s === "GND" ? "GND" : s);
function title(): string { return bench.current.meta.title || bench.current.meta.name || "Nandyard"; }

/** Builds a table from a head row and rows of texts or elements. */
function table(head: string[], rows: (string | HTMLElement)[][], className: string): HTMLTableElement {
  const t = html("table", { class: "bb-table " + className });
  const headRow = html("tr", null, html("thead", null, t));
  for (const cell of head) html("th", null, headRow, cell);
  const body = html("tbody", null, t);
  for (const row of rows) {
    const tr = html("tr", null, body);
    for (const cell of row) { const td = html("td", null, tr); if (typeof cell === "string") td.textContent = cell; else td.append(cell); }
  }
  return t;
}
/** Parts list: what to buy or collect. */
function partsList(p: Plan): HTMLTableElement {
  return table([tr("bb.qty"), tr("bb.part"), tr("bb.type")], p.partsList.map((x) => [String(x.count), text(x.text), x.type]), "bb-parts");
}
/** Wiring list: every jumper wire, resistor and capacitor with its two holes. */
function wiringList(p: Plan): HTMLTableElement {
  const rows = p.jumpers.map((j, i) => {
    const swatch = html("span", { class: "bb-color" });
    swatch.style.background = j.kind === "wire" ? jumperColor(j) : "#c9a66b";
    const what = j.kind === "wire" ? "" : (j.kind === "r" ? tr("bb.resistor") : tr("bb.capacitor")) + " " + (j.value || "");
    const net = j.net === "VCC" ? "+5 V" : j.net === "GND" ? "GND" : typeof j.net === "number" ? p.netNames.get(j.net) || "" : "";
    return [String(i + 1), swatch, net, j.from, hole(j.a), supplyName(j.to), hole(j.b), what];
  });
  return table(["#", "", tr("bb.net"), tr("wires.from"), tr("bb.hole"), tr("wires.to"), tr("bb.hole"), ""], rows, "bb-jumpers");
}
/** Placement list: where each part sits and which units of the bench it implements. */
function placementList(p: Plan): HTMLTableElement {
  return table([tr("bb.ref"), tr("bb.type"), tr("bb.place"), tr("bb.implements")],
    p.parts.map((part) => [part.id, part.type + (part.text && part.type ? " · " : "") + text(part.text),
      boardName(part.board) + part.column + (part.kind === "dip" ? "" : " " + tr(part.bottom ? "bb.bottom" : "bb.top")), part.implements.join(", ")]), "bb-placement");
}
/** Notes of the plan as a list; a note is a message key, optionally followed by ":" and a value. */
function notes(p: Plan): HTMLElement {
  const list = html("ul", { class: "bb-notes" });
  for (const note of p.notes) {
    const [key, value] = note.split(":");
    html("li", null, list, tr(key, value || ""));
  }
  if (p.unverified.length) html("li", { class: "warn" }, list, tr("bb.noteUnverified", p.unverified.join(", ")));
  return list;
}
function summary(p: Plan): string {
  return tr("bb.summary", p.parts.length, p.jumpers.filter((j) => j.kind === "wire").length, p.boards);
}

/** What the planner needs to know about the circuit that is on the bench right now. */
async function circuit(): Promise<{ input: PlanInput; defs: Record<string, ModuleDef>; chips: Chips }> {
  if (!chips) chips = await api.parts<Chips>();
  const setup = bench.setup(), defs: Record<string, ModuleDef> = {};
  for (const b of setup.boards) defs[b.module] = bench.moduleDef(b.module);
  return { input: { boards: setup.boards, wires: setup.wires || [], params: setup.params }, defs, chips };
}
/** Plans the breadboard build for the circuit that is on the bench right now. */
async function compute(): Promise<Plan> {
  const { input, defs, chips } = await circuit(), key = JSON.stringify(input);
  // The same circuit gives the same plan; keeping it saves laying all wires again.
  if (plan && plannedFor === key) return plan;
  const result = planBreadboard(input, defs, chips);
  plannedFor = key;
  log.debug("plan:", result.parts.length, "parts,", result.jumpers.length, "jumpers,", result.boards, "boards");
  return result;
}

export const breadboard = {
  isOpen(): boolean { return panes.isOpen("breadboard"); },
  /** The plan that is shown at the moment. */
  plan(): Plan | null { return plan; },

  /** Plans the build and fills the pane: drawing, notes and the three lists. */
  async draw(): Promise<void> {
    if (!this.isOpen()) return;
    const content = $("bb-content");
    try { plan = await compute(); }
    catch (e) { log.warn("planning failed", e); content.replaceChildren(html("p", { class: "error" }, null, errorText(e))); return; }
    const p = plan;
    $("bb-summary").textContent = p.boards ? summary(p) : "";
    for (const id of ["bb-print", "bb-svg", "bb-netlist", "bb-wokwi", "bb-smaller", "bb-larger"]) $<HTMLButtonElement>(id).disabled = !p.boards;
    if (!p.boards) { content.replaceChildren(html("p", { class: "small" }, null, tr("bb.empty"))); return; }
    const picture = html("div", { class: "bb-picture" });
    content.replaceChildren(picture, notes(p),
      html("h3", null, null, tr("bb.partsList")), partsList(p),
      html("h3", null, null, tr("bb.placement")), placementList(p),
      html("h3", null, null, tr("bb.wiring")), wiringList(p));
    showPicture();
  },
  /** Redraws at the next animation frame; several changes in a row cause one redraw. */
  drawSoon(): void {
    if (drawPending || !this.isOpen()) return;
    drawPending = true;
    requestAnimationFrame(() => { drawPending = false; void this.draw(); });
  },

  /** Builds the page for printing: one drawing per breadboard, then the lists. */
  async buildPrintPage(): Promise<void> {
    plan = await compute();
    const p = plan, page = $("print");
    page.replaceChildren();
    html("h1", null, page, title());
    html("p", { class: "print-sub" }, page, `${tr("toolbar.breadboard")} · ${summary(p)} · ${new Date().toLocaleDateString(language())} · Nandyard`);
    for (let i = 0; i < p.boards; i++) html("div", { class: "print-board" }, page).innerHTML = drawBreadboard(p, { only: i, arrangement: arrangement(), courses: courses(p) });
    page.append(notes(p));
    html("h2", null, page, tr("bb.partsList")); page.append(partsList(p));
    html("h2", null, page, tr("bb.placement")); page.append(placementList(p));
    html("h2", null, page, tr("bb.wiring")); page.append(wiringList(p));
  },
  /** Opens the print dialog of the browser, where the page can also be saved as PDF. */
  async print(): Promise<void> {
    await this.buildPrintPage();
    document.body.classList.add("printing");
    // Afterwards the page is removed again, so that it is never printed out of date.
    window.addEventListener("afterprint", () => { document.body.classList.remove("printing"); $("print").replaceChildren(); }, { once: true });
    window.print();
  },

  /** Offers the drawing of all breadboards as an SVG file. */
  async saveSvg(): Promise<void> {
    const p = plan || (await compute());
    const a = html("a", { download: fileName(bench.current.meta.name, ".svg", "-breadboard") });
    a.href = URL.createObjectURL(new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n' + drawBreadboard(p, { arrangement: arrangement(), courses: courses(p) })], { type: "image/svg+xml" }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },

  /** Offers all parts and connections as a netlist in the KiCad format, for electronics programs. */
  async saveNetlist(): Promise<void> {
    const p = plan || (await compute());
    const a = html("a", { download: fileName(bench.current.meta.name, ".net") });
    a.href = URL.createObjectURL(new Blob([kicadNetlist(p, title(), "Nandyard")], { type: "text/plain" }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    log.info("netlist exported");
  },

  /** The files of the build for the Wokwi simulator, with a text that tells how to open them there. */
  async wokwiFiles(): Promise<{ files: Record<string, string>; missing: string[] }> {
    const { input, defs, chips } = await circuit(), levels: Record<string, number> = {};
    for (const [unit, pins] of Object.entries(bench.state?.units || {})) {
      if (pins.Y) levels[unit] = 1;
      if (pins.input !== undefined) levels[unit] = pins.input;
      pins.d?.forEach((level, i) => { if (level !== null) levels[`${unit}.D${i}`] = level; });
    }
    const { files, missing } = wokwiProject(input, defs, chips, levels);
    const readme = [title(), "", tr("bb.wokwiReadme"), ...(missing.length ? ["", tr("bb.wokwiMissing", missing.join(", "))] : []), ""].join("\n");
    return { files: { "README.txt": readme, ...files }, missing };
  },
  /** Offers the build as a project for the Wokwi simulator, packed in a ZIP archive. */
  async saveWokwi(): Promise<void> {
    try {
      const { files, missing } = await this.wokwiFiles(), a = html("a", { download: fileName(bench.current.meta.name, ".zip", "-wokwi") });
      a.href = URL.createObjectURL(new Blob([zip(files, new Date())], { type: "application/zip" }));
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      if (missing.length) bench.notify(tr("bb.wokwiMissing", missing.join(", ")));
      log.info("Wokwi project exported:", Object.keys(files).length, "files");
    } catch (e) { log.warn("Wokwi export failed", e); bench.notify(errorText(e)); }
  },
};

// ---------------------------------------------------------------- arranging boards and wires

/** Draws the breadboards into the pane, with handles on the selected wire. */
function showPicture(): void {
  const picture = document.querySelector<HTMLElement>("#bb-content .bb-picture"), p = plan;
  if (!picture || !p) return;
  picture.innerHTML = drawBreadboard(p, { arrangement: arrangement(), courses: courses(p), interactive: true });
  const svg = picture.firstElementChild as SVGSVGElement;
  svg.style.width = zoom * 100 + "%";
  svg.style.minWidth = 520 * Math.min(p.boards, arrangement().across || usualAcross(p.boards)) + "px";
  for (const grip of svg.querySelectorAll(".bb-grip")) el("title", {}, grip).textContent = tr("bb.moveBoard");
  if (selected >= p.jumpers.length || (selected >= 0 && p.jumpers[selected].kind !== "wire")) selected = -1;
  showHandles(svg);
  $<HTMLButtonElement>("bb-reset").disabled = !(selected >= 0 && jumperKey(p.jumpers[selected]) in (arrangement().via || {}));
  $<HTMLSelectElement>("bb-across").value = String(arrangement().across || usualAcross(p.boards));
}
/** Marks the selected wire and gives it handles: its support points, and one in the middle of every piece. */
function showHandles(svg: SVGSVGElement, course?: Point[]): void {
  svg.querySelector(".bb-handles")?.remove();
  if (!plan || selected < 0) return;
  const points = course || courses(plan)[selected], g = el("g", { class: "bb-handles" }, svg);
  el("path", { class: "bb-selected", d: roundedPath(points, 4) }, g);
  const handle = (at: Point, part: string, k: number): void => {
    el(part === "corner" ? "circle" : "rect", { class: "bb-handle " + part, "data-part": part, "data-index": k,
      ...(part === "corner" ? { cx: at.x, cy: at.y, r: 3.4 } : { x: at.x - 2.4, y: at.y - 2.4, width: 4.8, height: 4.8 }) }, g);
  };
  for (let k = 0; k + 1 < points.length; k++) {
    const a = points[k], b = points[k + 1];
    if (Math.hypot(b.x - a.x, b.y - a.y) > 14) handle({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, "piece", k);
  }
  for (let k = 1; k + 1 < points.length; k++) handle(points[k], "corner", k);
}
/** Stores the course of the selected wire. */
function keepCourse(points: Point[]): void {
  const p = plan;
  if (!p || selected < 0) return;
  const jumper = p.jumpers[selected], at = boardPlaces(p.boards, arrangement())[jumper.a.board];
  arrange((a) => { a.via = { ...(a.via || {}), [jumperKey(jumper)]: simplify(points).slice(1, -1).map((q): [number, number] => [q.x - at.x, q.y - at.y]) }; });
}
/** The place of a pointer in the units of the drawing. */
function drawingPoint(svg: SVGSVGElement, e: PointerEvent): Point {
  const box = svg.getBoundingClientRect(), view = svg.viewBox.baseVal;
  return { x: view.x + ((e.clientX - box.left) * view.width) / box.width, y: view.y + ((e.clientY - box.top) * view.height) / box.height };
}

$("bb-content").addEventListener("pointerdown", (e) => {
  const target = e.target instanceof SVGElement ? e.target : null, svg = target ? target.closest("svg") : null, p = plan;
  if (!target || !svg || !p || !svg.closest(".bb-picture")) return;
  const part = target.dataset.part, board = target.dataset.board;
  if (part === undefined && board === undefined) return;
  // Handles and grips are moved; everywhere else the finger scrolls the pane.
  e.preventDefault();
  const start = drawingPoint(svg, e), index = Number(target.dataset.index), before = courses(p)[selected] || [];
  let points: Point[] | null = null, last = start, moved = false;
  const frame = board !== undefined ? el("rect", { class: "bb-moving", width: WIDTH, height: HEIGHT, rx: 6 }, svg) : null;
  const move = (event: PointerEvent): void => {
    last = drawingPoint(svg, event);
    if (!moved && Math.hypot(last.x - start.x, last.y - start.y) < 4) return;
    moved = true;
    if (frame) {
      const at = boardPlaces(p.boards, arrangement())[Number(board)];
      frame.setAttribute("x", String(at.x + last.x - start.x)); frame.setAttribute("y", String(at.y + last.y - start.y));
    } else {
      points = (part === "corner" ? moveCorner : movePiece)(before, index, last, bench.angled);
      // The handles are drawn again under the pointer, so the movement is followed on the window.
      showHandles(svg, points);
    }
  };
  const end = (event: PointerEvent): void => {
    window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end);
    frame?.remove();
    if (event.type === "pointercancel") return showPicture();
    if (frame && moved) {
      // The board changes places with the one on which it was dropped.
      const places = boardPlaces(p.boards, arrangement()), own = Number(board), at = { x: places[own].x + last.x - start.x, y: places[own].y + last.y - start.y };
      const distance = (q: Point): number => Math.hypot(q.x - at.x, q.y - at.y);
      const other = places.reduce((best, q, i) => (distance(q) < distance(places[best]) ? i : best), own);
      if (other !== own) {
        log.debug("breadboards change places:", own, other);
        arrange((a) => { a.order = boardOrder(p.boards, a.order).map((b) => (b === own ? other : b === other ? own : b)); });
      }
    } else if (points) keepCourse(points);
    else if (part === "corner") keepCourse(dropCorner(before, index, bench.angled));
  };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
});
$("bb-content").addEventListener("click", (e) => {
  const target = e.target instanceof SVGElement ? e.target : null;
  if (!target || !target.closest(".bb-picture") || target.dataset.part || target.dataset.board) return;
  const index = target.dataset.jumper === undefined ? -1 : Number(target.dataset.jumper);
  const next = index === selected ? -1 : index;
  if (next === selected) return;
  selected = next;
  showPicture();
});
$("bb-reset").onclick = () => {
  const p = plan;
  if (p && selected >= 0) arrange((a) => { if (a.via) delete a.via[jumperKey(p.jumpers[selected])]; });
};
$("bb-across").onchange = () => { arrange((a) => { a.across = Number($<HTMLSelectElement>("bb-across").value); }); };

$("bb-print").onclick = () => { void breadboard.print(); };
$("bb-svg").onclick = () => { void breadboard.saveSvg(); };
$("bb-netlist").onclick = () => { void breadboard.saveNetlist(); };
$("bb-wokwi").onclick = () => { void breadboard.saveWokwi(); };
$("bb-smaller").onclick = () => { zoom = Math.max(0.5, zoom / 1.3); void breadboard.draw(); };
$("bb-larger").onclick = () => { zoom = Math.min(5, zoom * 1.3); void breadboard.draw(); };
bench.onWires.push(() => breadboard.drawSoon());
bench.onBench.push(() => { selected = -1; breadboard.drawSoon(); });
onLanguageChange(() => breadboard.drawSoon());
panes.register({ id: "breadboard", title: "toolbar.breadboard", element: $("p-breadboard"), button: $("b-breadboard"), dock: "right", onToggle: (visible) => { if (visible) void breadboard.draw(); } });
