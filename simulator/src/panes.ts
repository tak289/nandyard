/**
 * Pane management: the panes (timing diagram, test steps, wire list, breadboard) sit as tabs in two docks
 * beside and below the bench. The dividers can be dragged, and every pane can be closed, moved to the other
 * dock and enlarged to the whole area. The arrangement is remembered in the browser.
 */
import { html } from "./dom";
import { onLanguageChange, tr } from "./i18n";
import { logger } from "./log";
import { markTab, tabKeys } from "./tabs";

const log = logger("panes");

export type Dock = "right" | "bottom";
export interface Pane {
  id: string;
  /** Message key of the tab text. */
  title: string;
  element: HTMLElement;
  /** Toolbar button that switches the pane on and off. */
  button?: HTMLElement;
  /** Dock in which the pane opens the first time. */
  dock: Dock;
  /** Called when the pane becomes visible or invisible. */
  onToggle?: (visible: boolean) => void;
}
interface Placement { dock: Dock; open: boolean }
interface State {
  placement: Record<string, Placement>;
  /** The selected tab of each dock. */
  active: Record<Dock, string | null>;
  /** Width of the right dock and height of the bottom dock in pixels. */
  size: Record<Dock, number>;
  maximized: Dock | null;
}

const STORE = "bitbench-layout";
const DOCKS: Dock[] = ["right", "bottom"];
const DEFAULT_SIZE: Record<Dock, number> = { right: 360, bottom: 240 };
const panes: Pane[] = [];
const state: State = { placement: {}, active: { right: null, bottom: null }, size: { ...DEFAULT_SIZE }, maximized: null };
const visible = new Set<string>();
/** Called after every change of the arrangement, because the free area of the bench has changed. */
export const onResize: (() => void)[] = [];

// Restore the remembered arrangement. Anything unreadable is ignored and the defaults apply.
try {
  const saved = JSON.parse(localStorage.getItem(STORE) || "null") as Partial<State> | null;
  if (saved && typeof saved === "object") {
    if (saved.placement) state.placement = Object.fromEntries(Object.entries(saved.placement).filter(([, place]) => DOCKS.includes(place?.dock)));
    if (saved.active) state.active = { right: saved.active.right ?? null, bottom: saved.active.bottom ?? null };
    for (const d of DOCKS) if (saved.size && Number.isFinite(saved.size[d])) state.size[d] = saved.size[d];
  }
} catch { /* no remembered arrangement */ }

