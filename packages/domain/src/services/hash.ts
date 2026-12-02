// Injected SHA-256 (the domain imports no crypto): hex of the concatenation of the chunks.
export type Sha256HexFn = (chunks: readonly Uint8Array[]) => string;

export const GENESIS = "0".repeat(64);

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0x7f;
  return out;
}

/** Tier 1 _hash_bytes: sha256(ascii(prev_hash) + body). */
export const entryHash = (sha: Sha256HexFn, prevHash: string, body: Uint8Array): string =>
  sha([ascii(prevHash), body]);
