/* Search for the shared viewer: title, author, type (Book / BD / Manga) and ISBN. Case and accents are ignored
   ("eric" finds "Éric"); hyphens and spaces are ignored for ISBNs ("978-2" finds "9782…"). */

/* Lower-cased, accent-free form of a text. */
export const foldText = (text: string): string => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/* The query without spaces and hyphens, as typed for an ISBN. */
const digitsOnly = (text: string): string => text.replace(/[\s-]/g, "");

export function matchesSharedQuery(
  book: { title: string; author: string; isbn: string; kind: string },
  query: string,
): boolean {
  const q = foldText(query.trim());
  if (!q) return true;
  if (foldText(book.title).includes(q) || foldText(book.author).includes(q) || foldText(book.kind).includes(q)) return true;
  const digits = digitsOnly(query);
  return digits.length > 0 && digitsOnly(book.isbn).includes(digits);
}

export interface TextPart {
  text: string;
  hit: boolean;
}

/* Splits a text into parts so the matching part can be highlighted. Works per character, so accented letters
   keep their position. Returns one non-hit part when nothing matches. */
export function highlightParts(text: string, query: string): TextPart[] {
  const q = foldText(query.trim());
  if (!q) return [{ text, hit: false }];

  const chars = Array.from(text);
  const starts: number[] = [];
  let joined = "";
  for (const ch of chars) {
    starts.push(joined.length);
    joined += foldText(ch);
  }
  starts.push(joined.length);

  const from = joined.indexOf(q);
  if (from < 0) return [{ text, hit: false }];
  const to = from + q.length;

  const startChar = starts.findIndex((s, i) => i < chars.length && s <= from && from < starts[i + 1]);
  let endChar = startChar;
  while (endChar < chars.length && starts[endChar] < to) endChar++;

  return [
    { text: chars.slice(0, startChar).join(""), hit: false },
    { text: chars.slice(startChar, endChar).join(""), hit: true },
    { text: chars.slice(endChar).join(""), hit: false },
  ].filter((p) => p.text !== "");
}
