/** The dialog that gives the inputs of the bench other keys. */
import * as bench from "./bench";
import { $, html } from "./dom";
import { onLanguageChange, tr } from "./i18n";
import { fixedMeaning, isInputKey } from "./input-keys";
import { inputKeyOf, keyName } from "./shortcuts";

const dialog = $<HTMLDialogElement>("d-keys");
/** The input that waits for its new key. */
let waiting = "";

const note = (text: string): void => { $("d-keys-note").textContent = text; };
const choices = (): HTMLButtonElement[] => [...$("d-keys-content").querySelectorAll<HTMLButtonElement>(".key-choice")];

/** Lists the inputs board by board, each with its key. */
function drawList(): void {
  const box = $("d-keys-content"), keys = bench.current.keys, focused = document.activeElement?.closest<HTMLElement>(".key-choice")?.dataset.id;
  const scroll = box.scrollTop;
  box.replaceChildren();
  let board = "";
  for (const { id } of bench.inputs()) {
    const ref = id.split(".")[0];
    if (ref !== board) { board = ref; html("h3", null, box, `${bench.moduleDef(bench.board(ref)?.module || "").name} [${ref}]`); }
    const row = html("div", { class: "key-row" }, box), active = id === waiting;
    html("span", null, row, id.slice(ref.length + 1));
    const choice = html("button", { class: "key-choice" + (active ? " active" : ""), "data-id": id, "aria-label": id + ": " + (keys[id] ? keyName(keys[id]) : "–"), "aria-pressed": String(active) }, row, active ? "…" : keys[id] ? keyName(keys[id]) : "–");
    choice.onclick = () => wait(active ? "" : id);
    const remove = html("button", { class: "key-remove", title: tr("keys.remove"), "aria-label": tr("keys.remove") }, row, "✕");
    remove.disabled = !keys[id];
    remove.onclick = () => { waiting = ""; bench.setInputKey(id, ""); note(""); drawList(); };
  }
  if (!box.children.length) html("p", null, box, tr("keys.none"));
  box.scrollTop = scroll;
  const again = waiting || focused;
  if (again) choices().find((choice) => choice.dataset.id === again)?.focus({ preventScroll: true });
}

/** Waits for the new key of an input, or for none with "". */
function wait(id: string): void {
  waiting = id;
  note(id ? tr("keys.press", id) : "");
  drawList();
}

/** Opens the dialog. @param id the input that gets a new key at once, or "" to show the list only */
function open(id = ""): void {
  if (!dialog.open) dialog.showModal();
  wait(id);
  if (id) choices().find((choice) => choice.dataset.id === id)?.scrollIntoView({ block: "center" });
}

dialog.addEventListener("keydown", (event) => {
  if (!waiting || event.isComposing || event.key === "Tab" || ["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock"].includes(event.key)) return;
  event.preventDefault(); event.stopPropagation();
  if (event.repeat) return;
  const id = waiting, key = inputKeyOf(event);
  if (event.key === "Escape") return wait("");
  if (event.key === "Delete" || event.key === "Backspace") { bench.setInputKey(id, ""); return wait(""); }
  if (!isInputKey(key)) { const meaning = fixedMeaning(key); return note(meaning ? tr("keys.fixed", keyName(key), tr(meaning)) : tr("keys.unusable")); }
  const other = Object.keys(bench.current.keys).find((name) => name !== id && bench.current.keys[name] === key);
  bench.setInputKey(id, key);
  wait("");
  const old = other ? bench.current.keys[other] : "";
  note(other ? tr("keys.swapped", id, keyName(key), other, old ? keyName(old) : "–") : tr("keys.set", id, keyName(key)));
}, true);
// Escape ends the waiting first, then closes the dialog.
dialog.addEventListener("cancel", (event) => { if (waiting) { event.preventDefault(); wait(""); } });
dialog.addEventListener("close", () => { waiting = ""; });

$("b-keys").onclick = () => open();
$("d-keys-close").onclick = () => dialog.close();
$("d-keys-reset").onclick = () => { bench.resetInputKeys(); wait(""); };
bench.ui.keys = open;
onLanguageChange(() => { if (dialog.open) wait(waiting); });
