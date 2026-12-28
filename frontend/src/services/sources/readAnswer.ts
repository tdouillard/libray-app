import { cleanPersonName } from "../bookLookup";
import { CatalogueError } from "../catalogueError";
import { parseCsv } from "../csv";
import { normalizeIsbn } from "../isbn";
import { isFrenchIsbn } from "../shelfCatalogue";
import { tokensOf } from "../shelfText";
import { personName } from "./shared";
import { OPERATION_FIELDS, type Capability, type SourceField, type SourceFormat, type SourceOperation, type SourceRecord } from "./types";

/**
 * The engine of the sources an administrator describes: it reads an answer (JSON, XML or CSV) with the paths of an
 * operation (docs/plans/sources-module.md, "Paths"), turns the values into records, and suggests the paths of a new
 * source from an example answer.
 */

type Plain = Record<string, unknown>;

/** The text of an element that also has attributes or children. */
const TEXT = "#text";
/** DOM node types of a text and of a CDATA section. */
const TEXT_NODES: number[] = [3, 4];
const YEAR_MIN = 1500;
const YEAR_MAX = 2099;
/** Articles that a catalogue writes at the end: "Atelier des sorciers (l')" is "L'Atelier des sorciers". */
const ARTICLES = ["l", "le", "la", "les", "the"];
/** The limits of the suggestion: a long answer adds no new paths after a few books. */
const MAX_PATHS = 100;
const MAX_SAMPLE = 80;
const MAX_BOOKS_READ = 20;
const MAX_DEPTH = 8;
/** Attributes that name an element among its siblings: <datafield tag="245">, <subfield code="a">. */
const NAMING_KEYS = ["tag", "code"];
/** A type names an element only inside a list: {"type": "ISBN_13"} in a list of identifiers, not a lone <record type>. */
const LIST_NAMING_KEY = "type";
/** One step of a path: a name, then optionally [key=value]. */
const STEP = /^([^[\]]*)(?:\[([^=[\]]+)=([^[\]]*)\])?$/;
const BRACKET_VALUE = /\[[^=[\]]*=([^[\]]*)\]/g;
const BRACKETS = /[[\]]/;
const SAFE_NAME = /^[^.|[\]]+$/;
const HTTP_URL = /^https?:\/\/\S+$/i;
/** Marks around the article of a title in library catalogues ("\u0098Die\u009C Verwandlung"): not text. */
const SORTING_MARKS = /[\u0088\u0089\u0098\u009C]/g;
const HTML_TAG = /<[^>]*>/g;
const WHOLE_NUMBER = /^\d+$/;
const LEADING_NUMBER = /^\s*(\d+)/;
const NUMBER = /\d+/;
const FOUR_DIGITS = /\b\d{4}\b/g;

/**
 * Names a catalogue gives each field, lowercase and without "_" or "-". A value inside brackets ("245a") or a dotted pair ("publisher.name")
 * counts more than a last name alone, so "name" is a title only when no better path has a title. The best name first.
 */
const SYNONYMS: Record<SourceField, string[]> = {
  isbn: ["isbn13", "isbn", "isbns", "isbn10", "identifier", "020a"],
  title: ["title", "titre", "titel", "name", "canonicaltitle", "245a"],
  subtitle: ["subtitle", "soustitre", "untertitel", "245b"],
  series: ["series", "serie", "série", "reihe", "seriesname", "seriesnames", "490a"],
  volume: ["volume", "volumenumber", "tome", "band", "number", "position", "featuredseriesposition", "245n"],
  authors: ["author", "authors", "auteur", "auteurs", "creator", "creators", "artist", "artists", "writer", "writers", "contributor", "author.name", "100a", "700a", "authorname", "authornames"],
  publisher: ["publisher", "publishers", "editeur", "éditeur", "verlag", "publisher.name", "264b", "260b"],
  year: ["year", "publishedyear", "publicationyear", "releaseyear", "publisheddate", "releasedate", "date", "yearbegan", "264c", "260c", "firstpublishyear"],
  language: ["language", "langue", "sprache", "lang", "languagecode", "041a"],
  description: ["description", "synopsis", "summary", "resume", "résumé", "abstract"],
  cover: ["cover", "coverurl", "image", "image.url", "thumbnail"],
  url: ["url", "link", "lien", "weblink", "infolink", "href"],
  volumes: ["volumes", "volumecount", "numberofvolumes", "issuedescriptors", "issues", "primarybookscount", "bookscount"],
};

