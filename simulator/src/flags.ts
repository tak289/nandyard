/**
 * Small flags as SVG, so that they look the same on every device (emoji flags are missing on Windows).
 * Simplified drawings without coats of arms. Arabic belongs to no single country and gets a letter instead.
 */
import { el } from "./dom";

type Draw = (s: SVGSVGElement) => void;
/** Rectangle. */
const r = (s: SVGSVGElement, x: number, y: number, w: number, h: number, fill: string) => el("rect", { x, y, width: w, height: h, fill }, s);
/** Stroked path. */
const p = (s: SVGSVGElement, d: string, stroke: string, width: number) => el("path", { d, fill: "none", stroke, "stroke-width": width }, s);
/** Three horizontal stripes. */
const horizontal = (a: string, b: string, c: string): Draw => (s) => { r(s, 0, 0, 30, 20, a); r(s, 0, 6.67, 30, 6.67, b); r(s, 0, 13.33, 30, 6.67, c); };
/** Three vertical stripes. */
const vertical = (a: string, b: string, c: string): Draw => (s) => { r(s, 0, 0, 10, 20, a); r(s, 10, 0, 10, 20, b); r(s, 20, 0, 10, 20, c); };
/** Nordic cross, optionally with a second colour inside. */
const cross = (ground: string, outer: string, inner?: string): Draw => (s) => {
  r(s, 0, 0, 30, 20, ground);
  p(s, "M10 0V20M0 10H30", outer, inner ? 6 : 4);
  if (inner) p(s, "M10 0V20M0 10H30", inner, 3);
};
/** Five-pointed star. */
const star = (s: SVGSVGElement, cx: number, cy: number, radius: number, fill: string) => {
  let d = "";
  for (let i = 0; i < 10; i++) {
    const w = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? radius * 0.4 : radius;
    d += (i ? "L" : "M") + (cx + rr * Math.cos(w)).toFixed(2) + " " + (cy + rr * Math.sin(w)).toFixed(2);
  }
  el("path", { d: d + "Z", fill }, s);
};

const FLAGS: Record<string, Draw> = {
  de: horizontal("#000", "#d00", "#ffce00"),
  nl: horizontal("#ae1c28", "#fff", "#21468b"),
  hu: horizontal("#ce2939", "#fff", "#477050"),
  fr: vertical("#0055a4", "#fff", "#ef4135"),
  it: vertical("#009246", "#fff", "#ce2b37"),
  ro: vertical("#002b7f", "#fcd116", "#ce1126"),
  es: (s) => { r(s, 0, 0, 30, 20, "#aa151b"); r(s, 0, 5, 30, 10, "#f1bf00"); },
  pt: (s) => { r(s, 0, 0, 12, 20, "#046a38"); r(s, 12, 0, 18, 20, "#da291c"); el("circle", { cx: 12, cy: 10, r: 4, fill: "#ffe900" }, s); },
  pl: (s) => { r(s, 0, 0, 30, 10, "#fff"); r(s, 0, 10, 30, 10, "#dc143c"); },
  uk: (s) => { r(s, 0, 0, 30, 10, "#0057b7"); r(s, 0, 10, 30, 10, "#ffd700"); },
  sv: cross("#006aa7", "#fecc00"),
  da: cross("#c8102e", "#fff"),
  fi: cross("#fff", "#003580"),
  nb: cross("#ba0c2f", "#fff", "#00205b"),
  cs: (s) => { r(s, 0, 0, 30, 10, "#fff"); r(s, 0, 10, 30, 10, "#d7141a"); el("path", { d: "M0 0L15 10L0 20Z", fill: "#11457e" }, s); },
  el: (s) => {
    r(s, 0, 0, 30, 20, "#0d5eaf");
    for (const y of [2.22, 6.67, 11.11, 15.56]) r(s, 0, y, 30, 2.22, "#fff");
    r(s, 0, 0, 11.1, 11.1, "#0d5eaf"); p(s, "M5.55 0V11.1M0 5.55H11.1", "#fff", 2.2);
  },
  tr: (s) => {
    r(s, 0, 0, 30, 20, "#e30a17");
    el("circle", { cx: 11, cy: 10, r: 5, fill: "#fff" }, s); el("circle", { cx: 12.3, cy: 10, r: 4, fill: "#e30a17" }, s);
    star(s, 17.5, 10, 2.5, "#fff");
  },
  zh: (s) => {
    r(s, 0, 0, 30, 20, "#de2910"); star(s, 6, 6, 3.4, "#ffde00");
    for (const [x, y] of [[12, 2.5], [14.5, 5], [14.5, 8.5], [12, 11]]) star(s, x, y, 1.2, "#ffde00");
  },
  ar: (s) => {
    r(s, 0, 0, 30, 20, "#006c35");
    const t = el("text", { x: 15, y: 15, "text-anchor": "middle", fill: "#fff", "font-size": 15 }, s, "ع");
    t.setAttribute("class", "flag-text");
  },
  en: (s) => {                 // Union Jack, simplified
    r(s, 0, 0, 30, 20, "#012169");
    p(s, "M0 0L30 20M30 0L0 20", "#fff", 4); p(s, "M0 0L30 20M30 0L0 20", "#c8102e", 1.6);
    p(s, "M15 0V20M0 10H30", "#fff", 6.6); p(s, "M15 0V20M0 10H30", "#c8102e", 4);
  },
};

/**
 * Returns the flag for a language.
 * @param code language code; unknown codes get the English flag
 */
export function flag(code: string): SVGSVGElement {
  const s = el("svg", { viewBox: "0 0 30 20", class: "flag", "aria-hidden": "true" });
  (FLAGS[code] || FLAGS.en)(s);
  return s;
}
