/**
 * Vector graphics: the bench and the timing diagram as stand-alone SVG, for print and typesetting.
 * The appearance is written into attributes instead of classes, without filters and without embedded HTML;
 * text stays text.
 */
import * as bench from "./bench";
import { $, fileName, html } from "./dom";
import { drawBench } from "./print/bench.ts";
import type { ModuleDef } from "./types";

/** Style properties that are copied from the computed style, for shapes and for text. */
const SHAPE = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "fill-opacity", "stroke-opacity"];
const TEXT = ["font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline"];
/** Default values, which need not be written. */
const DEFAULTS: Record<string, string> = {
  "stroke-width": "1px", "stroke-dasharray": "none", "stroke-linecap": "butt", "stroke-linejoin": "miter", "fill-opacity": "1", "stroke-opacity": "1",
  "font-weight": "400", "font-style": "normal", "text-anchor": "start", "dominant-baseline": "auto",
};

/**
 * Converts a colour as the browser reports it ("rgb(1, 2, 3)", "rgba(...)").
 * @param light mirror the lightness for print on white
 * @returns hex value and opacity, or null if the text is no such colour
 */
function color(value: string, light: boolean): { hex: string; opacity: number } | null {
  const m = /^rgba?\(([^)]+)\)$/.exec(value);
  if (!m) return null;
  const numbers = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  let [r, g, b] = numbers;
  const opacity = numbers.length > 3 ? numbers[3] : 1;
  if (light) {
    // Mirror the lightness and keep the hue: dark boards become light, white text becomes black.
    const max = Math.max(r, g, b), min = Math.min(r, g, b), sum = max + min;
    if (max === min) r = g = b = 255 - max;
    else {
      // Each channel keeps its distance to the middle, which preserves hue and saturation.
      const middle = sum / 2, target = (510 - sum) / 2;
      const shift = (x: number) => Math.round(Math.max(0, Math.min(255, target + (x - middle))));
      r = shift(r); g = shift(g); b = shift(b);
    }
  }
  return { hex: "#" + [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join(""), opacity };
}

/**
 * Writes the computed style of an element of the page into the attributes of its copy, recursively.
 * @param from element in the page
 * @param to its copy, which is modified
 * @returns false if the element draws nothing and should be removed from the copy
 */
function inlineStyle(from: Element, to: Element, light: boolean): boolean {
  const style = getComputedStyle(from);
  // Buttons for operating the page do not belong on paper.
  if (from.classList.contains("screen-only")) return false;
  if (style.display === "none" || style.visibility === "hidden") return false;
  const name = from.tagName.toLowerCase(), isGroup = name === "g" || name === "svg";
  for (const a of [...to.attributes]) if (a.name === "class" || a.name === "style" || a.name === "id" || a.name.startsWith("data-") || a.name === "tabindex" || a.name.startsWith("aria-") || a.name === "role") to.removeAttribute(a.name);
  if (style.opacity !== "1") to.setAttribute("opacity", style.opacity);
  if (isGroup) {
    // Backwards, because children are removed while walking.
    for (let i = from.children.length - 1; i >= 0; i--) if (!inlineStyle(from.children[i], to.children[i], light)) to.children[i].remove();
    return to.children.length > 0;
  }
  if (name === "title" || name === "desc") return false;
  let visible = false;
  for (const property of SHAPE) {
    let value = style.getPropertyValue(property);
    if (property === "fill" || property === "stroke") {
      const c = color(value, light);
      if (!c || c.opacity === 0) value = "none";
      else {
        value = c.hex;
        visible = true;
        if (c.opacity < 1) to.setAttribute(property + "-opacity", String(c.opacity));
      }
      // Black fill and no stroke are the SVG defaults.
      if (property === "fill" ? value !== "#000000" : value !== "none") to.setAttribute(property, value);
      else to.removeAttribute(property);
    } else if (value && value !== DEFAULTS[property] && !(property.endsWith("opacity") && to.hasAttribute(property))) to.setAttribute(property, value.replace(/px/g, ""));
  }
  if (!visible) return false;
  if (name === "text" || name === "tspan") {
    for (const property of TEXT) { const value = style.getPropertyValue(property); if (value && value !== DEFAULTS[property]) to.setAttribute(property, value.replace(/px$/, "")); }
    to.setAttribute("font-family", /mono/i.test(style.fontFamily) ? "DejaVu Sans Mono, monospace" : "DejaVu Sans, sans-serif");
    for (let i = from.children.length - 1; i >= 0; i--) if (!inlineStyle(from.children[i], to.children[i], light)) to.children[i].remove();
  }
  return true;
}