const isLeaf = (value: unknown): value is string | number | boolean =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";
const isRecord = (value: unknown): value is Plain => typeof value === "object" && value !== null && !Array.isArray(value);
const hasKey = (record: object, key: string) => Object.prototype.hasOwnProperty.call(record, key);
const isPresent = (value: unknown) => value !== undefined && value !== null && value !== "";
const unique = <T>(values: T[]): T[] => [...new Set(values)];
const identity = (value: unknown) => value;

/** An element as objects: attributes and child elements by local name, a list when a name repeats, its text as #text. */
function elementValue(element: Element): unknown {
  const children = Array.from(element.children);
  const attributes = Array.from(element.attributes).filter((attribute) => attribute.name !== "xmlns" && !attribute.name.startsWith("xmlns:"));
  const text = Array.from(element.childNodes)
    .filter((node) => TEXT_NODES.includes(node.nodeType))
    .map((node) => node.textContent ?? "")
    .join("")
    .trim();
  // An element with only text is the text itself.
  if (children.length === 0 && attributes.length === 0) return text;

  // Object.create(null): a child named "__proto__" stays a plain key.
  const value: Plain = Object.create(null);
  for (const attribute of attributes) value[attribute.localName] = attribute.value;
  const groups = new Map<string, unknown[]>();
  for (const child of children) groups.set(child.localName, [...(groups.get(child.localName) ?? []), elementValue(child)]);
  groups.forEach((values, name) => {
    value[name] = values.length === 1 ? values[0] : values;
  });
  if (text) value[TEXT] = text;
  return value;
}

function parseXml(body: string): Plain {
  const doc = new DOMParser().parseFromString(body, "text/xml");
  const root = doc.documentElement;
  if (!root || doc.getElementsByTagName("parsererror").length > 0) throw new CatalogueError("the answer is not XML");
  const wrapper: Plain = Object.create(null);
  wrapper[root.localName] = elementValue(root);
  return wrapper;
}

/** CSV rows as objects keyed by the header line. */
function parseTable(body: string): Plain[] {
  const [header, ...rows] = parseCsv(body);
  if (!header) throw new CatalogueError("the answer is an empty CSV");
  return rows.map((cells) => {
    const row: Plain = Object.create(null);
    header.forEach((name, index) => {
      row[name.trim()] = cells[index] ?? "";
    });
    return row;
  });
}

/** The answer as data: JSON as it is, XML and CSV as objects. Rejects with CatalogueError when it cannot be read. */
export function parseBody(body: string, format: SourceFormat): unknown {
  if (format === "xml") return parseXml(body);
  if (format === "csv") return parseTable(body);
  try {
    return JSON.parse(body);
  } catch {
    throw new CatalogueError("the answer is not JSON");
  }
}

/** Splits at `separator` outside the brackets: "datafield[tag=245.1].subfield" is cut at its last dot only. */
function splitOutside(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "[") depth += 1;
    else if (char === "]") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

interface Step {
  name: string;
  key?: string;
  value?: string;
}

function parseStep(text: string): Step | null {
  const match = STEP.exec(text);
  if (!match || (match[1] === "" && match[2] === undefined)) return null;
  return match[2] === undefined ? { name: match[1] } : { name: match[1], key: match[2], value: match[3] };
}

/** The alternatives of a path ("a|b"), each one a list of steps; null when the path cannot be read. */
function parsePath(path: string): Step[][] | null {
  if (path === "") return [[]];
  const alternatives = splitOutside(path, "|").map((alternative) => splitOutside(alternative, ".").map(parseStep));
  if (alternatives.some((steps) => steps.some((step) => step === null))) return null;
  return alternatives as Step[][];
}

/** True when the path is one the engine can read ("" is the answer itself). */
export const isReadablePath = (path: string): boolean => parsePath(path) !== null;

