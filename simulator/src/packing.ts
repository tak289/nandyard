/** Packing and unpacking of links, and the hash for identifiers. Uses only what browsers and Node both offer. */

/** Most bytes that a link may unpack to. A few hundred characters could otherwise fill the memory. */
export const MAX_UNPACKED = 2_000_000;

/**
 * Unpacks data that was deflated without a header.
 * @param bytes the packed data
 * @param limit most bytes of the result; unpacking stops as soon as they are exceeded
 * @throws if the data is damaged or the result too large
 */
export async function inflate(bytes: Uint8Array<ArrayBuffer>, limit = MAX_UNPACKED): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new DecompressionStream("deflate-raw"), writer = stream.writable.getWriter(), reader = stream.readable.getReader();
  void writer.write(bytes).then(() => writer.close()).catch(() => { /* the reader reports the error */ });
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { void reader.cancel().catch(() => { /* already ended */ }); throw new Error("unpacked data too large"); }
    parts.push(value);
  }
  const result = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { result.set(part, at); at += part.length; }
  return result;
}

/** Packs data without a header; the counterpart of inflate. */
export async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new CompressionStream("deflate-raw"), writer = stream.writable.getWriter();
  void writer.write(bytes).then(() => writer.close()).catch(() => { /* the reader reports the error */ });
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

/** Base64 in the URL-safe alphabet without padding. */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Reads what toBase64Url wrote. */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/**
 * SHA-256 of some bytes. Browsers offer it only on secure pages; a copy of the application in the home network
 * without HTTPS needs its own.
 */
export async function sha256(bytes: Uint8Array<ArrayBuffer>, own = typeof crypto === "undefined" || !crypto.subtle): Promise<Uint8Array> {
  if (!own) return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  // The constants are the first 32 bits behind the point of the square and cube roots of the first primes.
  const primes: number[] = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
  const fraction = (x: number): number => ((x - Math.floor(x)) * 0x100000000) | 0;
  const k = primes.map((p) => fraction(Math.cbrt(p))), h = primes.slice(0, 8).map((p) => fraction(Math.sqrt(p)));
  const data = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64), view = new DataView(data.buffer);
  data.set(bytes); data[bytes.length] = 0x80;
  view.setUint32(data.length - 8, Math.floor(bytes.length / 0x20000000)); view.setUint32(data.length - 4, bytes.length << 3);
  const right = (x: number, n: number): number => (x >>> n) | (x << (32 - n)), w = new Int32Array(64);
  for (let at = 0; at < data.length; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = view.getInt32(at + 4 * i); continue; }
      const p = w[i - 15], q = w[i - 2];
      w[i] = w[i - 16] + w[i - 7] + (right(p, 7) ^ right(p, 18) ^ (p >>> 3)) + (right(q, 17) ^ right(q, 19) ^ (q >>> 10));
    }
    let [a, b, c, d, e, f, g, last] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (last + (right(e, 6) ^ right(e, 11) ^ right(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i]) | 0;
      const t2 = ((right(a, 2) ^ right(a, 13) ^ right(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      last = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, last].forEach((value, i) => { h[i] = (h[i] + value) | 0; });
  }
  const result = new DataView(new ArrayBuffer(32));
  h.forEach((value, i) => result.setInt32(4 * i, value));
  return new Uint8Array(result.buffer);
}
