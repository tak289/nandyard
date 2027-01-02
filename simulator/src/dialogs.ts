/** Dialogs: module and example chooser, file menu, share link, module information, parameters, language, help. */
import * as states from "./states";
import { idText as codeText } from "./states";
import { onTab } from "./ribbon";
import * as api from "./api";
import {
  EMPTY_BENCH, addBoard, board, createLink, current, exportFile, importFile, keptBench, loadFresh, moduleDef, notify, recoverBench, remember,
  sendSetup, setHidden, showAll, ui as benchUi, unitInfo,
} from "./bench";
import { addMine, myBoards } from "./creator";
import { showLinks } from "./about";
import { benchShortcuts } from "./bench-keys";
import { $, copyText, errorText, html } from "./dom";
import { flag } from "./flags";
import { LANGUAGES, isolate, language, setLanguage, tr } from "./i18n";
import { moduleTitle } from "./layout";
import { logger } from "./log";
import { drawShortcuts } from "./shortcuts";
import { tests, ui as testsUi } from "./tests";
import { timing } from "./timing";
import type { ExampleInfo, Savepoint } from "./types";
import * as vector from "./vector";

const log = logger("dialogs");
export const VERSION = "1.13.0";
const dialog = (id: string) => $<HTMLDialogElement>(id);

// ---------------------------------------------------------------- lists

/** One entry of a list dialog. */
interface Entry {
  text: string;
  /** Second line in small print. */
  small?: string;
  /** Language code whose flag is shown in front. */
  flag?: string;
  active?: boolean;
  action: () => void;
  /** A second, smaller button beside the entry. */
  side?: { text: string; title: string; action: () => void };
}

/** Adds an entry to a list. Choosing it closes the dialog and runs its action. */
function addEntry(box: HTMLElement, entry: Entry): void {
  const side = entry.side;
  if (side) box = html("div", { class: "entry-pair" }, box);
  const button = html("button", { class: "entry" + (entry.active ? " active" : "") }, box, entry.text);
  if (entry.flag) button.prepend(flag(entry.flag));
  if (entry.small) html("small", {}, button, entry.small);
  button.onclick = () => { dialog("d-list").close(); entry.action(); };
  if (side) html("button", { class: "entry-side", title: side.title }, box, side.text).onclick = () => { dialog("d-list").close(); side.action(); };
}

/**
 * Opens the empty list dialog and returns the element that takes its entries. Every list gets one of its own: entries
 * that arrive after another list was opened do not end up in that one.
 */
function openList(title: string, kind = ""): HTMLElement {
  $("d-list-title").textContent = title;
  const box = html("div", { id: "d-list-content", class: kind });
  $("d-list-content").replaceWith(box);
  if (!dialog("d-list").open) dialog("d-list").showModal();
  return box;
}

/** Shows a list dialog with the given entries. */
export function showList(title: string, entries: Entry[], kind = ""): void {
  const box = openList(title, kind);
  for (const entry of entries) addEntry(box, entry);
}

/** Shows the modules of the catalog, grouped by level. Choosing one puts it on the bench. */
async function showModules(): Promise<void> {
  const box = openList(tr("modules.title"));
  try {
    const mine = myBoards();
    if (mine.length) html("div", { class: "level-heading" }, box, tr("creator.mine"));
    for (const def of mine) addEntry(box, { text: def.name || def.id, small: def.purpose, action: () => addMine(def) });
    let level = "";
    for (const m of await api.modules()) {
      if (m.level !== level) { level = m.level; html("div", { class: "level-heading" }, box, tr("level." + level)); }
      addEntry(box, { text: moduleTitle(m), small: m.purpose, action: () => { addBoard(m.id).catch((e) => notify(errorText(e))); } });
    }
  } catch (e) { html("p", { class: "error" }, box, tr("status.catalogFailed", errorText(e))); }
}

