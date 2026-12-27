import {
  CLAUDE_URL,
  CLAUDE_VERSION,
  IMAGE_PATCH,
  MAX_IMAGE_SIDE,
  MAX_IMAGE_TOKENS,
  booksFromAnswer,
  cleanBooks,
  shelfRequest,
  type AiBook,
  type AiModel,
} from "../../../supabase/functions/library-read-shelf/claude";
import { getAiSettings } from "../aiSettings";
import { canvasToJpeg, photoToCanvas, type Rotation } from "./image";
import { hub } from "./hub";
import { findRotation } from "./shelfReader";
import { PICTURE_MAX_LONG, PICTURE_QUALITY, pictureHeight } from "./spinePicture";
import type { DetectedSpine } from "./shelfSearch";
import type { ShelfReader, SpinePreview } from "./shelfScanTypes";

/* Reads a shelf photo with Claude instead of on the device. Two ways in: the user's own key (the browser calls Anthropic
   directly) or the library's shared key (the server function library-read-shelf, which only offers the Haiku model). */

export const AI_ERROR_CODES = [
  "no_key",
  "bad_key",
  "no_credit",
  "quota",
  "not_configured",
  "no_access",
  "busy",
  "refused",
  "too_long",
  "bad_answer",
  "network",
] as const;
export type AiErrorCode = (typeof AI_ERROR_CODES)[number];

const isAiErrorCode = (value: unknown): value is AiErrorCode => (AI_ERROR_CODES as readonly unknown[]).includes(value);

/** The user-facing text is t(`ai.error.${code}`). */
export class AiError extends Error {
  constructor(public code: AiErrorCode) {
    super(code);
    this.name = "AiError";
  }
}

const TIMEOUT_MS = 120_000;
const JPEG_QUALITY = 0.85;
/* Spine pictures, cut with a 2 % margin: as big as the spine is on the photo (see spinePicture.ts). */
const SPINE_MARGIN = 0.02;
const SPINE_MIN = 12;

const abortError = () => new DOMException("The shelf reading was stopped.", "AbortError");
const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === "AbortError";
const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw abortError();
};

/* ------------------------------------------------------------------ size */

const tokensOf = (width: number, height: number) => Math.ceil(width / IMAGE_PATCH) * Math.ceil(height / IMAGE_PATCH);
const fits = (width: number, height: number) => Math.max(width, height) <= MAX_IMAGE_SIDE && tokensOf(width, height) <= MAX_IMAGE_TOKENS;

/** The largest size, with the same shape, that Claude reads without shrinking it. Never enlarges. */
export function fitForClaude(width: number, height: number): { width: number; height: number } {
  if (fits(width, height)) return { width, height };
  // The small epsilon keeps 2576 * (1 - rounding) from becoming 2575.
  const floor = (value: number) => Math.floor(value + 1e-6);
  // Start from the tighter of the two limits, then shrink a little until the rounded size fits (the patch
  // rounding adds some tokens).
  let scale = Math.min(MAX_IMAGE_SIDE / Math.max(width, height), Math.sqrt((MAX_IMAGE_TOKENS * IMAGE_PATCH * IMAGE_PATCH) / (width * height)));
  let w = floor(width * scale);
  let h = floor(height * scale);
  while (!fits(w, h) && scale > 0) {
    scale *= 0.99;
    w = floor(width * scale);
    h = floor(height * scale);
  }
  return { width: Math.max(1, w), height: Math.max(1, h) };
}

/* ------------------------------------------------------------------ encoding */

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/* The photo at the size Claude reads it at. */
function fitCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const { width, height } = fitForClaude(source.width, source.height);
  if (width === source.width && height === source.height) return source;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

/* Drawing the photo on a canvas and encoding it again drops the EXIF block, so GPS location and the camera's data never
   leave the device. */
