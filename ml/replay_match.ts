/**
 * Replays the matching of shelf photos: the text already read on the spines goes through the app's own scan and search,
 * and the books it selects are compared with the ones on the photo. Counts right, wrong and undecided books, so that
 * finding more books cannot hide finding more wrong ones.
 *
 *   npx vite-node ml/replay_match.ts <folder> [--details]
 *
 * <folder>/*.json: {"spines": [{"title": "...", "volume": 3}], "truth": ["TITLE", "TITLE @ AUTHOR", ...]}, spines in photo
 * order; the author is only needed when other books have the same title.
 * Catalogue answers are kept in <folder>/cache: a second run asks nothing and gives the same result.
 * APP=<frontend folder> replays another checkout of the app.
 * LATENCY=<ms> makes each catalogue request take that long and READ=<ms> each spine (20 by default), to compare the
 * time of two versions: the BnF takes about 5000 ms, a phone about 1000 ms per spine. SPANS=1 prints the time per step.
 * OFFLINE=1 never asks the network: an uncached request fails (counted as "not cached"). Use it unless a new request
 * is really wanted. LIMIT=<n> simulates the BnF: it serves n requests per 10 s and refuses the others with 429 (counted
 * as "refused"), in real time.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const app = path.resolve(process.env.APP ?? "frontend");
const folder = path.resolve(process.argv.filter((a) => !a.startsWith("--")).at(-1)!);
const details = process.argv.includes("--details");
const cache = path.join(folder, "cache");
mkdirSync(cache, { recursive: true });

const { JSDOM } = createRequire(path.join(app, "package.json"))("jsdom");
const dom = new JSDOM("", { url: "http://localhost" });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, DOMParser: dom.window.DOMParser, localStorage: dom.window.localStorage });

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const latency = Number(process.env.LATENCY ?? 0);
const readTime = Number(process.env.READ ?? 20);
const realFetch = globalThis.fetch;
const offline = process.env.OFFLINE === "1";
/** The BnF allowed per 10 seconds (0: no limit), and the times of the requests it served in the last 10 seconds. */
const limit = Number(process.env.LIMIT ?? 0);
const served: number[] = [];
let requests = 0;
let missed = 0;
let refused = 0;
/** Requests by catalogue, as the answers are asked: BnF, IdRef, Open Library, the others. */
const hosts: Record<string, number> = { bnf: 0, idref: 0, openLibrary: 0, other: 0 };
globalThis.fetch = (async (input: string) => {
  const url = String(input);
  if (limit > 0 && url.startsWith("https://catalogue.bnf.fr/")) {
    const now = Date.now();
    while (served.length > 0 && served[0] <= now - 10000) served.shift();
    if (served.length >= limit) {
      refused += 1;
      await wait(latency);
      return new Response("Too many requests", { status: 429 });
    }
    served.push(now);
  }
  requests += 1;
  hosts[url.includes("catalogue.bnf.fr") ? "bnf" : url.includes("idref.fr") ? "idref" : url.includes("openlibrary.org") ? "openLibrary" : "other"] += 1;
  if (url.includes("catalogue.bnf.fr")) {
    const cql = decodeURIComponent(new URL(url).searchParams.get("query") ?? "");
    const kind = cql.includes("bib.isbn") ? "isbn" : cql.includes("bib.author all") && cql.includes("bib.title all") ? "titleAuthor" : cql.includes("bib.author all") ? "author" : cql.includes("bib.title all") ? "title" : "anywhere";
    hosts[`bnf.${kind}`] = (hosts[`bnf.${kind}`] ?? 0) + 1;
  }
  const file = path.join(cache, createHash("sha1").update(url).digest("hex"));
  if (!existsSync(file)) {
    missed += 1;
    if (process.env.MISSES) appendFileSync(process.env.MISSES, `${url}\n`);
    if (offline) throw new TypeError("offline replay: this request is not cached");
    // Not aborted with the scan: a late answer is still worth keeping for the next run.
    const response = await realFetch(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) return response;
    writeFileSync(file, await response.text());
  }
  if (latency > 0) await wait(latency);
  return new Response(readFileSync(file, "utf8"));
}) as typeof fetch;

const { scanShelf } = await import(path.join(app, "src/services/shelfScan.ts"));
const { createShelfSearcher, createCatalogueGates } = await import(path.join(app, "src/services/shelfSearch.ts"));
const { createScanTimer } = await import(path.join(app, "src/services/scanTimer.ts"));

const plain = (text: string) =>
  text.replace(/œ/gi, "oe").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\bsept\b/g, "7").replace(/\btome\b/g, "").replace(/[^a-z0-9]+/g, "");

