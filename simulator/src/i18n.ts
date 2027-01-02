/**
 * Languages of the user interface: one file per language under locales/<code>.json with fixed keys.
 * English is the fallback and is loaded once, every other language only when it is chosen.
 * tr(key, a, b) puts the values into the placeholders {0}, {1}.
 */
import { logger } from "./log";

const log = logger("i18n");

export interface Language { code: string; name: string; rtl?: boolean }

export const LANGUAGES: Language[] = [
  { code: "de", name: "Deutsch" }, { code: "en", name: "English" }, { code: "fr", name: "Français" },
  { code: "es", name: "Español" }, { code: "it", name: "Italiano" }, { code: "pt", name: "Português" },
  { code: "nl", name: "Nederlands" }, { code: "pl", name: "Polski" }, { code: "sv", name: "Svenska" },
  { code: "da", name: "Dansk" }, { code: "nb", name: "Norsk" }, { code: "fi", name: "Suomi" },
  { code: "cs", name: "Čeština" }, { code: "hu", name: "Magyar" }, { code: "ro", name: "Română" },
  { code: "el", name: "Ελληνικά" }, { code: "uk", name: "Українська" }, { code: "tr", name: "Türkçe" },
  { code: "ar", name: "العربية", rtl: true }, { code: "zh", name: "中文" },
];
const FALLBACK = "en";
const STORE = "bitbench-language";

type Messages = Record<string, string>;
const loaded = new Map<string, Messages>();
let current = FALLBACK;
let messages: Messages = {};
let fallback: Messages = {};
const listeners: (() => void)[] = [];

/** Code of the current language. */
export function language(): string { return current; }
/** Registers a function that is called after every change of language. */
export function onLanguageChange(listener: () => void): void { listeners.push(listener); }

/**
 * Returns the text of a key in the current language.
 * @param key message key; it is returned unchanged if no language knows it
 * @param values values for the placeholders {0}, {1}, ...
 */
export function tr(key: string, ...values: (string | number)[]): string {
  const text = messages[key] ?? fallback[key] ?? key;
  return text.replace(/\{(\d)\}/g, (match, i: string) => (+i < values.length ? (typeof values[+i] === "string" ? isolate(String(values[+i])) : String(values[+i])) : match));
}

/**
 * Keeps an inserted text such as a pin name, a formula or a file name together in a language that runs from right to
 * left. Without the marks around it "H.S0 = 1" would be torn apart.
 */
export function isolate(text: string, rtl = LANGUAGES.some((l) => l.rtl && l.code === current)): string {
  return rtl && text ? "\u2068" + text + "\u2069" : text;
}

/** A number written the way the language writes it, for example 0,25 or 0.25. */
export function formatNumber(n: number): string { return n.toLocaleString(current); }

// Messages of the engine arrive as plain text: a fixed beginning followed by pin names.
// Both the English texts and the German ones of older engine versions are recognised.
const ENGINE: [string, string][] = [
  ["unknown pin: ", "engine.unknownPin"], ["unknown model ", "engine.unknownModel"],
  ["wire at a pin without a header: ", "engine.noHeader"], ["not allowed in an equation: ", "engine.badEquation"],
  ["conflict: ", "engine.conflict"], ["unknown module: ", "engine.unknownModule"],
  ["unbekannter Anschluss: ", "engine.unknownPin"], ["unbekanntes Modell ", "engine.unknownModel"],
  ["Kabel an einem Anschluss ohne Stiftleiste: ", "engine.noHeader"], ["nicht erlaubt in Gleichung: ", "engine.badEquation"],
  ["Konflikt: ", "engine.conflict"], ["Unbekanntes Modul: ", "engine.unknownModule"],
];
const OSCILLATES = ["the circuit oscillates", "Die Schaltung schwingt"];

/**
 * Translates a message of the simulation engine.
 * @param text message as the engine wrote it
 * @returns the message in the current language; unknown messages are passed through
 */
export function trEngine(text: string | null | undefined): string {
  if (!text) return "";
  if (OSCILLATES.includes(text)) return tr("engine.oscillates");
  const against = (s: string) => s.split(/ vs | gegen /).join(tr("engine.against"));
  for (const [start, key] of ENGINE) if (text.startsWith(start)) return tr(key) + isolate(against(text.slice(start.length)));
  return isolate(against(text));
}

/** Loads the message file of one language, once. */
async function load(code: string): Promise<Messages> {
  const known = loaded.get(code);
  if (known) return known;
  const response = await fetch(`${import.meta.env.BASE_URL}locales/${code}.json`);
  if (!response.ok) throw new Error(`locales/${code}.json: ${response.status}`);
  const result = (await response.json()) as Messages;
  loaded.set(code, result);
  log.debug("loaded", code, Object.keys(result).length, "keys");
  return result;
}

/**
 * Fills in the fixed texts of the page. Elements name their key in one of the attributes
 * data-i18n (text), data-i18n-html (text with <b>), data-i18n-title and data-i18n-aria-label.
 * @param root part of the page to translate, the whole document by default
 */
export function translatePage(root: ParentNode = document): void {
  for (const e of root.querySelectorAll<HTMLElement>("[data-i18n]")) e.textContent = tr(e.dataset.i18n as string);
  for (const e of root.querySelectorAll<HTMLElement>("[data-i18n-html]")) e.innerHTML = tr(e.dataset.i18nHtml as string);
  for (const e of root.querySelectorAll<HTMLElement>("[data-i18n-title]")) e.title = tr(e.dataset.i18nTitle as string);
  for (const e of root.querySelectorAll<HTMLElement>("[data-i18n-aria-label]")) e.setAttribute("aria-label", tr(e.dataset.i18nAriaLabel as string));
}

/** The first language of the browser's preference list that Nandyard offers, otherwise English. */
function browserLanguage(): string {
  const codes = LANGUAGES.map((l) => l.code);
  for (const preferred of navigator.languages || [navigator.language || ""]) {
    let code = String(preferred).slice(0, 2).toLowerCase();
    if (code === "no" || code === "nn") code = "nb";
    if (codes.includes(code)) return code;
  }
  return FALLBACK;
}

/** Number of the last call of setLanguage: files are loaded in the background and may arrive out of order. */
let requested = 0;

/**
 * Switches the language of the user interface.
 * @param code language code; unknown codes fall back to English
 * @param remember store the choice for the next visit
 */
export async function setLanguage(code: string, remember = true): Promise<void> {
  if (!LANGUAGES.some((l) => l.code === code)) code = FALLBACK;
  const mine = ++requested;
  let english = fallback, texts: typeof messages;
  try {
    english = await load(FALLBACK);
    texts = await load(code);
  } catch (error) {
    log.warn("language file not available, using English", code, error);
    // the choice stays stored: with the next visit the file may be there again
    code = FALLBACK; texts = english; remember = false;
  }
  // a language chosen in the meantime wins, even if its file arrived first
  if (mine !== requested) return;
  fallback = english; messages = texts;
  current = code;
  if (remember) try { localStorage.setItem(STORE, code); } catch { /* storage blocked */ }
  document.documentElement.lang = code;
  document.documentElement.dir = LANGUAGES.find((l) => l.code === code)?.rtl ? "rtl" : "ltr";
  translatePage();
  log.info("language", code);
  for (const listener of listeners) listener();
}

/** Sets the language at start: the remembered one, otherwise the language of the browser. */
export function initLanguage(): Promise<void> {
  let code: string | null = null;
  try { code = localStorage.getItem(STORE); } catch { /* storage blocked */ }
  return setLanguage(code || browserLanguage(), false);
}