/** Examples form a folder tree. An example may stand in several folders. */
interface Folder { folders: Map<string, Folder>; examples: ExampleInfo[] }
const openFolders = new Set<string>();

/** Shows the boards on the bench, each with a tick that hides it or shows it again. */
function showBoards(): void {
  const box = openList(tr("toolbar.boards"));
  html("p", { class: "small" }, box, tr("toolbar.boardsHint"));
  for (const b of current.boards) {
    const row = html("label", { class: "board-row" }, box), tick = html("input", { type: "checkbox", "data-board": b.ref }, row);
    tick.checked = !b.hidden;
    tick.onchange = () => setHidden(b.ref, !tick.checked);
    html("span", {}, row, `${b.ref} · ${moduleDef(b.module).name}`);
  }
}

/** Loads an example onto the bench and opens its test steps. */
async function loadExample(id: string): Promise<void> {
  try {
    const setup = await api.example(id);
    await loadFresh(setup);
    tests.show(true);
    // The pane has taken room from the boards.
    if (!setup.editor?.view) showAll();
  } catch (e) { log.warn("example failed", id, e); notify(tr("import.failed", errorText(e))); }
}

/** Loads an example as an exercise: its boards and test steps, but no wires. The user does the wiring. */
export async function loadTask(id: string): Promise<void> {
  try {
    const setup = await api.example(id);
    await loadFresh({ ...setup, wires: [], editor: undefined, task: true, solution: setup.wires });
    tests.show(true);
    notify(tr("task.started"));
  } catch (e) { log.warn("exercise failed", id, e); notify(tr("import.failed", errorText(e))); }
}


/**
 * Opens the example named by a code in the address, "#K7M2-Q9XD", a state of it, "#K7M2-Q9XD-HJKL", or the
 * example as an exercise with "#K7M2-Q9XD/task".
 * @param hash the part of the address from "#" on
 * @returns true if the address was a code, even an unknown one
 */
export async function openCode(hash: string): Promise<boolean> {
  const m = /^#([2-9A-Za-z]{4})-?([2-9A-Za-z]{4})(?:(\/task)|-?([2-9A-Za-z]{4}))?$/.exec(hash);
  if (!m) return false;
  if (m[4]) {
    const full = (m[1] + m[2] + m[4]).toUpperCase();
    try {
      const found = await states.open(full, async (setup) => { await loadFresh(setup); tests.show(true); });
      if (found !== "state") { log.warn("unknown state", full); notify(tr(found === "start" ? "id.unknownState" : "id.unknown", codeText(full))); }
    } catch (e) { log.warn("state failed", full, e); notify(tr("import.failed", errorText(e))); }
    return true;
  }
  const code = (m[1] + m[2]).toUpperCase();
  let id: string | undefined;
  try { id = (await api.codes())[code]; } catch { /* reported below as unknown */ }
  if (!id) {
    log.warn("unknown code", code); notify(tr("code.unknown", codeText(code))); return true;
  }
  await (m[3] ? loadTask(id) : loadExample(id));
  return true;
}

/**
 * Draws a folder with its subfolders and examples.
 * @param path path of the folder, used to remember which folders are open
 * @returns the number of entries in the folder and below it
 */
function drawFolder(box: HTMLElement, folder: Folder, path: string): number {
  let count = folder.examples.length;
  for (const [name, child] of folder.folders) {
    const childPath = path ? path + "/" + name : name;
    const details = html("details", { class: "folder" }, box);
    details.open = openFolders.has(childPath);
    details.ontoggle = () => { if (details.open) openFolders.add(childPath); else openFolders.delete(childPath); };
    const head = html("summary", {}, details, name);
    const n = drawFolder(html("div", { class: "folder-content" }, details), child, childPath);
    html("small", {}, head, String(n));
    count += n;
  }
  for (const example of folder.examples) {
    const sources = (example.sources || []).map((s) => s.text).join("; ");
    addEntry(box, {
      text: example.title, active: example.id === current.meta.name,
      small: (example.code ? codeText(example.code) + " · " : "") + tr("examples.steps", example.steps) + (example.author ? " · " + example.author : "") + (sources ? " · " + tr("source.label") + " " + sources : ""),
      action: () => { void loadExample(example.id); },
      // An exercise needs test steps to tell when it is solved.
      side: example.steps ? { text: tr("task.button"), title: tr("task.hint"), action: () => { void loadTask(example.id); } } : undefined,
    });
  }
  return count;
}