// Build the two docks: a drag handle, a head with tabs and two buttons, and the content area.
const parts = {} as Record<Dock, { dock: HTMLElement; tabs: HTMLElement; content: HTMLElement; move: HTMLButtonElement; maximize: HTMLButtonElement }>;
for (const d of DOCKS) {
  const dock = html("div", { id: "dock-" + d, class: "dock", hidden: "" });
  const handle = html("div", { class: "handle" });
  const head = html("div", { class: "dock-head" });
  const tabs = html("div", { class: "tabs", role: "tablist" });
  const move = html("button", { class: "dock-button" });
  const maximize = html("button", { class: "dock-button" });
  move.textContent = d === "right" ? "⬓" : "◨";
  const content = html("div", { class: "dock-content" });
  head.append(tabs, move, maximize);
  dock.append(handle, head, content);
  document.body.append(dock);
  parts[d] = { dock, tabs, content, move, maximize };
  tabKeys(tabs, (tab) => choose(tab.dataset.pane || ""), (tab) => shut(tab.dataset.pane || ""));
  move.onclick = () => { const id = state.active[d]; if (id) moveTo(id, d === "right" ? "bottom" : "right"); };
  maximize.onclick = () => { state.maximized = state.maximized === d ? null : d; arrange(); };

  // Dragging the divider: remember pointer position and size at the start, then follow the pointer.
  let start: { pointer: number; size: number } | null = null, frame = 0;
  handle.addEventListener("pointerdown", (e) => {
    handle.setPointerCapture(e.pointerId);
    start = { pointer: d === "right" ? e.clientX : e.clientY, size: dock[d === "right" ? "offsetWidth" : "offsetHeight"] };
    if (state.maximized) { state.maximized = null; arrange(false); }
    e.preventDefault();
  });
  handle.addEventListener("pointermove", (e) => {
    if (!start) return;
    state.size[d] = start.size + start.pointer - (d === "right" ? e.clientX : e.clientY);
    // Once per picture is enough, however often the pointer reports.
    frame ||= requestAnimationFrame(() => { frame = 0; resize(); resized(); });
  });
  const end = (): void => {
    if (!start) return;
    start = null;
    cancelAnimationFrame(frame); frame = 0;
    resize(); resized(); store();
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}

/** Placement of a pane; a pane that was never placed starts closed in its default dock. */
function placement(pane: Pane): Placement { return (state.placement[pane.id] ||= { dock: pane.dock, open: false }); }
/** The open panes of one dock in the order of their registration. */
const openIn = (d: Dock): Pane[] => panes.filter((p) => placement(p).open && placement(p).dock === d);

/** The tab of every pane with its close button. They stay the same elements, so that the focus stays as well. */
const tabs = new Map<string, { pair: HTMLElement; tab: HTMLButtonElement; close: HTMLButtonElement }>();
function tabOf(pane: Pane): { pair: HTMLElement; tab: HTMLButtonElement; close: HTMLButtonElement } {
  let entry = tabs.get(pane.id);
  if (!entry) {
    const pair = html("span", { class: "tab-pair", role: "presentation" });
    const tab = html("button", { class: "tab-button", role: "tab", id: "tab-" + pane.id, "aria-controls": pane.element.id, "data-pane": pane.id }, pair);
    const close = html("button", { class: "tab-close" }, pair, "✕");
    tab.onclick = () => choose(pane.id);
    close.onclick = () => shut(pane.id);
    tabs.set(pane.id, entry = { pair, tab, close });
    pane.element.setAttribute("role", "tabpanel"); pane.element.setAttribute("aria-labelledby", tab.id);
  }
  return entry;
}
/** Closes a pane by its tab; the focus goes to the tab that is chosen then. */
function shut(id: string): void {
  const focused = tabs.get(id)?.pair.contains(document.activeElement), pane = panes.find((p) => p.id === id);
  show(id, false);
  const next = pane && state.active[placement(pane).dock];
  if (focused && next) tabs.get(next)?.tab.focus();
}
/** Brings an open pane to the front of its dock. */
function choose(id: string): void {
  const pane = panes.find((p) => p.id === id);
  if (pane) { state.active[placement(pane).dock] = id; arrange(); }
}

/** Brings the tabs and the contents of a dock in line with the state. Returns the pane that is shown in it, if any. */
function fillDock(d: Dock): string | null {
  const part = parts[d], open = openIn(d);
  // The active tab must be one of the open panes; otherwise take the last one.
  if (!open.some((p) => p.id === state.active[d])) state.active[d] = open.length ? open[open.length - 1].id : null;
  part.dock.hidden = !open.length;
  if (state.maximized === d && !open.length) state.maximized = null;

  const pairs = open.map((pane) => tabOf(pane).pair);
  if (pairs.length !== part.tabs.children.length || pairs.some((pair, i) => part.tabs.children[i] !== pair)) part.tabs.replaceChildren(...pairs);
  for (const pane of open) {
    const { tab, close } = tabOf(pane);
    markTab(tab, pane.id === state.active[d]);
    tab.textContent = tr(pane.title);
    close.title = tr("dialog.close"); close.setAttribute("aria-label", tr("dialog.close") + ": " + tr(pane.title));
  }

  // Content: every pane of this dock lives in its content area, only the active one is shown.
  for (const pane of panes) if (placement(pane).dock === d) {
    if (pane.element.parentElement !== part.content) part.content.append(pane.element);
    pane.element.hidden = pane.id !== state.active[d];
  }
  part.move.title = tr(d === "right" ? "pane.moveBottom" : "pane.moveSide"); part.move.setAttribute("aria-label", part.move.title);
  part.maximize.textContent = state.maximized === d ? "⤡" : "⤢";
  part.maximize.title = tr(state.maximized === d ? "pane.restore" : "pane.maximize"); part.maximize.setAttribute("aria-label", part.maximize.title);
  part.dock.classList.toggle("maximized", state.maximized === d);
  return state.active[d];
}

/** Keeps the sizes of the docks inside the window and hands them to the stylesheet. This is all that dragging a divider changes. */
function resize(): void {
  const root = document.documentElement.style;
  const footer = document.getElementById("status")?.offsetHeight || 34, top = document.getElementById("toolbar")?.offsetHeight || 48;
  const height = window.innerHeight - top - footer;
  state.size.right = Math.round(Math.max(220, Math.min(state.size.right, window.innerWidth - 120)));
  state.size.bottom = Math.round(Math.max(110, Math.min(state.size.bottom, height - 100)));
  const right = parts.right.dock.hidden ? 0 : state.maximized === "right" ? window.innerWidth : Math.min(state.size.right, window.innerWidth);
  const bottom = parts.bottom.dock.hidden ? 0 : state.maximized === "bottom" ? height : state.size.bottom;
  root.setProperty("--right", (state.maximized === "bottom" ? 0 : right) + "px");
  root.setProperty("--bottom", bottom + "px");
  root.setProperty("--dock-right", right + "px");
  root.setProperty("--footer", footer + "px");
  root.setProperty("--top", top + "px");
  parts.right.dock.classList.toggle("covered", state.maximized === "bottom");
}
/** Tells everyone who depends on the free area. */
const resized = (): void => { for (const listener of onResize) listener(); };
/** Stores the arrangement for the next visit. */
function store(): void { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* storage full or blocked */ } }

