/**
 * Keyboard shortcuts: one table per page, from which the key handler, the tooltips and the help take what they show.
 */
import { html } from "./dom";
import { tr } from "./i18n";

export interface Shortcut {
  /** Keys as normalised by keyOf; any of them triggers the shortcut. */
  keys: string[];
  /** What the help shows, if it is not the list of keys: names of keys, each one drawn as a key. */
  show?: string[];
  /** Message key of the explanation. */
  text: string;
  /** Button that the key presses. While it is disabled or its exercise is missing, the key does nothing. */
  button?: string;
  /** Action for shortcuts without a button. */
  run?: (key: string, event: KeyboardEvent) => void;
  /** True if holding the key repeats the action. */
  repeat?: boolean;
}

/** Keys whose name differs between languages. */
const NAMES: Record<string, string> = { Space: "key.space", Delete: "key.delete", Shift: "key.shift", Mod: "key.ctrl" };
const SIGNS: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc", "-": "−" };

/** The name of a key for the reader: "Mod+z" becomes "Ctrl+Z". */
export function keyName(key: string): string {
  return key.split(/(?<=.)\+(?=.)/).map((part) => (NAMES[part] ? tr(NAMES[part]) : SIGNS[part] || (part.length === 1 ? part.toUpperCase() : part))).join("+");
}

/** The name of an input's key where there is little room: "Shift+1" becomes "⇧1". */
export const shortKey = (key: string): string => key.replace("Shift+", "⇧").toUpperCase();

/**
 * The key of an event in a form that does not depend on the keyboard: digits and, for scripts other than Latin,
 * letters follow the place of the key. Returns "" for combinations that belong to browser or system.
 */
export function keyOf(event: KeyboardEvent): string {
  if (event.altKey || event.getModifierState("AltGraph")) return "";
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code), letter = /^Key([A-Z])$/.exec(event.code);
  let key = event.key === " " ? "Space" : event.key;
  if (digit && !(event.code.startsWith("Numpad") && event.key.length > 1)) key = (event.shiftKey ? "Shift+" : "") + digit[1];
  else if (key.length === 1) key = letter && !/^[a-z]$/i.test(key) ? letter[1].toLowerCase() : key.toLowerCase();
  if (!(event.ctrlKey || event.metaKey)) return key;
  return "Mod+" + (event.shiftKey && key.length === 1 ? "Shift+" : "") + key;
}

/** Like keyOf, but tells a letter with Shift from the same letter alone. The fixed keys treat both alike. */
export function inputKeyOf(event: KeyboardEvent): string {
  const key = keyOf(event);
  return event.shiftKey && /^[a-z]$/.test(key) ? "Shift+" + key : key;
}

/** True if the element takes typed text, so that no key may be taken away from it. */
function takesText(element: Element): boolean {
  if (element instanceof HTMLInputElement) return !["checkbox", "radio", "button", "file"].includes(element.type);
  return element instanceof HTMLTextAreaElement || element instanceof HTMLCanvasElement || (element instanceof HTMLElement && element.isContentEditable);
}

/** True while the focus was last moved by pointer. A button that was clicked must not react to the space bar again. */
let byPointer = false;

/**
 * Lets the keys of the table work on this page.
 * @param own keys that the user can choose; they are asked first and return true for a key that is theirs
 */
export function installShortcuts(list: Shortcut[], own: (key: string, event: KeyboardEvent) => boolean = () => false): void {
  const byKey = new Map(list.flatMap((shortcut) => shortcut.keys.map((key): [string, Shortcut] => [key, shortcut])));
  for (const { button, keys } of list) if (button) document.getElementById(button)?.setAttribute("aria-keyshortcuts", keys.map((key) => key.replace("Mod", "Control")).join(" "));
  window.addEventListener("pointerdown", () => { byPointer = true; }, true);
  window.addEventListener("keydown", (event) => { if (event.key === "Tab") byPointer = false; }, true);
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
    const focused = document.activeElement;
    if (focused && takesText(focused)) return;
    if (own(inputKeyOf(event), event)) return event.preventDefault();
    const key = keyOf(event), shortcut = byKey.get(key);
    if (!shortcut) return;
    if (focused instanceof HTMLElement && focused !== document.body && !key.startsWith("Mod+")) {
      // Who walks through the page with Tab operates the focused element with the space bar, and a list with its keys.
      const own = focused instanceof HTMLSelectElement || key === "Space";
      if (own && !byPointer) return;
      if (focused instanceof HTMLSelectElement && key.startsWith("Arrow")) return;
      if (own) focused.blur();
    }
    event.preventDefault();
    if (event.repeat && !shortcut.repeat) return;
    if (shortcut.run) return shortcut.run(key, event);
    const button = shortcut.button ? document.getElementById(shortcut.button) : null;
    if (button && !button.hidden) button.click();
  });
}

/** Draws the keys of a shortcut, such as the keys Ctrl+Z. */
export function drawKeys(box: HTMLElement, shortcut: Shortcut): void {
  (shortcut.show || shortcut.keys).forEach((key, i) => { if (i) box.append(" "); html("kbd", null, box, keyName(key)); });
}

/** Fills a table with the shortcuts: keys on one side, what they do on the other. */
export function drawShortcuts(table: HTMLElement, list: Shortcut[]): void {
  table.replaceChildren();
  for (const shortcut of list) {
    const row = html("tr", null, table);
    drawKeys(html("td", null, row), shortcut);
    html("td", null, row, tr(shortcut.text));
  }
}