/** Shows the examples of the catalog as a folder tree. */
async function showExamples(): Promise<void> {
  const box = openList(tr("examples.title"), "tree");
  try {
    const root: Folder = { folders: new Map(), examples: [] };
    const places = (await api.examples()).filter((example) => example.listed !== false).flatMap((example) =>
      (example.places || [{ folder: (example.folder || "").split("/"), order: 0 }]).map((place) => ({ example, ...place })));
    for (const { example, folder: parts } of places.sort((a, b) => a.order - b.order)) {
      // Walk down the folder path of the example and create missing folders on the way.
      let folder = root;
      for (const part of parts.map((s) => s.trim()).filter(Boolean)) {
        let child = folder.folders.get(part);
        if (!child) { child = { folders: new Map(), examples: [] }; folder.folders.set(part, child); }
        folder = child;
      }
      folder.examples.push(example);
    }
    drawFolder(box, root, "");
  } catch (e) { html("p", { class: "error" }, box, tr("status.catalogFailed", errorText(e))); }
}

// ---------------------------------------------------------------- share link

/** Shows the link that contains the whole bench, ready to copy. */
export async function shareLink(asTask = false, at?: Savepoint): Promise<void> {
  let link: string;
  try { link = await createLink(asTask, at); } catch (e) { return notify(tr("share.failed", errorText(e))); }
  log.info("share link", link.length, "characters");
  const text = $<HTMLTextAreaElement>("d-link-text");
  text.value = link;
  $("d-link-info").textContent = (at && at.id ? tr("id.own", codeText(at.id)) + " " : "") + tr("share.info", link.length);
  dialog("d-link").showModal();
  text.select();
}
$("d-link-copy").onclick = async () => {
  const text = $<HTMLTextAreaElement>("d-link-text");
  await copyText(text.value);
  text.select();
  $("d-link-info").textContent = tr("share.copied");
};
$("d-link-close").onclick = () => dialog("d-link").close();

// ---------------------------------------------------------------- module information and parameters

/** Shows what a board is for and which groups it has. */
function showInfo(ref: string): void {
  const b = board(ref);
  if (!b) return;
  const def = moduleDef(b.module), box = $("d-info-content");
  $("d-info-title").textContent = moduleTitle(def);
  box.replaceChildren();
  html("p", {}, box, def.purpose || "");
  if (def.simulation) html("p", {}, box, tr("info.simulation", def.simulation));
  const list = html("ul", {}, box);
  for (const group of def.groups) html("li", {}, list, group.title + (group.chip ? " (" + group.chip + ")" : "") + (group.note ? ": " + group.note : ""));
  html("p", { class: "small" }, box, tr("info.naming", ref));
  dialog("d-info").showModal();
}

let onTextDone: ((value: unknown) => void) | null = null;
/**
 * General dialog for editing a value as JSON.
 * @param done receives the parsed value on "apply"; if it throws, the message is shown and the dialog stays open
 */
/** True while the text dialog holds plain text instead of JSON. */
let plainText = false;
/**
 * Opens the dialog for editing a value as text.
 * @param plain the value is a text and is handed back as text; otherwise it is shown and read as JSON
 * @param done receives the edited value; if it throws, the message is shown and the dialog stays open
 */
