/**
 * Tooltips. Every element with a title gets one, with the key that does the same; the drawing of the bench describes
 * its parts through a function. They appear when the pointer rests, when an element gets the focus by keyboard, and
 * on a touch screen when a button is held: the button then only explains itself and does nothing.
 */
import { html } from "./dom";
import { drawKeys, type Shortcut } from "./shortcuts";

/** Milliseconds until the tooltip appears: pointer at rest, finger held. */
const REST = 450, HOLD = 550;
/** Distance to the element and to the edge of the window, in pixels. */
const GAP = 8;

export interface Tip { title?: string; text?: string; keys?: string[]; at: Element }
/** Describes an element that has no title, or returns null. */
type Describer = (target: Element) => Tip | null;

const box = html("div", { id: "tip", role: "tooltip", hidden: "" });
let timer = 0, shown: Element | null = null, waiting: Element | null = null;
/** The title taken from the shown element, so that the browser does not add its own tooltip. */
let taken = "";
/** True after a held button has shown its tooltip: the click that follows is not meant. */
let swallow = false;

/** Takes the tooltip away. */
export function hideTip(): void {
  clearTimeout(timer);
  waiting = null;
  if (!shown) return;
  if (taken && !shown.hasAttribute("title")) shown.setAttribute("title", taken);
  if (shown.getAttribute("aria-describedby") === "tip") shown.removeAttribute("aria-describedby");
  shown = null; taken = "";
  box.hidden = true;
}

/**
 * Switches the tooltips of the page on.
 * @param shortcuts keys of the page; a button shows the one that presses it
 * @param describe describes the parts of a drawing
 */
export function installTips(shortcuts: Shortcut[], describe: Describer = () => null): void {
  const keyFor = new Map(shortcuts.filter((s) => s.button).map((s) => [s.button as string, s]));
  const find = (target: EventTarget | null): Tip | null => {
    if (!(target instanceof Element)) return null;
    if (shown?.contains(target) && taken) return { text: taken, at: shown };
    const at = target.closest("[title]"), text = at?.getAttribute("title");
    return at && text ? { text, at } : describe(target);
  };
  const show = (tip: Tip): void => {
    hideTip();
    // The element may have left the page while the pointer rested.
    if (!tip.at.isConnected || (!tip.title && !tip.text)) return;
    shown = tip.at;
    box.replaceChildren();
    if (tip.title) html("strong", null, box, tip.title);
    if (tip.text) html("span", null, box, tip.text);
    const shortcut = tip.keys?.length ? { keys: tip.keys, text: "" } : keyFor.get(tip.at.id);
    if (shortcut) drawKeys(html("span", { class: "tip-keys" }, box), shortcut);
    if (tip.at.hasAttribute("title")) { taken = tip.at.getAttribute("title") as string; tip.at.removeAttribute("title"); tip.at.setAttribute("aria-describedby", "tip"); }
    // An open dialog covers everything that is not inside of it.
    (tip.at.closest("dialog[open]") || document.body).append(box);
    box.hidden = false;
    const r = tip.at.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = Math.max(GAP, Math.min(window.innerWidth - w - GAP, r.left + r.width / 2 - w / 2)) + "px";
    box.style.top = (r.bottom + GAP + h <= window.innerHeight ? r.bottom + GAP : Math.max(GAP, r.top - GAP - h)) + "px";
  };
  const later = (target: EventTarget | null, delay: number, held = false): void => {
    const tip = find(target);
    if (tip && (tip.at === shown || tip.at === waiting)) return;
    hideTip();
    if (!tip) return;
    waiting = tip.at;
    // Described anew when it appears: levels may have changed meanwhile.
    timer = window.setTimeout(() => { const now = find(target); if (now) { show(now); swallow = held; } }, delay);
  };

  let startX = 0, startY = 0;
  document.addEventListener("pointerover", (e) => { if (e.pointerType === "mouse" && !e.buttons) later(e.target, REST); });
  document.documentElement.addEventListener("pointerleave", hideTip);
  document.addEventListener("pointerdown", (e) => {
    hideTip(); swallow = false;
    startX = e.clientX; startY = e.clientY;
    if (e.pointerType !== "mouse" && e.target instanceof Element && e.target.closest("button[title], a[title]")) later(e.target, HOLD, true);
  }, true);
  document.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse" && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) hideTip(); }, true);
  // Lifted early, it was a tap. A tooltip that is there stays until the next touch.
  document.addEventListener("pointerup", () => { if (!shown) hideTip(); }, true);
  document.addEventListener("pointercancel", hideTip, true);
  document.addEventListener("click", (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  document.addEventListener("contextmenu", (e) => { if (swallow) e.preventDefault(); }, true);
  document.addEventListener("focusin", (e) => { if (e.target instanceof HTMLElement && e.target.matches(":focus-visible") && !e.target.matches("input, textarea")) later(e.target, REST); });
  document.addEventListener("focusout", hideTip);
  document.addEventListener("keydown", hideTip, true);
  document.addEventListener("scroll", hideTip, true);
  document.addEventListener("wheel", hideTip, { capture: true, passive: true });
}
