/**
 * Rows of tabs by keyboard: the Tab key enters the row once, at the chosen tab; arrow keys, Home and End choose
 * another one and take the focus along.
 */

/**
 * The tab that a key leads to.
 * @param index the present tab
 * @param rtl true if the row runs from right to left, so that the next tab lies to the left
 * @returns the index of the tab, or -1 if the key means nothing here
 */
export function nextTab(key: string, index: number, count: number, rtl = false): number {
  if (!count) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
  return step ? (index + (rtl ? -step : step) + count) % count : -1;
}

/** Shows which tab of a row is chosen. */
export function markTab(tab: HTMLElement, chosen: boolean): void {
  tab.classList.toggle("on", chosen);
  tab.setAttribute("aria-selected", String(chosen));
  tab.tabIndex = chosen ? 0 : -1;
}

/**
 * Makes a row of tabs work with the keyboard.
 * @param remove called for the Delete key, if the tabs of this row can be closed
 */
export function tabKeys(row: HTMLElement, choose: (tab: HTMLElement) => void, remove?: (tab: HTMLElement) => void): void {
  row.addEventListener("keydown", (event) => {
    const tab = event.target instanceof Element ? event.target.closest<HTMLElement>("[role=tab]") : null;
    // After a click the keys still belong to the page.
    if (!tab || !tab.matches(":focus-visible") || event.ctrlKey || event.altKey || event.metaKey) return;
    const tabs = [...row.querySelectorAll<HTMLElement>("[role=tab]")], index = tabs.indexOf(tab);
    if (remove && event.key === "Delete") {
      event.preventDefault();
      remove(tab);
      return;
    }
    const next = tabs[nextTab(event.key, index, tabs.length, getComputedStyle(row).direction === "rtl")];
    if (!next) return;
    event.preventDefault();
    choose(next);
    next.focus();
  });
}
