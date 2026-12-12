/**
 * Parser for book product pages of leslibraires.fr (schema.org microdata).
 *
 * Pure: takes the HTML of a product page and the ISBN that was looked up, and
 * returns the book data, or null when the page is not that book's product page.
 */

export interface BookstoreResult {
  title: string;
  author?: string;
  volume?: string;
  publisher?: string;
  year?: number;
  cover?: string;
  description?: string;
  tags?: string[];
  url?: string;
}

/** The main product block. Search results and other pages have none. */
const PRODUCT_SELECTOR =
  '[itemscope][itemtype*="schema.org/Product"], [itemscope][itemtype*="schema.org/Book"]';
const MAX_TAGS = 4;
const IGNORED_TAGS = new Set(["accueil", "livres"]);
/** "T03", "T 3", "Tome 3", "Vol. 3" (digits required, so plain words never match). */
const VOLUME_RE = /\s*\b(?:Tome|Vol\.?|T)\s*0*(\d+)\b/;

function clean(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

/** Text of an element without its nested links (the h1 also holds a series link). */
function ownText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("a").forEach((a) => a.remove());
  return clean(clone.textContent);
}

function absoluteUrl(src: string): string {
  return src.startsWith("//") ? `https:${src}` : src;
}

function parseTitle(raw: string): { title: string; volume?: string } {
  let title = raw;
  let volume: string | undefined;
  const marker = VOLUME_RE.exec(title);
  if (marker) {
    volume = String(Number(marker[1]));
    title = title.replace(VOLUME_RE, " ");
  }
  // Store label "-collector-" becomes "(collector)".
  title = title.replace(/-+\s*collector\s*-+/i, " (collector)");
  return { title: clean(title).replace(/^[\s\-–:/]+|[\s\-–:/]+$/g, ""), volume };
}

function parseAuthor(product: Element): string | undefined {
  const names: string[] = [];
  product.querySelectorAll<HTMLAnchorElement>("a[itemprop=author]").forEach((a) => {
    // "Traduit par X" credits a translator, not an author of the book.
    const role = clean(a.closest("h2, p")?.textContent);
    if (/^traduit\b/i.test(role)) return;
    names.push(clean(a.textContent));
  });
  if (names.length === 0) {
    // Pages without author links only have the plain h2 line, e.g. "Bourbon Kid (Anonyme)".
    names.push(clean(product.querySelector("h2[itemprop=author]")?.textContent));
  }
  const unique = [...new Set(names.filter(Boolean))];
  return unique.length > 0 ? unique.join(", ") : undefined;
}

function parseYear(product: Element): number | undefined {
  const dated = product.querySelector("[itemprop=datePublished]");
  if (!dated) return undefined;
  const text = dated.getAttribute("datetime") ?? dated.textContent ?? "";
  const match = /\b(\d{4})\b/.exec(text);
  return match ? Number(match[1]) : undefined;
}

function parseDescription(product: Element): string | undefined {
  const el = product.querySelector("[itemprop=description]");
  if (!el) return undefined;
  const clone = el.cloneNode(true) as Element;
  // <br> separates paragraphs on this site; keep them as line breaks.
  clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  const paragraphs = (clone.textContent ?? "")
    .split(/\n+/)
    .map(clean)
    .filter(Boolean);
  return paragraphs.length > 0 ? paragraphs.join("\n") : undefined;
}

function parseTags(doc: Document): string[] {
  const tags: string[] = [];
  doc.querySelectorAll('nav[aria-label="breadcrumb"] a[itemprop=url]').forEach((a) => {
    const label = clean(a.textContent);
    if (!label || IGNORED_TAGS.has(label.toLowerCase()) || tags.includes(label)) return;
    tags.push(label);
  });
  return tags.slice(0, MAX_TAGS);
}

export function parseBookstorePage(html: string, isbn: string): BookstoreResult | null {
  const wanted = digits(isbn);
  if (!wanted) return null;

  const doc = new DOMParser().parseFromString(html, "text/html");
  const product = doc.querySelector(PRODUCT_SELECTOR);
  if (!product) return null;

  const heading = product.querySelector("h1[itemprop=name], h1.product-details__title");
  const rawTitle = heading ? ownText(heading) : "";
  if (!rawTitle) return null;

  // Wrong-book protection: the page's EAN must be the ISBN we looked up.
  const ean = product.querySelector("[itemprop=gtin13]");
  const pageEan = ean ? digits(ean.getAttribute("content") ?? ean.textContent ?? "") : "";
  if (pageEan !== wanted) return null;

  const { title, volume } = parseTitle(rawTitle);
  if (!title) return null;

  const publisher = clean(product.querySelector("[itemprop=publisher]")?.textContent);
  const coverSrc = product.querySelector("img[itemprop=image]")?.getAttribute("src");
  const url =
    product.querySelector("meta[itemprop=url]")?.getAttribute("content") ||
    doc.querySelector('link[rel="canonical"]')?.getAttribute("href") ||
    undefined;

  return {
    title,
    author: parseAuthor(product),
    volume,
    publisher: publisher || undefined,
    year: parseYear(product),
    cover: coverSrc ? absoluteUrl(coverSrc) : undefined,
    description: parseDescription(product),
    tags: parseTags(doc),
    url,
  };
}