/**
 * Brings the page in line with the state: tabs, the visible pane of each dock, and the sizes.
 * @param done false if the arrangement is the same as before, for example in another language or window
 */
function arrange(done = true): void {
  const shown = new Set(DOCKS.map(fillDock));
  resize();
  // Tell the panes whose visibility changed.
  for (const pane of panes) {
    pane.button?.classList.toggle("on", placement(pane).open);
    const now = shown.has(pane.id);
    if (now !== visible.has(pane.id)) {
      if (now) visible.add(pane.id); else visible.delete(pane.id);
      log.debug(pane.id, now ? "shown" : "hidden");
      pane.onToggle?.(now);
    }
  }
  resized();
  if (done) store();
}

/**
 * Adds a pane. Its toolbar button opens it, and closes it again if it is already in front.
 */
export function register(pane: Pane): void {
  panes.push(pane);
  pane.element.classList.add("pane");
  if (pane.button) pane.button.onclick = () => {
    const place = placement(pane);
    show(pane.id, !(place.open && state.active[place.dock] === pane.id));
  };
  arrange(false);
}

/** True if the pane is open and its tab is selected. */
export function isOpen(id: string): boolean { return visible.has(id); }

/** Opens a pane and brings it to the front, or closes it. */
export function show(id: string, open: boolean): void {
  const pane = panes.find((p) => p.id === id);
  if (!pane) return;
  const place = placement(pane);
  place.open = open;
  if (open) state.active[place.dock] = id;
  arrange();
}

/** Moves a pane to the other dock and opens it there. */
export function moveTo(id: string, dock: Dock): void {
  const pane = panes.find((p) => p.id === id);
  if (!pane) return;
  const place = placement(pane);
  if (state.maximized === place.dock) state.maximized = null;
  place.dock = dock; place.open = true; state.active[dock] = id;
  arrange();
}

/** The area that the docks take away from the window, in pixels. */
export function margins(): { right: number; bottom: number } {
  const right = parts.right.dock, bottom = parts.bottom.dock;
  return { right: right.hidden || right.classList.contains("covered") ? 0 : right.offsetWidth, bottom: bottom.hidden ? 0 : bottom.offsetHeight };
}

/** Closes all panes and restores the default docks and sizes. */
export function reset(): void {
  state.placement = {}; state.maximized = null; state.size = { ...DEFAULT_SIZE };
  arrange();
}

window.addEventListener("resize", () => arrange(false));
onLanguageChange(() => arrange(false));
