/** Wire list: all connections of the bench as a table. Each one can be disabled, enabled, selected and removed. */
import * as bench from "./bench";
import { $, html } from "./dom";
import { tr } from "./i18n";
import { pinLabel } from "./layout";
import * as panes from "./panes";

/** A pin as shown in the list: the last part gets its display name, for example "H.FF1.¬CLR". */
function displayName(pin: string): string {
  const dot = pin.lastIndexOf(".");
  return pin.slice(0, dot + 1) + pinLabel(pin.slice(dot + 1));
}

export const wires = {
  isOpen(): boolean { return panes.isOpen("wires"); },

  /** Builds the table from the wires of the bench. */
  draw(): void {
    if (!this.isOpen()) return;
    const list = $("wires-list"), all = bench.current.wires, selected = bench.selectedWireIndex();
    list.replaceChildren();
    all.forEach((wire, index) => {
      const row = html("tr", { class: (wire.disabled ? "disabled" : "") + (index === selected ? " selected" : "") }, list);
      html("span", { class: "wire-color" }, html("td", null, row)).style.background = wire.color;
      const enabled = html("input", { type: "checkbox", "aria-label": tr("wires.active") }, html("td", null, row));
      enabled.checked = !wire.disabled;
      enabled.onchange = () => bench.toggleWire(index, enabled.checked);
      html("td", { class: "wire-pin" }, row, displayName(wire.a.pin));
      html("td", { class: "wire-pin" }, row, displayName(wire.b.pin));
      html("td", { class: "wire-level", "data-index": index }, row);
      const remove = html("button", { class: "wire-remove", title: tr("toolbar.removeWire"), "aria-label": tr("toolbar.removeWire") }, html("td", null, row), "✕");
      remove.onclick = (e) => { e.stopPropagation(); bench.removeWire(index); };
      // A click anywhere else in the row selects the wire on the bench.
      row.onclick = (e) => { if (!(e.target instanceof HTMLInputElement)) bench.selectWire(index); };
    });
    const disabled = all.filter((w) => w.disabled).length;
    $("wires-summary").textContent = disabled ? tr("wires.summaryDisabled", all.length, disabled) : tr("wires.summary", all.length);
    $("wires-empty").hidden = all.length > 0;
    $("wires-table").hidden = !all.length;
    this.updateLevels();
  },

  /** Updates only the level column; called after every engine answer, so it touches the page as little as possible. */
  updateLevels(): void {
    if (!this.isOpen()) return;
    const state = bench.state, all = bench.current.wires;
    for (const cell of $("wires-list").querySelectorAll<HTMLElement>(".wire-level")) {
      const wire = all[Number(cell.dataset.index)];
      if (!wire) continue;
      const level = wire.disabled || !state ? "" : String(state.levels[wire.a.pin] ? 1 : 0);
      if (cell.textContent !== level) cell.textContent = level;
      cell.classList.toggle("high", level === "1");
    }
  },
};

bench.onWires.push(() => wires.draw());
bench.onState.push(() => wires.updateLevels());
$("wires-all-on").onclick = () => bench.setAllWires(true);
$("wires-all-off").onclick = () => bench.setAllWires(false);
panes.register({ id: "wires", title: "toolbar.wireList", element: $("p-wires"), button: $("b-wirelist"), dock: "right", onToggle: () => wires.draw() });
