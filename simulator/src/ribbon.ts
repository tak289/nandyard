/**
 * The toolbar as a ribbon: a row of tabs and, below it, the buttons of the chosen tab. What is needed all
 * the time (undo, language, help) stays in the tab row.
 */
import { $ } from "./dom";
import { logger } from "./log";
import { markTab, tabKeys } from "./tabs";

const log = logger("ribbon");
const STORE = "bitbench.tab";
/** Called after another tab was chosen, with its name. */
export const onTab: ((name: string) => void)[] = [];

/** Shows the buttons of one tab. */
export function showTab(name: string, remember = true): void {
  const tabs = [...$("tabs").querySelectorAll<HTMLElement>("[data-tab]")];
  if (!tabs.some((tab) => tab.dataset.tab === name)) name = tabs[0].dataset.tab || "";
  for (const tab of tabs) markTab(tab, tab.dataset.tab === name);
  for (const group of $("toolbar").querySelectorAll<HTMLElement>("[data-group]")) group.hidden = group.dataset.group !== name;
  if (remember) try { localStorage.setItem(STORE, name); } catch { /* storage blocked */ }
  log.debug("tab", name);
  for (const listener of onTab) listener(name);
  // The toolbar may have another height now; panes and the bench adapt on this event.
  window.dispatchEvent(new Event("resize"));
}

for (const tab of $("tabs").querySelectorAll<HTMLElement>("[data-tab]")) tab.onclick = () => showTab(tab.dataset.tab || "");
tabKeys($("tab-list"), (tab) => showTab(tab.dataset.tab || ""));
let saved: string | null = null;
try { saved = localStorage.getItem(STORE); } catch { /* storage blocked */ }
showTab(saved || "circuit", false);
