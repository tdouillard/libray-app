/**
 * Asks the real catalogues for texts that failed on real shelves, and says whether the right book comes first, is
 * offered, or is missing.
 *
 *   npx vite-node ml/search_eval.ts [part of a text]
 *
 * APP=<frontend folder> measures another checkout of the app.
 */
import { createRequire } from "node:module";
import path from "node:path";

const app = path.resolve(process.env.APP ?? "frontend");
const { JSDOM } = createRequire(path.join(app, "package.json"))("jsdom");
const dom = new JSDOM("", { url: "http://localhost" });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, DOMParser: dom.window.DOMParser, localStorage: dom.window.localStorage });
const { findCandidates } = await import(path.join(app, "src/services/shelfSearch.ts"));

/**
 * The text, a word of the author ("" when unknown), and the title. No title: any answer the app selects is wrong.
 * A title of "*": any book of the author is right (the title is misread, the author is what the answer must give).
 */
const CASES: Array<[text: string, author: string, title: string]> = [
  ["labyrinthes frank thilliez", "thilliez", "labyrinthes"],
  ["LABYRINTHES FRANCK THILLIEZ", "thilliez", "labyrinthes"],
  ["LABYRINTHES", "thilliez", "labyrinthes"],
  ["ANNA STUART", "stuart", "la sage-femme"],
  ["La sage femme de Berlin ANNA STUART", "stuart", "la sage-femme de berlin"],
  ["plu belle ches de le bande dessinée", "", "100 plus belles planches de la bande"],
  ["100 plus belles planches de la bande dessinée", "", "100 plus belles planches de la bande"],
  ["CAnt de perche", "", ""],
  ["NATATION Avec Leon Marchand CE RÉVE D'OR", "marchand", "natation francaise"],
  ["Hannu Hautala Quand d l'hiver s’empare de la Taïga finlandaise", "hautala", "quand l'hiver s'empare"],
  ["VAN DONGEN & le Bateau-Lavoir", "", "van dongen"],
  ["LE MONDE SANS FIN JANCOVICI BLAIN", "blain", "le monde sans fin"],
  ["IC Lattes Un tesson d'éternité VALERIE TONG CUONG", "tong", "un tesson d'eternite"],
  ["UN PEU DE BOIS ET D'ACIER", "chaboute", "un peu de bois et d'acier"],
  ["FIDJI CANO· GOUX · PINCHUK", "cano", "fidji"],
  ["VALERIE PERRN", "perrin", "*"],
  ["FRANCK THILIEZ PUZZLE", "thilliez", "puzzle"],
  ["TRED VARGAS SANS FEU NI LIEU", "vargas", "sans feu ni lieu"],
  ["GUILLAUME MUSS0 CENTRAL PARK", "musso", "central park"],
  ["Compostelle CHEMINS DE", "servais", "les chemins de compostelle"],
];

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
type Book = { title: string; author?: string; authors?: string[]; publisher?: string; extra?: string };
const count: Record<string, number> = {};
for (const [text, author, title] of CASES.filter(([text]) => plain(text).includes(plain(process.argv[2]?.endsWith(".ts") ? "" : process.argv[2] ?? "")))) {
  const start = Date.now();
  const match = await findCandidates({ title: text }).catch((error: unknown) => ({ confidence: `failed: ${error}`, candidates: [] as Book[] }));
  const selected = match.confidence === "sure" || match.confidence === "likely";
  const right = (book: Book) =>
    title === "*"
      ? author !== "" && plain([book.author, book.authors].join(" ")).includes(author)
      : title !== "" && plain(book.title).includes(plain(title)) && plain([book.author, book.authors, book.extra].join(" ")).includes(author);
  const at = (match.candidates as Book[]).findIndex(right);
  const result = !title ? (selected ? "WRONG" : "ok, not selected") : at === 0 ? (selected ? "selected" : "first") : selected ? "WRONG" : at > 0 ? "offered" : "missing";
  count[result] = (count[result] ?? 0) + 1;
  const first = match.candidates[0] as Book | undefined;
  console.log(`${result.padEnd(17)} ${String(((Date.now() - start) / 1000).toFixed(1)).padStart(5)} s  ${text}  ->  ${first ? `${first.title} | ${first.author ?? ""} | ${first.publisher ?? ""}` : match.confidence}`);
}
console.log(count);
process.exit(0);
