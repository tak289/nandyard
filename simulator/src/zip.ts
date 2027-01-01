/**
 * Writes a ZIP archive without compression, for exports that consist of several small text files.
 * Uses no browser API.
 */
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
/** The CRC-32 checksum that every entry of an archive carries. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
/** Numbers as little-endian bytes; each entry is [value, width in bytes]. */
function bytes(fields: [number, number][]): Uint8Array {
  return Uint8Array.from(fields.flatMap(([value, width]) => Array.from({ length: width }, (_, i) => Math.floor(value / 256 ** i) & 255)));
}

/**
 * Packs text files into a ZIP archive.
 * @param files file name -> content
 * @param when date of the entries
 * @returns the bytes of the archive
 */
export function zip(files: Record<string, string>, when: Date): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder(), parts: Uint8Array[] = [], directory: Uint8Array[] = [];
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const size = (list: Uint8Array[]): number => list.reduce((sum, part) => sum + part.length, 0);
  for (const name in files) {
    const path = encoder.encode(name), data = encoder.encode(files[name]), offset = size(parts);
    // Version 2.0, names in UTF-8, stored without compression
    const common: [number, number][] = [[20, 2], [0x0800, 2], [0, 2], [time, 2], [date, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [path.length, 2], [0, 2]];
    parts.push(bytes([[0x04034b50, 4], ...common]), path, data);
    directory.push(bytes([[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), path);
  }
  const count = Object.keys(files).length, start = size(parts), length = size(directory);
  const all = [...parts, ...directory, bytes([[0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [length, 4], [start, 4], [0, 2]])];
  const result = new Uint8Array(size(all));
  let at = 0;
  for (const part of all) { result.set(part, at); at += part.length; }
  return result;
}