async function encode(photo: Blob, rotation: Rotation): Promise<{ canvas: HTMLCanvasElement; base64: string }> {
  const canvas = fitCanvas(await photoToCanvas(photo, MAX_IMAGE_SIDE, rotation));
  const dataUrl = await readAsDataUrl(await canvasToJpeg(canvas, JPEG_QUALITY));
  return { canvas, base64: dataUrl.slice(dataUrl.indexOf(",") + 1) };
}

/* The photo's rotation. A reader that fails leaves the photo as it is; a stop is passed on. */
async function rotationOf(photo: Blob, signal?: AbortSignal): Promise<Rotation> {
  try {
    return await findRotation(photo, signal);
  } catch (error) {
    if (isAbort(error)) throw error;
    return 0;
  }
}

/* ------------------------------------------------------------------ requests */

interface Reply {
  ok: boolean;
  status: number;
  body: unknown;
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/* One request with the 120 s timeout and the user's stop. The body is read inside the timeout too. Errors never carry
   the request (it holds the key): only codes. */
async function send(url: string, init: RequestInit, signal?: AbortSignal): Promise<Reply> {
  const controller = new AbortController();
  let timedOut = false;
  const stop = () => controller.abort();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  signal?.addEventListener("abort", stop);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return { ok: res.ok, status: res.status, body: parseJson(await res.text()) };
  } catch (error) {
    if (timedOut) throw new AiError("busy");
    if (signal?.aborted) throw abortError();
    if (isAbort(error)) throw abortError();
    throw new AiError("network");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

/* The status and the body of an Anthropic error, to a code. */
function ownFailure({ status, body }: Reply): AiError {
  const message = String((body as { error?: { message?: unknown } } | null)?.error?.message ?? "");
  if (status === 401 || status === 403) return new AiError("bad_key");
  if (status === 402 || (status === 400 && /credit balance/i.test(message))) return new AiError("no_credit");
  if (status === 413) return new AiError("too_long");
  if (status === 429 || status === 529 || status >= 500) return new AiError("busy");
  return new AiError("bad_answer");
}

/* The server function's { error: code } wins when the code is known; otherwise the status decides. */
function sharedFailure({ status, body }: Reply): AiError {
  const code = (body as { error?: unknown } | null)?.error;
  if (isAiErrorCode(code)) return new AiError(code);
  if (status === 401 || status === 403) return new AiError("no_access");
  if (status === 404) return new AiError("not_configured");
  if (status === 429) return new AiError("quota");
  if (status === 413) return new AiError("too_long");
  if (status >= 500) return new AiError("busy");
  return new AiError("bad_answer");
}

/* An answer that cannot be read: its message is the code ("refused", "too_long", "bad_answer"). */
function answerError(error: unknown): AiError {
  const code = error instanceof Error ? error.message : "";
  return new AiError(isAiErrorCode(code) ? code : "bad_answer");
}

const ownHeaders = (key: string) => ({
  "x-api-key": key,
  "anthropic-version": CLAUDE_VERSION,
  "anthropic-dangerous-direct-browser-access": "true",
  "content-type": "application/json",
});

async function askWithOwnKey(base64: string, key: string, model: AiModel, signal?: AbortSignal): Promise<AiBook[]> {
  const reply = await send(CLAUDE_URL, { method: "POST", headers: ownHeaders(key), body: JSON.stringify(shelfRequest(base64, model)) }, signal);
  if (!reply.ok) throw ownFailure(reply);
  try {
    return booksFromAnswer(reply.body);
  } catch (error) {
    throw answerError(error);
  }
}

async function askWithSharedKey(base64: string, signal?: AbortSignal): Promise<AiBook[]> {
  let token: string;
  try {
    token = await hub.accessToken();
  } catch {
    throw new AiError("no_access");
  }
  // The shared function only offers Haiku.
  const reply = await send(
    `${hub.url}/functions/v1/library-read-shelf`,
    {
      method: "POST",
      headers: { apikey: hub.key, Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ image: base64, model: "haiku" }),
    },
    signal
  );
  if (!reply.ok) throw sharedFailure(reply);
  try {
    return cleanBooks((reply.body as { books?: unknown } | null)?.books);
  } catch (error) {
    throw answerError(error);
  }
}

/* Checks a key with the cheapest call Anthropic offers (listing models). Throws an AiError. */
export async function testOwnKey(key: string): Promise<void> {
  const reply = await send("https://api.anthropic.com/v1/models?limit=1", { headers: ownHeaders(key.trim()) });
  if (!reply.ok) throw ownFailure(reply);
}

/* ------------------------------------------------------------------ spines */

/* The spine cut out of the photo, turned so its long side is horizontal. Undefined when there is no usable box. */
async function cutSpine(source: HTMLCanvasElement, box: AiBook["box"]): Promise<string | undefined> {
  if (!box) return undefined;
  const [x0, y0, x1, y1] = box;
  if (x0 < 0 || y0 < 0 || x1 > source.width || y1 > source.height) return undefined;
  const mx = (x1 - x0) * SPINE_MARGIN;
  const my = (y1 - y0) * SPINE_MARGIN;
  const sx = Math.max(0, x0 - mx);
  const sy = Math.max(0, y0 - my);
  const sw = Math.min(source.width, x1 + mx) - sx;
  const sh = Math.min(source.height, y1 + my) - sy;
  if (sw < SPINE_MIN || sh < SPINE_MIN) return undefined;

  const vertical = sh > sw;
  const short = Math.min(sw, sh);
  const long = Math.max(sw, sh);
  const scale = Math.min(pictureHeight(short) / short, PICTURE_MAX_LONG / long);
  const outLong = Math.round(long * scale);
  const outShort = Math.round(short * scale);

  try {
    const canvas = document.createElement("canvas");
    canvas.width = outLong;
    canvas.height = outShort;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    if (vertical) {
      // A quarter turn: the spine's top becomes the left.
      ctx.translate(0, outShort);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outShort, outLong);
    } else {
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outLong, outShort);
    }
    return await readAsDataUrl(await canvasToJpeg(canvas, PICTURE_QUALITY));
  } catch {
    // A preview is a help, not a result: the spine is still listed without it.
    return undefined;
  }
}

