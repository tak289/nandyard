/** The help page: fixed texts from the language files, a table of contents and the keyboard shortcuts. */
import "./help.css";
import { showLinks } from "./about";
import { benchShortcuts } from "./bench-keys";
import { $, html } from "./dom";
import { LANGUAGES, initLanguage, language, onLanguageChange, setLanguage, tr } from "./i18n";
import { drawShortcuts } from "./shortcuts";

onLanguageChange(() => {
  document.title = "Nandyard · " + tr("toolbar.help");
  $("contents").replaceChildren(...[...document.querySelectorAll<HTMLElement>("main section")].map((section) => html("a", { href: "#" + section.id }, null, section.querySelector("h1, h2")?.textContent || "")));
  drawShortcuts($("bench-keys"), benchShortcuts());
  showLinks($("links"));
});

const select = $<HTMLSelectElement>("language");
select.replaceChildren(...LANGUAGES.map((l) => new Option(l.name, l.code)));
select.onchange = () => { void setLanguage(select.value); };
void initLanguage().then(() => {
  select.value = language();
  // The texts came after the browser had looked for the section in the address.
  if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
});
