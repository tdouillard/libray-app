// End-to-end check on a simulated phone: opens the built app at /scan with a made-up account, takes a shelf photo,
// follows the progress panel until the scan ends, and saves a timeline, screenshots and the list to validate.
// Nothing reaches the real library: every request that is not for the app or a book catalogue is answered here.
//
//   node ml/run_phone.mjs <photo.jpg> [...]
// Env: DIST (default frontend/dist), OUT (default ml/out/phone), SLOW (processor slowdown, default 1), CHROME, PUPPETEER_DIR

import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(process.env.PUPPETEER_DIR ?? "/tmp/opencode/spine-bench", "package.json"));
const puppeteer = require("puppeteer-core");
const DIST = path.resolve(process.env.DIST ?? path.join(here, "../frontend/dist"));
const OUT = path.resolve(process.env.OUT ?? path.join(here, "out/phone"));
const SLOW = Number(process.env.SLOW ?? 1);
const LIMIT = 15 * 60 * 1000;
/** Book catalogues and covers: the only outside hosts the page may call. */
const CATALOGUES = /(^|\.)(bnf\.fr|openlibrary\.org|archive\.org|googleapis\.com|google\.com|googleusercontent\.com|epagine\.fr|idref\.fr|swisscovery\.slsp\.ch|inventaire\.io)$/;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png" };

const server = createServer(async (request, response) => {
  const name = path.normalize(decodeURIComponent(new URL(request.url, "http://x").pathname));
  for (const file of [name, "/index.html"]) {
    try {
      const body = await readFile(path.join(DIST, file));
      response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "content-length": body.length });
      return response.end(body);
    } catch {
      /* unknown path: the app routes it */
    }
  }
  response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const later = Math.floor(Date.now() / 1000) + 86400;
const user = { id: "00000000-0000-4000-8000-000000000000", email: "reader@example.com", user_metadata: {} };
const token = `${base64url({ alg: "none" })}.${base64url({ sub: user.id, exp: later, app_access: { library: "member" } })}.x`;
const session = { access_token: token, refresh_token: "x", expires_at: later, user };

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? "/usr/bin/google-chrome",
  headless: true,
  userDataDir: await mkdtemp(path.join(process.env.TMPDIR ?? tmpdir(), "phone-")),
  protocolTimeout: LIMIT,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
try {
  for (const photo of process.argv.slice(2)) {
    const stem = path.parse(photo).name;
    const out = path.join(OUT, stem);
    await mkdir(out, { recursive: true });
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    if (SLOW > 1) await page.emulateCPUThrottling(SLOW);
    const blocked = new Set();
    const problems = [];
    page.on("console", (m) => ["error", "warn", "warning"].includes(m.type()) && problems.push(m.text().slice(0, 300)));
    page.on("workercreated", (w) => w.on("console", (m) => ["error", "warn", "warning"].includes(m.type()) && problems.push(`worker: ${m.text().slice(0, 300)}`)));
    page.on("pageerror", (e) => problems.push(`page error: ${String(e).slice(0, 300)}`));
    // The URL of every failed or error response: the console only says "Failed to load resource".
    page.on("response", (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().slice(0, 200)}`));
    page.on("requestfailed", (r) => problems.push(`failed ${r.url().slice(0, 200)} ${r.failure()?.errorText ?? ""}`));
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin === origin || ["data:", "blob:"].includes(url.protocol) || CATALOGUES.test(url.hostname)) return request.continue();
      blocked.add(url.hostname);
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
      return request.respond({ status: 200, headers, contentType: "application/json", body: request.method() === "GET" ? "[]" : "{}" });
    });
    await page.evaluateOnNewDocument((value) => localStorage.setItem("libray.session", value), JSON.stringify(session));
    await page.goto(`${origin}/scan`, { waitUntil: "domcontentloaded" });
    const input = await page.waitForSelector('[data-testid="shelf-file-input"]', { timeout: 30000 });
    await page.screenshot({ path: path.join(out, "0-before.png") });

    const start = Date.now();
    const seconds = () => Math.round((Date.now() - start) / 100) / 10;
    await input.uploadFile(path.resolve(photo));
    const timeline = [];
    const shots = new Set();
    const shoot = async (name) => shots.has(name) || (shots.add(name), await page.screenshot({ path: path.join(out, `${name}.png`) }));
    for (let last = ""; Date.now() - start < LIMIT; await new Promise((r) => setTimeout(r, 250))) {
      const now = await page.evaluate(() => {
        const panel = [...document.querySelectorAll("section")].find((s) => s.querySelector('[role="progressbar"]'));
        if (!panel) return null;
        const bar = panel.querySelector('[role="progressbar"]');
        const box = panel.getBoundingClientRect();
        return {
          title: [...panel.querySelectorAll("p")].slice(0, 2).map((p) => p.textContent).join(" | "),
          percent: bar.getAttribute("aria-valuenow"),
          rows: panel.querySelectorAll("li").length,
          status: panel.querySelector('[role="status"]')?.textContent ?? "",
          visible: box.top < innerHeight - 80 && box.bottom > 80,
        };
      });
      const line = JSON.stringify(now);
      if (line === last) continue;
      last = line;
      timeline.push({ at: seconds(), ...now });
      if (now?.rows === 0) await shoot("1-preparing");
      if (now?.rows > 0) await shoot("2-spines");
      if (Number(now?.percent) >= 40) await shoot("3-reading");
      if (now?.status) break;
    }
    const total = seconds();
    await page.screenshot({ path: path.join(out, "4-done.png") });
    await page.screenshot({ path: path.join(out, "5-whole-page.png"), fullPage: true });
    const items = await page.evaluate(() =>
      [...document.querySelectorAll("section")].find((s) => s.querySelector('[role="progressbar"]'))
        ? [...[...document.querySelectorAll("section")].find((s) => s.querySelector('[role="progressbar"]')).querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " "))
        : []
    );
    // What the user has to validate: the text of each row, first proposal included.
    const review = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="scanned-row"]')].map((row) => ({
        title: row.querySelector("p.font-semibold")?.textContent ?? "",
        choices: [...row.querySelectorAll("button")].map((b) => b.textContent).filter((t) => /97[89]\d{10}/.test(t)),
        searched: row.querySelector("input")?.value ?? "",
        read: row.querySelector('[data-testid="scan-detected"]')?.textContent ?? "",
      }))
    );
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const first = timeline.find((t) => t.rows > 0)?.at;
    await writeFile(path.join(out, "report.json"), JSON.stringify({ photo: stem, total, firstSpines: first, end: timeline.at(-1), blocked: [...blocked], problems, sideways, items, review, timeline }, null, 1));
    console.log(`${stem}: ${total} s, spines shown after ${first} s, ${items.length} rows, panel visible: ${timeline.at(-1)?.visible}, overflow ${sideways}px, ${timeline.at(-1)?.status}`);
    if (problems.length) console.log("  problems:", [...new Set(problems)].slice(0, 6).join("\n  "));
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
