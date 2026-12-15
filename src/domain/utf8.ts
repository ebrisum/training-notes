import { GPX_MAX_BYTES } from "./data";
/** Strict bounded decoding preserves BOM and line endings, rejecting lossy source conversion. */
export function decodeUtf8(bytes: Uint8Array): {
  content: string;
  byteLength: number;
} {
  if (!bytes.length || bytes.length > GPX_MAX_BYTES)
    throw new Error("GPX must be no larger than 2 MiB");
  const characters: string[] = [];
  for (let index = 0; index < bytes.length;) {
    const first = bytes[index++]!;
    let count: number, code: number, minimum: number;
    if (first < 0x80) {
      count = 0;
      code = first;
      minimum = 0;
    } else if (first >= 0xc2 && first <= 0xdf) {
      count = 1;
      code = first & 31;
      minimum = 0x80;
    } else if (first >= 0xe0 && first <= 0xef) {
      count = 2;
      code = first & 15;
      minimum = 0x800;
    } else if (first >= 0xf0 && first <= 0xf4) {
      count = 3;
      code = first & 7;
      minimum = 0x10000;
    } else throw new Error("Source file is not valid UTF-8");
    for (let continuation = 0; continuation < count; continuation++) {
      const next = bytes[index++];
      if (next === undefined || (next & 0xc0) !== 0x80)
        throw new Error("Source file is not valid UTF-8");
      code = (code << 6) | (next & 63);
    }
    if (code < minimum || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff))
      throw new Error("Source file is not valid UTF-8");
    characters.push(String.fromCodePoint(code));
  }
  return { content: characters.join(""), byteLength: bytes.length };
}