const hasText = (book: AiBook) => Boolean(book.title || book.series || book.author || book.publisher);

function toSpine(book: AiBook, image?: string): DetectedSpine {
  return {
    title: book.title || book.series,
    series: book.series || undefined,
    volume: book.volume ?? undefined,
    author: book.author || undefined,
    publisher: book.publisher || undefined,
    reliable: true,
    image,
  };
}

/* ------------------------------------------------------------------ reader */

export const readShelfWithAi: ShelfReader = async (photo, events) => {
  const settings = getAiSettings();
  if (settings.source === "own" && !settings.ownKey) throw new AiError("no_key");
  throwIfAborted(events.signal);

  const rotation = await rotationOf(photo, events.signal);
  throwIfAborted(events.signal);
  const { canvas, base64 } = await encode(photo, rotation);

  const answer =
    settings.source === "own"
      ? await askWithOwnKey(base64, settings.ownKey, settings.model, events.signal)
      : await askWithSharedKey(base64, events.signal);
  throwIfAborted(events.signal);

  const books = answer.filter((book) => hasText(book) || book.box);
  const images = await Promise.all(books.map((book) => cutSpine(canvas, book.box)));
  throwIfAborted(events.signal);

  const items = books.map((book, index) => ({ id: crypto.randomUUID(), spine: toSpine(book, images[index]) }));
  const previews: SpinePreview[] = items.map(({ id, spine }) => ({ id, image: spine.image }));
  events.onSpines(previews);
  for (const { id, spine } of items) {
    throwIfAborted(events.signal);
    events.onRead(id, [spine]);
  }
};
