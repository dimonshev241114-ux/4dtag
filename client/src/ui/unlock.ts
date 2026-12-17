import { UNLOCK_HASH, LOCKED_CLASSES, type ClassId } from '@4dtag/shared';

const KEY = '4dtag.unlock';

/** Plain JS SHA-256 (crypto.subtle is unavailable on http:// LAN addresses). */
export function sha256hex(msg: string): string {
  const b = new TextEncoder().encode(msg);
  const K = new Uint32Array(64); const primes: number[] = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
  primes.forEach((p, i) => { K[i] = Math.floor((Math.cbrt(p) % 1) * 2 ** 32); });
  const H = new Uint32Array(8); [2, 3, 5, 7, 11, 13, 17, 19].forEach((p, i) => { H[i] = Math.floor((Math.sqrt(p) % 1) * 2 ** 32); });
  const len = b.length, padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(b); padded[len] = 0x80;
  const dv = new DataView(padded.buffer); dv.setUint32(padded.length - 4, len * 8 >>> 0); dv.setUint32(padded.length - 8, Math.floor(len * 8 / 2 ** 32));
  const w = new Uint32Array(64); const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3), s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10); w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0; }
    let [a, bb, c, d, e, f, g, h] = H as unknown as number[] as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), mj = (a & bb) ^ (a & c) ^ (bb & c), t2 = (S0 + mj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
    }
    [a, bb, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i]! + v) >>> 0; });
  }
  return [...H].map((x) => x.toString(16).padStart(8, '0')).join('');
}

export const codeIsValid = (code: string): boolean => sha256hex(code) === UNLOCK_HASH;
export function savedCode(): string | undefined { try { const c = localStorage.getItem(KEY); return c && codeIsValid(c) ? c : undefined; } catch { return undefined; } }
export function saveCode(code: string): void { try { localStorage.setItem(KEY, code); } catch { /* ignore */ } }
export const isUnlocked = (): boolean => savedCode() !== undefined;
export const isClassAvailable = (c: ClassId): boolean => !LOCKED_CLASSES.includes(c) || isUnlocked();