export function textDialog(title: string, help: string, value: unknown, done: (value: unknown) => void, plain = false): void {
  plainText = plain;
  $("d-param-title").textContent = title;
  $("d-param-help").textContent = help;
  $<HTMLTextAreaElement>("d-param-text").value = plain ? String(value) : JSON.stringify(value, null, 1);
  $("d-param-error").textContent = "";
  onTextDone = done;
  dialog("d-param").showModal();
}
$("d-param-cancel").onclick = () => dialog("d-param").close();
$("d-param-ok").onclick = () => {
  const text = $<HTMLTextAreaElement>("d-param-text").value;
  try { if (onTextDone) onTextDone(plainText ? text : JSON.parse(text)); dialog("d-param").close(); }
  catch (e) { $("d-param-error").textContent = tr("param.notApplied", errorText(e)); }
};

/** Opens the parameters of a unit (memory contents, logic equations, ...) for editing. */
function openParams(ref: string): void {
  const unit = unitInfo.get(ref);
  if (!unit) return;
  const help = unit.model === "LOGIC" ? tr("param.helpLogic") + " " + isolate('{"outputs": {"O1": "I1 & !I2"}, "registered": {}}')
    : unit.model === "ROM" || unit.model === "RAM" ? tr("param.helpRom") : tr("param.helpJson");
  textDialog(tr("param.title", ref, unit.model), help, { ...unit.params, ...current.params[ref] }, (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(tr("param.needObject"));
    remember();
    current.params[ref] = value as Record<string, unknown>;
    sendSetup();
  });
}

benchUi.info = showInfo;
benchUi.params = openParams;
testsUi.textDialog = textDialog;
testsUi.shareState = (saved) => { void shareLink(false, saved); };
states.ui.open = (text) => {
  // Codes contain none of the characters that are easily confused, so spaces and dashes are all that can differ.
  const id = text.replace(/^.*[#/]/, "").replace(/[\s-]/g, "").toUpperCase();
  void openCode("#" + id).then((understood) => { if (!understood) notify(tr("id.unknown", text)); });
};

// ---------------------------------------------------------------- buttons

$("b-boards").onclick = showBoards;
$("b-module").onclick = () => { void showModules(); };
$("b-examples").onclick = () => { void showExamples(); };
$("b-share").onclick = () => { void shareLink(); };
$("b-export").onclick = exportFile;
$("b-import").onclick = () => $("f-import").click();
$("b-svg").onclick = () => vector.save(vector.benchSvg(false), "");
$("b-svg-print").onclick = () => vector.save(vector.benchSvg(true), "-print");
$("b-svg-timing").onclick = () => vector.save(vector.timingSvg(true), "-timing");
$("b-timing-data").onclick = () => timing.exportFile();
$("b-recover").onclick = () => { void recoverBench(); };
$("b-clear").onclick = () => { void loadFresh(EMPTY_BENCH); };
// Buttons that need a timing diagram are only usable while there is one; checked whenever their tab opens.
onTab.push(() => {
  $<HTMLButtonElement>("b-recover").disabled = !keptBench();
  $<HTMLButtonElement>("b-svg-timing").disabled = !timing.isOpen();
  $<HTMLButtonElement>("b-timing-data").disabled = !(timing.signals.length && timing.data.length);
});
$<HTMLInputElement>("f-import").onchange = (e) => {
  const field = e.target as HTMLInputElement, file = field.files ? field.files[0] : undefined;
  // Clear the field so that choosing the same file again triggers this handler again.
  field.value = "";
  if (file) void importFile(file);
};
$("b-language").onclick = () => {
  showList(tr("language.title"), LANGUAGES.map((l) => ({ text: l.name, flag: l.code, active: l.code === language(), action: () => { void setLanguage(l.code); } })), "languages");
};
$("b-help").onclick = () => { drawShortcuts($("d-help-keys"), benchShortcuts()); $("d-help-version").textContent = tr("help.version", VERSION); showLinks($("d-help-links")); dialog("d-help").showModal(); };
