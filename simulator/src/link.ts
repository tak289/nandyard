/**
 * A bench as the part of an address after the "#", so that nothing is sent to a server. The data is compressed
 * ("#z=") where the browser can do that, otherwise plain ("#j="). Uses no browser API that Node lacks.
 */
import { deflate, fromBase64Url, inflate, toBase64Url } from "./packing.ts";
import type { Setup } from "./types.ts";

/** Writes a setup as the part of the address after the "#", with the "#" itself. */
export async function writeLink(setup: Setup, compress = typeof CompressionStream === "function"): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(setup));
  return compress ? "#z=" + toBase64Url(await deflate(raw)) : "#j=" + toBase64Url(raw);
}

/**
 * Reads a setup from the part of an address after the "#".
 * @returns the setup, or null if the address carries none
 * @throws if the data cannot be decoded
 */
export async function readLink(hash: string): Promise<Setup | null> {
  if (!/^#[zj]=/.test(hash)) return null;
  let bytes = fromBase64Url(hash.slice(3));
  if (hash[1] === "z") bytes = await inflate(bytes);
  return JSON.parse(new TextDecoder().decode(bytes)) as Setup;
}
