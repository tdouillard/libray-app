/* Pure base64url codec (RFC 4648 §5, unpadded on encode). Used instead of btoa/atob so that JWT reads and PKCE work
   identically in browsers and in the jsdom test environment, where btoa/atob are not available. */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function base64url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const n = (bytes[i] << 16) | ((b1 ?? 0) << 8) | (b2 ?? 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
    if (b1 !== undefined) out += ALPHABET[(n >> 6) & 63];
    if (b2 !== undefined) out += ALPHABET[n & 63];
  }
  return out;
}

/* Accepts base64url and standard base64 (+ and /), with or without padding. Throws on any other character. */
export function base64urlDecode(input: string): Uint8Array {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of input.replace(/=+$/, "")) {
    const value = ch === "+" ? 62 : ch === "/" ? 63 : ALPHABET.indexOf(ch);
    if (value < 0) throw new Error("Invalid base64url character");
    buffer = ((buffer << 6) | value) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

export const base64urlOfText = (text: string): string => base64url(new TextEncoder().encode(text));
