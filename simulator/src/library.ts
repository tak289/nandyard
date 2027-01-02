/**
 * The user library: circuits that users contribute by a pull request. An entry is one file in content/library, which
 * is an exported bench with a title, an author and a code of its own. Nandyard writes the file and opens GitHub with
 * it; nothing is sent before the user confirms it there.
 */
import * as api from "./api";
import * as bench from "./bench";
import { $, html } from "./dom";
import { tr } from "./i18n";
import { REPOSITORY, entryName, entryOf, newCode, uploadAddress } from "./entry";
import { idText } from "./states";
import { tests } from "./tests";
import type { Setup } from "./types";

const dialog = $<HTMLDialogElement>("d-submit");
const title = $<HTMLInputElement>("submit-title"), about = $<HTMLInputElement>("submit-about"), author = $<HTMLInputElement>("submit-author"), listed = $<HTMLInputElement>("submit-listed");
/** The code of the entry; it stays the same while the dialog is open. */
let code = "";

/** Writes what is missing, or the code the circuit will have. */
function note(): void {
  const missing = !bench.current.wires.length ? tr("library.needWires") : !tests.steps().length ? tr("library.needSteps") : !title.value.trim() ? tr("library.needTitle") : "";
  $("submit-note").textContent = missing || tr("library.code", idText(code));
  for (const id of ["submit-github", "submit-file"]) $<HTMLButtonElement>(id).disabled = !!missing;
}
const entry = (): Setup => entryOf(bench.exportBench(), { title: title.value, description: about.value, author: author.value, listed: listed.checked, code });

/** Offers the entry as a file under the name it has in the library. */
function save(made: Setup): void {
  const a = html("a", { href: URL.createObjectURL(new Blob([JSON.stringify(made, null, 1) + "\n"], { type: "application/json" })), download: entryName(made) + ".json" }, document.body);
  a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

$("b-submit").onclick = () => {
  void (async () => {
    let taken: Record<string, string> = {};
    try { taken = await api.codes(); } catch { /* the check of the pull request finds a code that is taken */ }
    code = newCode(Object.keys(taken));
    title.value = bench.current.meta.title || "";
    about.value = bench.current.meta.description || "";
    author.value = bench.current.meta.author || "";
    note();
    dialog.showModal();
  })();
};
title.oninput = note;
$("submit-close").onclick = () => dialog.close();
$("submit-file").onclick = () => save(entry());
$("submit-github").onclick = () => {
  const made = entry(), address = uploadAddress(made);
  // An address has room for small circuits only. For others GitHub opens its upload page, and the file is saved for it.
  if (!address) { save(made); $("submit-note").textContent = tr("library.upload", entryName(made) + ".json"); }
  window.open(address || REPOSITORY + "/upload/main/simulator/content/library", "_blank", "noopener");
};
