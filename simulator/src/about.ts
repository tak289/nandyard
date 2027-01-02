/**
 * Links in the help dialog: source code, licences and, if the host needs one, a legal notice.
 * The addresses are set when the application is built (see "Build settings" in README.md):
 *
 *   VITE_SOURCE_URL   where the source code of this very version is found
 *   VITE_LEGAL_URL    legal notice and privacy policy of whoever hosts this instance
 */
import { html } from "./dom";
import { tr } from "./i18n";

/** Accepts web addresses and paths, so that a mistyped setting cannot become a script link. */
const usable = (address: string | undefined): address is string => !!address && /^(https?:\/\/|\.?\/)/.test(address);

/** Fills the element with the links that are configured; the licences always come along. */
export function showLinks(place: HTMLElement): void {
  place.replaceChildren();
  const links: [string, string | undefined][] = [
    [tr("about.source"), import.meta.env.VITE_SOURCE_URL as string | undefined],
    [tr("about.licences"), `${import.meta.env.BASE_URL}licences.txt`],
    [tr("about.legal"), import.meta.env.VITE_LEGAL_URL as string | undefined],
  ];
  for (const [text, address] of links) {
    if (!usable(address)) continue;
    if (place.childNodes.length) place.append(" · ");
    html("a", { href: address, target: "_blank", rel: "noopener" }, place, text);
  }
}