/** A number with at most two decimals. */
const num = (x: number): string => String(Math.round(x * 100) / 100);

/**
 * Turns an SVG of the page into a stand-alone file.
 * @param source the SVG element in the page
 * @param light colours for print on white instead of the dark screen colours
 * @param content group whose extent becomes the picture; its pan and zoom are dropped
 */
export function toSvg(source: SVGSVGElement, light: boolean, content?: SVGGraphicsElement): string {
  const copy = source.cloneNode(true) as SVGSVGElement;
  inlineStyle(source, copy, light);
  let box: { x: number; y: number; width: number; height: number };
  if (content) {
    const extent = content.getBBox(), index = [...source.children].indexOf(content);
    box = { x: extent.x - 12, y: extent.y - 12, width: extent.width + 24, height: extent.height + 24 };
    // Children may have been removed from the copy, so find the group by its transform first.
    const group = [...copy.children].find((c) => c.hasAttribute("transform")) || copy.children[index];
    if (group) group.removeAttribute("transform");
  } else box = { x: 0, y: 0, width: source.width.baseVal.value, height: source.height.baseVal.value };
  for (const a of [...copy.attributes]) copy.removeAttribute(a.name);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("viewBox", [box.x, box.y, box.width, box.height].map(num).join(" "));
  copy.setAttribute("width", num(box.width));
  copy.setAttribute("height", num(box.height));
  if (!light) {
    // The dark version needs its background, which the page provides through CSS.
    const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    for (const [k, v] of Object.entries({ x: num(box.x), y: num(box.y), width: num(box.width), height: num(box.height), fill: "#23262c" })) background.setAttribute(k, v);
    copy.prepend(background);
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(copy);
}

/**
 * The bench as a print drawing: drawn separately for paper, light, with wires that can be told apart
 * without colour. Shows the current positions of switches and displays.
 * @param crop only the groups that have a wire
 */
export function benchPrint(crop = false): string {
  const setup = bench.exportBench(), defs: Record<string, ModuleDef> = {}, state: Record<string, number> = {};
  // As on screen: without the hidden boards and the wires that end on them.
  const hidden = new Set(setup.editor?.hidden), seen = setup.editor?.wires?.map((w) => !w.boards.some((ref) => hidden.has(ref)));
  setup.boards = setup.boards.filter((b) => !hidden.has(b.ref));
  if (seen && setup.editor) { setup.wires = setup.wires?.filter((_, i) => seen[i]); setup.editor.wires = setup.editor.wires?.filter((_, i) => seen[i]); }
  for (const b of setup.boards) defs[b.module] = bench.moduleDef(b.module);
  if (bench.state) for (const ref of bench.unitInfo.keys()) {
    const unit = bench.state.units[ref];
    if (unit) state[ref] = unit.display ?? unit.Y ?? 0;
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + drawBench(setup, defs, { crop, state });
}

/** The bench as SVG: the print drawing if light, otherwise the picture as on screen, as always with finished boards. */
export const benchSvg = (light: boolean): string => (light && !bench.current.boards.some((b) => bench.moduleDef(b.module).panel) ? benchPrint() : toSvg($("bench") as unknown as SVGSVGElement, false, $("world") as unknown as SVGGraphicsElement));
/** The timing diagram as SVG. */
export const timingSvg = (light: boolean): string => toSvg($("timing-chart") as unknown as SVGSVGElement, light);

/**
 * Offers an SVG for download.
 * @param suffix appended to the name of the setup in the file name
 */
export function save(svg: string, suffix: string): void {
  const a = html("a", { download: fileName(bench.current.meta.name, ".svg", suffix) });
  a.href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
