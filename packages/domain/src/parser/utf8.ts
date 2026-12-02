// Strict UTF-8 decoding (as Python bytes.decode("utf-8")): no overlong forms, no encoded
// surrogates, nothing above U+10FFFF, no truncated sequences. Returns null on any error.
export function decodeUtf8(b: Uint8Array): string | null {
  const parts: string[] = [];
  let out: number[] = [];
  let i = 0;
  while (i < b.length) {
    const c = b[i] ?? 0;
    let cp: number;
    let n: number;
    let min: number;
    if (c < 0x80) { cp = c; n = 0; min = 0; }
    else if (c >= 0xc2 && c <= 0xdf) { cp = c & 0x1f; n = 1; min = 0x80; }
    else if (c >= 0xe0 && c <= 0xef) { cp = c & 0x0f; n = 2; min = 0x800; }
    else if (c >= 0xf0 && c <= 0xf4) { cp = c & 0x07; n = 3; min = 0x10000; }
    else return null;
    for (let k = 1; k <= n; k++) {
      const d = b[i + k];
      if (d === undefined || (d & 0xc0) !== 0x80) return null;
      cp = (cp << 6) | (d & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
    out.push(cp);
    if (out.length >= 4096) { parts.push(String.fromCodePoint(...out)); out = []; }
    i += n + 1;
  }
  parts.push(String.fromCodePoint(...out));
  return parts.join("");
}
