/** Small helpers for the DOM and for SVG. */

const NS = "http://www.w3.org/2000/svg";
type Attrs = Record<string, string | number>;

/**
 * Returns the element with a fixed id.
 * @throws if it is missing: then the page itself is broken and the error should show up at once
 */
export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error("Missing element: " + id);
  return element as T;
}

/**
 * Creates an SVG element.
 * @param tag element name
 * @param attrs attributes to set
 * @param parent element to append the new one to, if any
 * @param text text content, if any
 */
export function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs, parent?: Element | null, text?: string): SVGElementTagNameMap[K] {
  const element = document.createElementNS(NS, tag);
  for (const key in attrs) element.setAttribute(key, String(attrs[key]));
  if (text !== undefined) element.textContent = text;
  if (parent) parent.appendChild(element);
  return element;
}

/**
 * Creates an HTML element.
 * @param tag element name
 * @param attrs attributes to set
 * @param parent element to append the new one to, if any
 * @param text text content, if any
 */
export function html<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, parent?: Element | null, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const key in attrs || {}) element.setAttribute(key, String((attrs as Attrs)[key]));
  if (text !== undefined) element.textContent = text;
  if (parent) parent.appendChild(element);
  return element;
}

/** Text of a caught value, which may be an Error or anything else that was thrown. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Name for a file to save: name of the setup, kind, date and time, so that every export makes a new file.
 * @param extension with its dot, such as ".json"
 * @param kind addition to the name, such as "-breadboard"
 */
export function fileName(name: string | undefined, extension: string, kind = ""): string {
  const now = new Date(), two = (n: number) => String(n).padStart(2, "0");
  const date = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join("-"), time = [two(now.getHours()), two(now.getMinutes()), two(now.getSeconds())].join("-");
  // The name may come from a link, so only harmless characters get into the file name.
  const clean = (name || "").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+/, "").slice(0, 80);
  return `${clean || "nandyard"}${kind}_${date}_${time}${extension}`;
}

/** Copies a text to the clipboard. Returns false if the browser allows neither way. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    // The clipboard API needs a secure context; on plain http the old copy command still works.
    const helper = document.createElement("textarea"), focused = document.activeElement;
    helper.value = text; helper.className = "copy-helper";
    // An open dialog keeps everything outside of it from being selected.
    (document.querySelector("dialog[open]") || document.body).appendChild(helper);
    helper.select();
    const done = document.execCommand("copy");
    helper.remove();
    if (focused instanceof HTMLElement) focused.focus();
    return done;
  }
}