const flatten = (value: unknown): unknown[] => (Array.isArray(value) ? value.flatMap(flatten) : [value]);

/** The nodes one step reaches from each node: lists are flattened, the [key=value] keeps the matching ones. */
function descend(nodes: unknown[], { name, key, value }: Step): unknown[] {
  return nodes.flatMap((node) => {
    const found = name === "" ? [node] : isRecord(node) && hasKey(node, name) ? flatten(node[name]) : [];
    return found.filter((entry) => key === undefined || (isRecord(entry) && hasKey(entry, key) && String(entry[key]) === value));
  });
}

/** The values of the first alternative of the path that has one, each one turned by `convert`. */
function pick(node: unknown, path: string, convert: (value: unknown) => unknown): unknown[] {
  for (const steps of parsePath(path) ?? []) {
    const values = steps.reduce<unknown[]>(descend, flatten(node)).map(convert).filter(isPresent);
    if (values.length > 0) return values;
  }
  return [];
}

/** The text of an element that has #text, the value itself otherwise. */
const toText = (value: unknown) => (isRecord(value) && hasKey(value, TEXT) ? value[TEXT] : value);

/** The values at a path of an answer (see the Paths section of docs/plans/sources-module.md). */
export function valuesAt(node: unknown, path: string): unknown[] {
  return pick(node, path, toText);
}

const texts = (values: unknown[]) =>
  values
    .filter(isLeaf)
    .map((value) => String(value).replace(SORTING_MARKS, "").trim())
    .filter(Boolean);
const text = (values: unknown[]) => texts(values)[0];

/** A description without its HTML tags. */
const description = (values: unknown[]) => text(values)?.replace(HTML_TAG, " ").replace(/\s+/g, " ").trim() || undefined;

/** The first http(s) address, as https. */
const webAddress = (values: unknown[]) => texts(values).find((value) => HTTP_URL.test(value))?.replace(/^http:/i, "https:");

const numberOf = (values: unknown[]) => {
  const match = NUMBER.exec(texts(values).join(" "));
  return match ? Number(match[0]) : undefined;
};

const yearOf = (values: unknown[]) => texts(values).flatMap((value) => (value.match(FOUR_DIGITS) ?? []).map(Number)).find((year) => year >= YEAR_MIN && year <= YEAR_MAX);

/** The names of people: "A; B" and "A|B" are split, "Surname, Forename" is read as a name. */
const personNames = (values: unknown[]) => {
  const names = unique(
    texts(values)
      .flatMap((value) => value.split(/[|;]/))
      .map((part) => personName(cleanPersonName(part.trim())))
      .filter(Boolean)
  );
  return names.length > 0 ? names : undefined;
};

const leadingNumber = (value: string) => Number(LEADING_NUMBER.exec(value)?.[1]);

/**
 * A number of volumes: the number itself, or the distinct volumes that a list names. "2 - Arctic-Nation" and
 * "2 - Arctic-Nation [Tirage Limité]" are one volume.
 */
const countOf = (values: unknown[]) => {
  const list = texts(values);
  const count = list.length === 1 && WHOLE_NUMBER.test(list[0]) ? Number(list[0]) : new Set(list.map(leadingNumber).filter((n) => n > 0)).size;
  return count > 0 ? count : undefined;
};

const isbnsOf = (values: unknown[]) =>
  unique(
    texts(values)
      .map((value) => normalizeIsbn(value))
      .filter((isbn): isbn is string => isbn !== null)
  );

/** A word list of a name, without accents, case or punctuation; a trailing article goes first. */
function nameKey(value: string): string {
  const tokens = tokensOf(value);
  const last = tokens[tokens.length - 1];
  return (tokens.length > 1 && ARTICLES.includes(last) ? [last, ...tokens.slice(0, -1)] : tokens).join(" ");
}

const sameName = (name: string | undefined, query: string) => {
  if (!name) return false;
  const key = nameKey(name);
  // A name in another script has no such words: it is compared as it is written.
  return key === "" ? name.trim() === query.trim() : key === nameKey(query);
};

