/**
 * Reads a shelf photo with the library's shared Anthropic key, for signed-in library users.
 *
 * Pure on purpose: no Deno API and no remote import, so vitest runs it (frontend/src/test/readShelfFunction.test.ts).
 * index.ts gives it the secrets and serves it.
 *
 * Why there is no service key here: the function is deployed with verify_jwt = false (supabase/config.toml), so the
 * platform does not check the caller. The caller's own Authorization and apikey headers go on to PostgREST with the
 * quota call (library.claim_ai_photo). PostgREST checks the token and runs the function as that user, with RLS and
 * the `library` app check. So nothing privileged is needed, and an invalid token fails at the quota step.
 */
import { CLAUDE_URL, CLAUDE_VERSION, booksFromAnswer, shelfRequest, type AiBook } from "./claude.ts";

export interface Env {
  supabaseUrl: string;
  anthropicKey: string;
}

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const CLAIM_TIMEOUT_MS = 15_000;
const CLAUDE_TIMEOUT_MS = 110_000;
const ALLOWED_ORIGIN = "https://library.tdouillard.fr";
const LOCAL_ORIGIN = /^http:\/\/localhost(:\d{1,5})?$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
// A JPEG file starts with the bytes FF D8 FF, which is "/9j/" in base64.
const JPEG_BASE64_START = "/9j/";
const BOOK_READING_ERRORS = ["refused", "too_long", "bad_answer"];

type HeaderMap = Record<string, string>;

function allowedOrigin(origin: string | null): string | null {
  return origin && (origin === ALLOWED_ORIGIN || LOCAL_ORIGIN.test(origin)) ? origin : null;
}

/** Headers on every answer. Vary: Origin keeps caches from mixing the origins. */
function baseHeaders(origin: string | null): HeaderMap {
  const headers: HeaderMap = { Vary: "Origin", "Cache-Control": "no-store" };
  const allowed = allowedOrigin(origin);
  if (allowed) headers["Access-Control-Allow-Origin"] = allowed;
  return headers;
}

function json(origin: string | null, status: number, body: unknown, extra: HeaderMap = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...baseHeaders(origin), ...extra, "Content-Type": "application/json" },
  });
}

function fail(origin: string | null, status: number, error: string): Response {
  return json(origin, status, { error });
}

/** Logs the step and a status or an error code. Never the image, the keys, the token or the books. */
function log(step: string, detail: string | number): void {
  console.warn(`library-read-shelf ${step}: ${detail}`);
}

/**
 * One signal that aborts when either input aborts. Written by hand because AbortSignal.any is missing in the jsdom
 * test environment; the behaviour is the same.
 */
function eitherSignal(first: AbortSignal, second: AbortSignal): AbortSignal {
  const controller = new AbortController();
  for (const signal of [first, second]) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

/** Reads the body and stops at the limit. Returns null when it is larger. */
async function readBody(request: Request, limit: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** A base64 string that holds a JPEG. The data: prefix is not accepted. */
function isJpegBase64(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith(JPEG_BASE64_START) &&
    value.length % 4 === 0 &&
    BASE64.test(value)
  );
}

/** Takes one photo from the caller's quota. PostgREST answers with the message raised by the function. */
async function claimPhoto(
  authorization: string,
  apikey: string,
  env: Env,
  fetcher: typeof fetch,
): Promise<{ left: number } | { status: number; error: string }> {
  const response = await fetcher(`${env.supabaseUrl}/rest/v1/rpc/claim_ai_photo`, {
    method: "POST",
    headers: {
      authorization,
      apikey,
      "content-type": "application/json",
      "content-profile": "library",
    },
    body: "{}",
    signal: AbortSignal.timeout(CLAIM_TIMEOUT_MS),
  });
  if (!response.ok) {
    const message = await response
      .json()
      .then((body: { message?: unknown }) => (typeof body?.message === "string" ? body.message : ""))
      .catch(() => "");
    if (response.status === 401 || response.status === 403 || message === "no_access") {
      return { status: 403, error: "no_access" };
    }
    if (message === "quota") return { status: 429, error: "quota" };
    log("claim", response.status);
    return { status: 503, error: "busy" };
  }
  const left: unknown = await response.json();
  if (typeof left !== "number" || !Number.isInteger(left)) {
    log("claim", "bad answer");
    return { status: 503, error: "busy" };
  }
  return { left };
}

/** The error code for a failed call to Claude. The body is read only to spot the credit message, never logged. */
async function claudeError(response: Response): Promise<string> {
  if (response.status === 401 || response.status === 403) return "not_configured";
  if (response.status === 402) return "no_credit";
  if (response.status === 400) {
    const text = await response.text().catch(() => "");
    if (/credit balance/i.test(text)) return "no_credit";
  }
  return "busy";
}

async function route(request: Request, env: Env, fetcher: typeof fetch): Promise<Response> {
  const origin = request.headers.get("origin");

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...baseHeaders(origin),
        "Access-Control-Allow-Headers": "authorization, apikey, content-type",
        "Access-Control-Allow-Methods": "POST",
      },
    });
  }
  if (request.method !== "POST") return json(origin, 405, { error: "method_not_allowed" }, { Allow: "POST" });

  if (!env.anthropicKey || !env.supabaseUrl) return fail(origin, 503, "not_configured");

  const authorization = request.headers.get("authorization") ?? "";
  const apikey = request.headers.get("apikey") ?? "";
  if (!/^bearer\s+\S+$/i.test(authorization) || !apikey) return fail(origin, 401, "no_access");

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return fail(origin, 413, "too_long");
  const text = await readBody(request, MAX_BODY_BYTES);
  if (text === null) return fail(origin, 413, "too_long");

  let image: unknown;
  try {
    image = (JSON.parse(text) as { image?: unknown } | null)?.image;
  } catch {
    return fail(origin, 400, "bad_request");
  }
  if (!isJpegBase64(image)) return fail(origin, 400, "bad_request");

  // The quota is taken only now: a bad request does not use up a photo.
  let claim: Awaited<ReturnType<typeof claimPhoto>>;
  try {
    claim = await claimPhoto(authorization, apikey, env, fetcher);
  } catch {
    log("claim", "network");
    return fail(origin, 503, "busy");
  }
  if ("error" in claim) return fail(origin, claim.status, claim.error);

  // The model is always haiku, whatever the client sends.
  let answer: unknown;
  try {
    const response = await fetcher(CLAUDE_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": env.anthropicKey,
        "anthropic-version": CLAUDE_VERSION,
      },
      body: JSON.stringify(shelfRequest(image, "haiku")),
      signal: eitherSignal(AbortSignal.timeout(CLAUDE_TIMEOUT_MS), request.signal),
    });
    if (!response.ok) {
      const error = await claudeError(response);
      log("claude", response.status);
      return fail(origin, 503, error);
    }
    answer = await response.json();
  } catch (error) {
    log("claude", error instanceof Error ? error.name : "unknown");
    return fail(origin, 503, "busy");
  }

  let books: AiBook[];
  try {
    books = booksFromAnswer(answer);
  } catch (error) {
    const code = error instanceof Error && BOOK_READING_ERRORS.includes(error.message) ? error.message : "bad_answer";
    log("answer", code);
    return fail(origin, 502, code);
  }
  return json(origin, 200, { books, left: claim.left });
}

/** Entry point of the function. Every answer is JSON, even when something unexpected throws. */
export async function handle(request: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  try {
    return await route(request, env, fetcher);
  } catch {
    log("unexpected", "error");
    return fail(request.headers.get("origin"), 503, "busy");
  }
}
