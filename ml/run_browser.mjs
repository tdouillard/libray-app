// Runs a shelf reader of the app on ml/photos/*.jpg inside a real headless Chrome, and writes
// ml/out/<reader>/<stem>.json (README format). READER=tesseract (default) or browser (the models, spineModels/).
//
// Usage (with the Vite dev server of the app running, see BASE_URL):
//   node ml/run_baseline.mjs                 # all photos
//   node ml/run_baseline.mjs tintin blyton   # only these stems
//
// Env:
//   BASE_URL        dev server origin            (default http://localhost:5273)
//   CHROME          Chrome binary                (default /usr/bin/google-chrome)
//   CHROME_ARGS     extra Chrome switches, e.g. to turn WebGPU on without a graphics card
//   PUPPETEER_DIR   folder with puppeteer-core   (default /tmp/opencode/spine-bench)

import { createRequire } from "node:module";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUPPETEER_DIR = process.env.PUPPETEER_DIR ?? "/tmp/opencode/spine-bench";
const require = createRequire(path.join(PUPPETEER_DIR, "package.json"));
const puppeteer = require("puppeteer-core");

const BASE_URL = process.env.BASE_URL ?? "http://localhost:5273";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const PHOTOS = path.join(here, "photos");
const READER = process.env.READER ?? "tesseract";
const OUT = path.join(here, "out", READER);
/** Same-origin page that is answered by puppeteer, so the app (and any sign-in redirect) is never loaded. */
const BLANK_PATH = "/__spine_bench__/blank.html";
const PER_PHOTO_TIMEOUT = 10 * 60 * 1000;

/** Runs in the page: imports the real module and reads one photo. Returns only what the README format needs. */
async function readInPage(base64, reader) {
  const readShelf =
    reader === "browser"
      ? (await import("/src/services/spineModels/index.ts")).readShelfWithModels
      : (await import("/src/services/shelfReader.ts")).readShelfWithTesseract;
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: "image/jpeg" });
  const start = performance.now();
  const spines = await readShelf(blob);
  const ms = Math.round(performance.now() - start);
  return {
    ms,
    spines: spines.map((spine) => ({
      title: spine.title,
      volume: spine.volume ?? null,
      alternatives: spine.alternatives ?? [],
    })),
  };
}

async function main() {
  const only = process.argv.slice(2);
  const files = (await readdir(PHOTOS)).filter((f) => /\.jpe?g$/i.test(f)).sort();
  const selected = files.filter((f) => only.length === 0 || only.includes(path.parse(f).name));
  if (selected.length === 0) throw new Error(`no photos to run in ${PHOTOS}`);
  await mkdir(OUT, { recursive: true });

  const userDataDir = await mkdtemp(path.join(process.env.TMPDIR ?? tmpdir(), "spine-bench-chrome-"));
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir,
    protocolTimeout: PER_PHOTO_TIMEOUT + 60_000,
    args: ["--no-sandbox", "--disable-dev-shm-usage", ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean)],
  });

  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(PER_PHOTO_TIMEOUT);
    page.on("console", (message) => message.type() !== "debug" && console.log(`[page] ${message.text().slice(0, 300)}`));
    page.on("workercreated", (worker) => worker.on("console", (message) => console.log(`[worker] ${message.text().slice(0, 300)}`)));
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin === BASE_URL && url.pathname === BLANK_PATH) {
        request.respond({ status: 200, contentType: "text/html", body: "<!doctype html><title>spine bench</title>" });
      } else {
        request.continue();
      }
    });
    await page.goto(new URL(BLANK_PATH, BASE_URL).href, { waitUntil: "domcontentloaded" });

    for (const file of selected) {
      const stem = path.parse(file).name;
      const base64 = (await readFile(path.join(PHOTOS, file))).toString("base64");
      process.stdout.write(`${file} ... `);
      let record;
      try {
        const { ms, spines } = await withTimeout(page.evaluate(readInPage, base64, READER), PER_PHOTO_TIMEOUT, file);
        record = {
          photo: file,
          ms,
          spines: spines.map((spine) => ({
            title: spine.title,
            volume: spine.volume,
            lines: [spine.title, ...spine.alternatives],
            quad: null,
          })),
        };
        console.log(`${spines.length} spines, ${ms} ms`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        record = { photo: file, ms: null, error: message, spines: [] };
        console.log(`ERROR: ${message}`);
      }
      await writeFile(path.join(OUT, `${stem}.json`), JSON.stringify(record, null, 2) + "\n");
    }
  } finally {
    await browser.close();
  }
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