/**
 * The records of an answer for one operation. Wrong-book protection: an ISBN answer keeps the records of this very ISBN
 * (all of them when no ISBN is mapped), a series answer keeps the records whose series (or title) is this series.
 */
export function readAnswer(body: string, format: SourceFormat, operation: SourceOperation, capability: Capability, query: string): SourceRecord[] {
  const items = pick(parseBody(body, format), operation.items, identity);
  const where = Object.entries(operation.where ?? {});
  const wanted = normalizeIsbn(query);
  const { fields } = operation;

  return items.flatMap((item) => {
    if (!where.every(([path, expected]) => valuesAt(item, path).some((value) => String(value) === expected))) return [];
    const read = (path?: string) => (path ? valuesAt(item, path) : []);
    const isbns = isbnsOf(read(fields.isbn));
    // The ISBN asked for, when the record lists it among several; else a French edition, else the first one.
    const isbn = isbns.find((candidate) => candidate === wanted) ?? isbns.find(isFrenchIsbn) ?? isbns[0];
    if (capability === "isbn" && fields.isbn && isbn !== wanted) return [];

    const record: SourceRecord = {
      isbn,
      title: text(read(fields.title)),
      subtitle: text(read(fields.subtitle)),
      series: text(read(fields.series)),
      volume: numberOf(read(fields.volume)),
      authors: personNames(read(fields.authors)),
      publisher: text(read(fields.publisher)),
      year: yearOf(read(fields.year)),
      language: text(read(fields.language)),
      description: description(read(fields.description)),
      cover: webAddress(read(fields.cover)),
      url: webAddress(read(fields.url)),
      volumes: countOf(read(fields.volumes)),
    };
    if (capability === "series" && !sameName(fields.series ? record.series : record.title, query)) return [];
    return [record];
  });
}

export interface MappingSuggestion {
  /** Path of the list of books in the answer; "" when the answer is the list, or one book. */
  items: string;
  /** The field paths guessed from the names in the answer. */
  fields: Partial<Record<SourceField, string>>;
  /** Every leaf path below one book, with one sample value. */
  paths: { path: string; sample: string }[];
}

interface List {
  path: string;
  depth: number;
  count: number;
}

/** Every list of books (objects) in the answer, with its path. */
function findLists(node: unknown, path: string, depth: number, found: List[]): void {
  if (depth > MAX_DEPTH) return;
  if (Array.isArray(node)) {
    const books = node.filter(isRecord);
    // The fields of one MARC record are a list too, but of named parts, not of books.
    const parts = books.every((book) => NAMING_KEYS.some((naming) => hasKey(book, naming)));
    if (books.length > 0 && !parts) found.push({ path, depth, count: books.length });
    for (const book of books) findLists(book, path, depth + 1, found);
  } else if (isRecord(node)) {
    for (const key of Object.keys(node)) {
      if (SAFE_NAME.test(key)) findLists(node[key], path ? `${path}.${key}` : key, depth + 1, found);
    }
  }
}

/** The shallowest list of books; the longest one when several share that depth. "" when there is none. */
function listPath(doc: unknown): string {
  const lists: List[] = [];
  findLists(doc, "", 0, lists);
  const best = lists.reduce<List | undefined>(
    (top, list) => (!top || list.depth < top.depth || (list.depth === top.depth && list.count > top.count) ? list : top),
    undefined
  );
  return best?.path ?? "";
}

/** The segment of a path for a child: "subfield[code=a]" when the child names itself by a tag, a code or (in a list) a type. */
function segmentOf(key: string, child: unknown, inList: boolean): { segment: string; skip?: string } {
  if (isRecord(child)) {
    for (const naming of inList ? [...NAMING_KEYS, LIST_NAMING_KEY] : NAMING_KEYS) {
      const value = child[naming];
      if (isLeaf(value) && String(value) !== "" && !BRACKETS.test(String(value))) return { segment: `${key}[${naming}=${value}]`, skip: naming };
    }
  }
  return { segment: key };
}