/** Share of `title` found in `text`, letters misread or missing included (best alignment). */
function fit(title: string, text: string): number {
  const [a, b] = [plain(title), plain(text)];
  if (!a || !b) return 0;
  let previous = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row.push(Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    previous = row;
  }
  return 1 - Math.min(...previous) / a.length;
}

type Book = { title: string; author?: string; authors?: string[]; series?: string; volume?: number; publisher?: string; editions?: unknown[] };
const name = (book: Book) => [book.series, book.volume, book.title, book.author, book.publisher && `(${book.publisher})`].filter((p) => p !== undefined && p !== "").join(" · ");
const total: Record<string, number> = {};

for (const file of readdirSync(folder).filter((f) => f.endsWith(".json")).sort()) {
  const { spines, truth } = JSON.parse(readFileSync(path.join(folder, file), "utf8")) as { spines: { title: string; volume?: number }[]; truth: string[] };
  const results: { spine: { title: string }; match: any }[] = [];
  const before = requests;
  const controller = new AbortController();
  const timer = createScanTimer();
  let readDone = 0;
  const refusedBefore = refused;
  const state = await scanShelf({
    photo: new Blob(),
    read: async (_: Blob, events: any) => {
      events.onSpines(spines.map((_, i) => ({ id: String(i) })));
      for (const [i, spine] of spines.entries()) {
        events.onRead(String(i), [{ ...spine, reliable: true, image: String(i) }]);
        await wait(readTime);
      }
      readDone = timer.now();
    },
    searcher: createShelfSearcher(controller.signal, createCatalogueGates(), timer),
    add: (spine: { title: string }, match: any) => {
      results.push({ spine, match });
      const confidence = match?.confidence ?? "none";
      return confidence === "sure" ? "added" : confidence === "likely" ? "likely" : match?.candidates.length ? "choose" : "unmatched";
    },
    signal: controller.signal,
    onChange: () => undefined,
  });

  // A spine whose search was refused and found nothing is not added to the batch: it is counted from the scan's state.
  for (const item of state.items) {
    if (item.status === "error") results.push({ spine: { title: item.text, image: item.id } as any, match: { confidence: "error", candidates: [] } });
  }
  const [seconds, after] = [timer.now() / 1000, (timer.now() - readDone) / 1000];
  if (process.env.SPANS) console.table(timer.spans());
  const count = { right: 0, wrong: 0, "choose, right first": 0, "choose, right listed": 0, "choose, not listed": 0, "not found": 0, error: 0 };
  results.sort((a, b) => Number((a.spine as any).image) - Number((b.spine as any).image));
  for (const { spine, match } of results) {
    // The book of this spine, when enough of its title was read; otherwise any book of the photo counts.
    const own = truth.map((title) => ({ title, fit: fit(title.split(" @ ")[0], spine.title) + Math.min(title.length, 40) / 1000 })).sort((a, b) => b.fit - a.fit)[0];
    const wanted = own && own.fit >= 0.75 ? [own.title] : truth;
    const right = (book: Book) =>
      wanted.some((line) => {
        const [title, author] = line.split(" @ ");
        const people = [book.author, ...(book.authors ?? [])].join(" ");
        return fit(title, `${book.series ?? ""} ${book.title} ${book.volume ?? ""}`) >= 0.8 && (!author || fit(author, people) >= 0.8);
      });
    const list: Book[] = match?.candidates ?? [];
    const selected = match?.confidence === "sure" || match?.confidence === "likely";
    const verdict: keyof typeof count = selected
      ? right(list[0]) ? "right" : "wrong"
      : match?.confidence === "error" ? "error" : list.length === 0 ? "not found" : right(list[0]) ? "choose, right first" : list.some(right) ? "choose, right listed" : "choose, not listed";
    count[verdict] += 1;
    if (details) {
      console.log(`${verdict.padEnd(20)} ${(match?.confidence ?? "none").padEnd(6)} ${match?.askVolume ? "[volume?] " : ""}${match?.guessedVolume ? "[guessed] " : ""}${JSON.stringify(spine.title)} ${(spine as any).volume ?? ""} -> ${list.slice(0, selected ? 1 : 3).map(name).join(" | ")}`);
    }
  }
  console.log(file, `${truth.length} books on the photo, ${results.length} read,`, `${requests - before} requests, ${refused - refusedBefore} refused, ${seconds.toFixed(1)} s (${after.toFixed(1)} s after the reading);`, JSON.stringify(count));
  for (const [key, value] of Object.entries(count)) total[key] = (total[key] ?? 0) + value;
}
console.log("TOTAL", JSON.stringify(total), `${requests} requests, ${missed} not cached, ${refused} refused`, JSON.stringify(hosts));
process.exit(0);
