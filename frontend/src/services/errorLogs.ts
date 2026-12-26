import { version } from "../../package.json";
import { lastSteps } from "./breadcrumbs";
import { ApiError, hub, onSessionChange, rest } from "./hub";

/**
 * Errors of the app, sent to `error_logs` with what is needed to understand them: the stack, the last steps, and what
 * the browser can do. They wait in localStorage while the device is offline or nobody is signed in.
 * Never sent: a photo, a file name, the query of a URL, a key, a token or an email address (see `scrub`).
 */

/** Where the error was caught. */
export type ErrorSource = "shelf-photo" | "shelf-models" | "shelf-ai" | "camera" | "barcode-photo" | "save-books" | "window" | "promise";

interface ErrorRow {
  source: ErrorSource;
  name: string;
  message: string;
  stack: string;
  page: string;
  context: Record<string, unknown>;
  app_version: string;
  user_agent: string;
  occurred_at: string;
}
/** `user`: who was signed in when it happened, null for nobody. */
interface Waiting {
  user: string | null;
  row: ErrorRow;
}

export const QUEUE_KEY = "library.errorLogs";
const MAX_WAITING = 20;
/** An error in a loop must not fill the table: at most this many rows per page load, and the same error twice. */
const MAX_PER_LOAD = 30;
const MAX_SAME = 2;

/** Takes out what may identify somebody or open something: keys, tokens, emails, embedded files, URL queries. */
export function scrub(text: string): string {
  return text
    .replace(/data:[\w/+.-]+;base64,[\w+/=]+/g, "data:…")
    .replace(/sk-ant-[\w-]+/g, "[key]")
    .replace(/eyJ[\w-]+\.[\w-]+(\.[\w-]*)?/g, "[token]")
    .replace(/((?:https?|blob):[^\s?#"')]+)[?#][^\s"')]*/g, "$1?…")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]");
}

const clean = (value: unknown, max: number) => scrub(String(value ?? "")).slice(0, max);

/** Extra facts on an error: the shelf worker sets them (its step), and a cause may hold the first error. */
type Detailed = { name?: unknown; message?: unknown; stack?: unknown; code?: unknown; status?: unknown; workerStep?: unknown; cause?: unknown };

function describe(error: unknown) {
  if (typeof error !== "object" || error === null) return { name: typeof error, message: clean(error, 2000), stack: "", facts: {} };
  const { name, message, stack, code, status, workerStep, cause } = error as Detailed;
  const facts: Record<string, unknown> = {};
  if (code !== undefined) facts.code = clean(code, 100);
  if (status !== undefined) facts.status = clean(status, 100);
  if (workerStep !== undefined) facts.workerStep = clean(workerStep, 100);
  if (cause !== undefined) facts.cause = clean(cause, 500);
  return { name: clean(name ?? "Error", 100), message: clean(message, 2000), stack: clean(stack, 8000), facts };
}

/** What the browser has, among what the app needs: an older one shows at once. */
function browserFacts() {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const has = (name: string) => typeof (globalThis as Record<string, unknown>)[name] !== "undefined";
  return {
    cores: nav.hardwareConcurrency,
    memory: nav.deviceMemory,
    touch: nav.maxTouchPoints,
    language: nav.language,
    online: nav.onLine,
    visible: document.visibilityState,
    screen: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`,
    has: Object.fromEntries(
      ["Worker", "OffscreenCanvas", "createImageBitmap", "WebAssembly", "caches", "structuredClone", "BarcodeDetector"].map((name) => [name, has(name)])
    ),
  };
}

function readQueue(): Waiting[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(QUEUE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: Waiting[]): void {
  if (queue.length === 0) window.localStorage.removeItem(QUEUE_KEY);
  else window.localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_WAITING)));
}

let sending = false;

/** Sends the errors that wait, once somebody is signed in. Never throws. */
export async function sendWaitingErrors(): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    for (;;) {
      const user = hub.user?.id;
      const entry = readQueue()[0];
      if (!user || !entry) return;
      // An error of somebody else on this device is not sent under this user's name.
      if (entry.user === null || entry.user === user) {
        try {
          await rest("/error_logs", { method: "POST", headers: { Prefer: "return=minimal" }, body: entry.row });
        } catch (error) {
          // Refused for good (bad row, no access): dropped. Anything else (offline, expired session) is tried again later.
          if (!(error instanceof ApiError) || (error.status !== 400 && error.status !== 403)) throw error;
        }
      }
      // Read again: an error may have been added meanwhile. Only the entry just handled goes.
      const handled = JSON.stringify(entry);
      // Only one: the same error twice in one millisecond gives two equal entries.
      const queue = readQueue();
      const at = queue.findIndex((other) => JSON.stringify(other) === handled);
      writeQueue(queue.filter((_, index) => index !== at));
    }
  } catch (error) {
    console.info("error log not sent", error);
  } finally {
    sending = false;
  }
}

let logged = 0;
const seen = new Map<string, number>();

/** Records an error. Fire and forget: it never throws and nobody waits for it. A scan the user stopped is not an error. */
export function logError(source: ErrorSource, error: unknown, context: Record<string, unknown> = {}): void {
  try {
    const { name, message, stack, facts } = describe(error);
    if (name === "AbortError") return;
    const same = `${source}|${name}|${message}|${stack}`;
    const times = seen.get(same) ?? 0;
    if (times >= MAX_SAME || logged >= MAX_PER_LOAD) return;
    seen.set(same, times + 1);
    logged += 1;

    const row: ErrorRow = {
      source,
      name,
      message,
      stack,
      page: window.location.pathname.slice(0, 200),
      context: { ...context, ...facts, steps: lastSteps(), browser: browserFacts() },
      app_version: version,
      user_agent: navigator.userAgent.slice(0, 300),
      occurred_at: new Date().toISOString(),
    };
    writeQueue([...readQueue(), { user: hub.user?.id ?? null, row }]);
    void sendWaitingErrors();
  } catch (failure) {
    console.info("error log not saved", failure);
  }
}

/** Records the errors nothing catches, and sends the waiting ones at start, after a sign-in and back online. */
export function startErrorLogs(): void {
  window.addEventListener("error", (event) => {
    // A resize notice of the browser, not a failure.
    if (/ResizeObserver loop/.test(event.message)) return;
    logError("window", event.error ?? new Error(event.message), { file: scrub(event.filename ?? ""), line: event.lineno, column: event.colno });
  });
  window.addEventListener("unhandledrejection", (event) => logError("promise", event.reason));
  window.addEventListener("online", () => void sendWaitingErrors());
  onSessionChange(() => void sendWaitingErrors());
  void sendWaitingErrors();
}