function addLeaf(found: Map<string, string>, path: string, value: unknown): void {
  const sample = String(value).trim().slice(0, MAX_SAMPLE);
  if (path && sample && !found.has(path) && found.size < MAX_PATHS) found.set(path, sample);
}

/** Every leaf path below a book, with its first value. `skip` is the naming key already in the segment. */
function collect(node: unknown, prefix: string, depth: number, found: Map<string, string>, skip?: string): void {
  if (found.size >= MAX_PATHS || depth > MAX_DEPTH) return;
  if (isRecord(node) && hasKey(node, TEXT)) {
    addLeaf(found, prefix, node[TEXT]);
    return;
  }
  if (isLeaf(node)) {
    addLeaf(found, prefix, node);
    return;
  }
  if (!isRecord(node)) return;
  for (const key of Object.keys(node)) {
    if (key === skip || !SAFE_NAME.test(key)) continue;
    const child = node[key];
    const inList = Array.isArray(child);
    for (const element of inList ? child : [child]) {
      const { segment, skip: naming } = segmentOf(key, element, inList);
      collect(element, prefix ? `${prefix}.${segment}` : segment, depth + 1, found, naming);
    }
  }
}

/** The names a path can be guessed by, with their strength: 0 bracket values, 1 the last two names, 2 the last name. */
function guessKeys(path: string): [string, number][] {
  const names = splitOutside(path, ".").map((step) => step.replace(/\[.*/, "").replace(/[_-]/g, "").toLowerCase());
  const brackets = Array.from(path.matchAll(BRACKET_VALUE), (match) => match[1]);
  const found: [string, number][] = [];
  if (brackets.length > 0) found.push([brackets.join("").replace(/[_-]/g, "").toLowerCase(), 0]);
  if (names.length > 1) found.push([names.slice(-2).join("."), 1]);
  found.push([names[names.length - 1], 2]);
  return found;
}

/** For each field an answer uses, the path with the strongest name, then the shallowest, then the best name. Each path serves once. */
function guessFields(paths: string[], capability: Capability): Partial<Record<SourceField, string>> {
  const { main, more } = OPERATION_FIELDS[capability];
  const fields: Partial<Record<SourceField, string>> = {};
  const used = new Set<string>();
  for (const field of [...main, ...more]) {
    // What a list of series calls "name" or "title" is the series.
    const synonyms = capability === "series" && field === "series" ? [...SYNONYMS.series, ...SYNONYMS.title] : SYNONYMS[field];
    const [best] = paths
      .filter((path) => !used.has(path))
      .flatMap((path) =>
        guessKeys(path)
          .filter(([name]) => synonyms.includes(name))
          .map(([name, strength]) => ({ path, rank: [strength, splitOutside(path, ".").length, synonyms.indexOf(name)] }))
      )
      .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2]);
    if (best) {
      fields[field] = best.path;
      used.add(best.path);
    }
  }
  return fields;
}

/** The names shared by the start of all the paths, without the last name and the brackets: where a lone book stands. */
function commonParent(paths: string[]): string {
  const [first = [], ...others] = paths.map((path) => splitOutside(path, ".").slice(0, -1));
  const end = first.findIndex((name, index) => BRACKETS.test(name) || others.some((names) => names[index] !== name));
  return (end < 0 ? first : first.slice(0, end)).join(".");
}

/** Reads an example answer for the admin form: the list of books, every leaf path below a book, and the guessed fields. */
export function suggestMapping(body: string, format: SourceFormat, capability: Capability): MappingSuggestion {
  const doc = parseBody(body, format);
  const suggest = (items: string): MappingSuggestion => {
    const found = new Map<string, string>();
    for (const book of pick(doc, items, identity).filter(isRecord).slice(0, MAX_BOOKS_READ)) collect(book, "", 0, found);
    return { items, fields: guessFields([...found.keys()], capability), paths: [...found].map(([path, sample]) => ({ path, sample })) };
  };
  const listed = suggest(listPath(doc));
  if (listed.items !== "" || Array.isArray(doc)) return listed;
  // One book only: its own place is the list, so that an answer with several books is read too.
  const place = commonParent(Object.values(listed.fields));
  return place ? suggest(place) : listed;
}
