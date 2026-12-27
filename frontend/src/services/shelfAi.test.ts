import { CLAUDE_URL, CLAUDE_VERSION, MAX_IMAGE_SIDE, MAX_IMAGE_TOKENS, IMAGE_PATCH } from "../../../supabase/functions/library-read-shelf/claude";
import { updateAiSettings, DEFAULT_AI_SETTINGS } from "../aiSettings";
import { AiError, fitForClaude, readShelfWithAi, testOwnKey } from "./shelfAi";
import type { SpinePreview } from "./shelfScanTypes";
import type { DetectedSpine } from "./shelfSearch";
import { canvasToJpeg, photoToCanvas } from "./image";
import { findRotation } from "./shelfReader";

const { hub } = vi.hoisted(() => ({
  hub: { url: "https://hub.example", key: "anon-key", accessToken: vi.fn(async () => "user-token") },
}));
vi.mock("./hub", () => ({ hub }));
vi.mock("./shelfReader", () => ({ findRotation: vi.fn(async () => 0) }));
vi.mock("./image", () => ({
  photoToCanvas: vi.fn(),
  canvasToJpeg: vi.fn(async () => new Blob(["jpeg"], { type: "image/jpeg" })),
}));

const KEY = "sk-ant-api03-SECRET-KEY-1234";
const JPEG_BASE64 = btoa("jpeg");
const photo = new Blob(["photo"], { type: "image/jpeg" });

const fetchMock = vi.fn();
const drawCtx = { drawImage: vi.fn(), translate: vi.fn(), rotate: vi.fn() };

function canvas(width: number, height: number): HTMLCanvasElement {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  return element;
}

const respond = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

/* An answer from Claude's Messages API with the books as JSON text. */
const claudeAnswer = (books: unknown[]) => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify({ books }) }],
});

function events() {
  return {
    onSpines: vi.fn<(spines: SpinePreview[]) => void>(),
    onRead: vi.fn<(id: string, books: DetectedSpine[]) => void>(),
  };
}

async function failure(promise: Promise<unknown>): Promise<AiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AiError) return error;
    throw error;
  }
  throw new Error("expected a rejection");
}

async function expectAbort(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  );
  expect((error as { name?: string } | null)?.name).toBe("AbortError");
}

beforeEach(() => {
  window.localStorage.clear();
  updateAiSettings(DEFAULT_AI_SETTINGS);
  vi.mocked(photoToCanvas).mockResolvedValue(canvas(800, 600));
  vi.mocked(findRotation).mockResolvedValue(0);
  vi.mocked(canvasToJpeg).mockReset().mockResolvedValue(new Blob(["jpeg"], { type: "image/jpeg" }));
  hub.accessToken.mockResolvedValue("user-token");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  HTMLCanvasElement.prototype.getContext = vi.fn(() => drawCtx) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  drawCtx.drawImage.mockClear();
  drawCtx.translate.mockClear();
  drawCtx.rotate.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function useOwnKey(model: "haiku" | "sonnet" = "haiku") {
  updateAiSettings({ consent: true, enabled: true, source: "own", ownKey: `  ${KEY}  `, model });
}

describe("fitForClaude", () => {
  it("keeps a photo that is already within the limits", () => {
    expect(fitForClaude(1000, 800)).toEqual({ width: 1000, height: 800 });
  });

  it("limits the long side of a portrait photo", () => {
    expect(fitForClaude(1500, 4000)).toEqual({ width: 966, height: MAX_IMAGE_SIDE });
  });

  it("limits a panorama by its long side", () => {
    expect(fitForClaude(6000, 600)).toEqual({ width: MAX_IMAGE_SIDE, height: 257 });
  });

  it("limits a large landscape photo by the token count", () => {
    const { width, height } = fitForClaude(4000, 3000);
    const tokens = Math.ceil(width / IMAGE_PATCH) * Math.ceil(height / IMAGE_PATCH);
    expect(tokens).toBeLessThanOrEqual(MAX_IMAGE_TOKENS);
    expect(Math.max(width, height)).toBeLessThanOrEqual(MAX_IMAGE_SIDE);
    expect(width).toBeGreaterThan(2100);
    expect(width / height).toBeCloseTo(4 / 3, 1);
  });

  it("never enlarges and always fits", () => {
    for (const [w, h] of [
      [5000, 5000],
      [12000, 300],
      [300, 12000],
      [3024, 4032],
      [2576, 1932],
      [1, 1],
    ]) {
      const fit = fitForClaude(w, h);
      expect(fit.width).toBeLessThanOrEqual(w);
      expect(fit.height).toBeLessThanOrEqual(h);
      expect(fit.width).toBeGreaterThanOrEqual(1);
      expect(Math.max(fit.width, fit.height)).toBeLessThanOrEqual(MAX_IMAGE_SIDE);
      expect(Math.ceil(fit.width / IMAGE_PATCH) * Math.ceil(fit.height / IMAGE_PATCH)).toBeLessThanOrEqual(MAX_IMAGE_TOKENS);
    }
  });
});

describe("the photo sent", () => {
  it("is turned upright first, at the size Claude reads", async () => {
    useOwnKey();
    vi.mocked(findRotation).mockResolvedValue(90);
    vi.mocked(photoToCanvas).mockResolvedValue(canvas(4000, 3000));
    fetchMock.mockResolvedValue(respond(200, claudeAnswer([])));

    await readShelfWithAi(photo, events());

    expect(photoToCanvas).toHaveBeenCalledWith(photo, MAX_IMAGE_SIDE, 90);
    const sent = vi.mocked(canvasToJpeg).mock.calls[0][0];
    expect({ width: sent.width, height: sent.height }).toEqual(fitForClaude(4000, 3000));
  });

  it("is read as it is when the rotation cannot be found", async () => {
    useOwnKey();
    vi.mocked(findRotation).mockRejectedValue(new Error("no orientation"));
    fetchMock.mockResolvedValue(respond(200, claudeAnswer([])));

    await readShelfWithAi(photo, events());

    expect(photoToCanvas).toHaveBeenCalledWith(photo, MAX_IMAGE_SIDE, 0);
  });

  it("stops when the rotation is stopped", async () => {
    useOwnKey();
    vi.mocked(findRotation).mockRejectedValue(new DOMException("stop", "AbortError"));

    await expectAbort(readShelfWithAi(photo, events()));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("own key", () => {
  it("refuses to run without a key", async () => {
    updateAiSettings({ consent: true, enabled: true, source: "own", ownKey: "" });
    const error = await failure(readShelfWithAi(photo, events()));
    expect(error.code).toBe("no_key");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls Anthropic from the browser with the key in the header, and the photo as base64", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(respond(200, claudeAnswer([])));

    await readShelfWithAi(photo, events());

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(CLAUDE_URL);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "x-api-key": KEY,
      "anthropic-version": CLAUDE_VERSION,
      "anthropic-dangerous-direct-browser-access": "true",
      "content-type": "application/json",
    });
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.messages[0].content[0].source).toEqual({ type: "base64", media_type: "image/jpeg", data: JPEG_BASE64 });
  });

  it("uses the chosen model", async () => {
    useOwnKey("sonnet");
    fetchMock.mockResolvedValue(respond(200, claudeAnswer([])));

    await readShelfWithAi(photo, events());

    expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string).model).toBe("claude-sonnet-5-6");
  });

  it("tests a key with the free models list, the same headers", async () => {
    fetchMock.mockResolvedValue(respond(200, { data: [] }));

    await testOwnKey(`  ${KEY}  `);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/models?limit=1");
    expect(init.method).toBeUndefined();
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe(KEY);
    expect((init.headers as Record<string, string>)["anthropic-version"]).toBe(CLAUDE_VERSION);
  });
});

describe("shared key", () => {
  it("calls the library's function with the user's token, and always asks for haiku", async () => {
    updateAiSettings({ consent: true, enabled: true, source: "shared", model: "sonnet" });
    fetchMock.mockResolvedValue(respond(200, { books: [] }));

    await readShelfWithAi(photo, events());

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://hub.example/functions/v1/library-read-shelf");
    expect(init.headers).toEqual({ apikey: "anon-key", Authorization: "Bearer user-token", "content-type": "application/json" });
    expect(JSON.parse(init.body as string)).toEqual({ image: JPEG_BASE64, model: "haiku" });
  });

  it("needs a signed-in user", async () => {
    hub.accessToken.mockRejectedValue(new Error("Not signed in"));
    const error = await failure(readShelfWithAi(photo, events()));
    expect(error.code).toBe("no_access");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("error mapping", () => {
  it.each([
    [401, "bad_key"],
    [403, "bad_key"],
    [402, "no_credit"],
    [413, "too_long"],
    [429, "busy"],
    [529, "busy"],
    [500, "busy"],
    [400, "bad_answer"],
  ])("own key: HTTP %i is %s", async (status, code) => {
    useOwnKey();
    fetchMock.mockResolvedValue(respond(status, { type: "error", error: { type: "x", message: "nope" } }));
    expect((await failure(readShelfWithAi(photo, events()))).code).toBe(code);
  });

  it("own key: a 400 about the credit balance is no_credit", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(respond(400, { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low" } }));
    expect((await failure(readShelfWithAi(photo, events()))).code).toBe("no_credit");
  });

  it.each([
    [401, undefined, "no_access"],
    [403, undefined, "no_access"],
    [404, undefined, "not_configured"],
    [429, undefined, "quota"],
    [429, "busy", "busy"],
    [413, undefined, "too_long"],
    [500, undefined, "busy"],
    [400, "refused", "refused"],
    [503, "not-a-code", "busy"],
  ])("shared key: HTTP %i with body code %s is %s", async (status, code, expected) => {
    updateAiSettings({ consent: true, enabled: true, source: "shared" });
    fetchMock.mockResolvedValue(respond(status, code ? { error: code } : {}));
    expect((await failure(readShelfWithAi(photo, events()))).code).toBe(expected);
  });

  it("maps a refused, cut or unreadable answer", async () => {
    useOwnKey();
    fetchMock.mockResolvedValueOnce(respond(200, { stop_reason: "refusal", content: [] }));
    expect((await failure(readShelfWithAi(photo, events()))).code).toBe("refused");

    fetchMock.mockResolvedValueOnce(respond(200, { stop_reason: "max_tokens", content: [] }));
    expect((await failure(readShelfWithAi(photo, events()))).code).toBe("too_long");

    fetchMock.mockResolvedValueOnce(respond(200, { stop_reason: "end_turn", content: [{ type: "text", text: "not json" }] }));
    expect((await failure(readShelfWithAi(photo, events()))).code).toBe("bad_answer");
  });

  it("maps a shared answer without a list of books to bad_answer", async () => {
    updateAiSettings({ consent: true, enabled: true, source: "shared" });
    fetchMock.mockResolvedValue(respond(200, { nothing: true }));
    expect((await failure(readShelfWithAi(photo, events()))).code).toBe("bad_answer");
  });

  it("maps a connection failure to network", async () => {
    useOwnKey();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect((await failure(readShelfWithAi(photo, events()))).code).toBe("network");
  });

  it("never puts the key in an error", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(respond(401, { error: { message: `invalid x-api-key ${KEY}` } }));
    const error = await failure(readShelfWithAi(photo, events()));
    expect(error.message).not.toContain("SECRET");
    expect(JSON.stringify(error)).not.toContain("SECRET");

    fetchMock.mockRejectedValue(new TypeError(`failed for ${KEY}`));
    const test = await failure(testOwnKey(KEY));
    expect(test.code).toBe("network");
    expect(JSON.stringify(test)).not.toContain("SECRET");
  });

  it("testOwnKey throws the mapped error", async () => {
    fetchMock.mockResolvedValue(respond(401, {}));
    expect((await failure(testOwnKey("bad"))).code).toBe("bad_key");
  });
});

describe("timeout and stop", () => {
  // A request that only ends when its signal aborts, like a slow network.
  function hangingFetch() {
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        })
    );
  }

  it("gives up after 120 s with busy", async () => {
    useOwnKey();
    hangingFetch();
    const timers = vi.spyOn(globalThis, "setTimeout");

    const promise = failure(readShelfWithAi(photo, events()));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const timeout = timers.mock.calls.find(([, ms]) => ms === 120_000)?.[0] as () => void;
    timeout();

    expect((await promise).code).toBe("busy");
  });

  it("rejects with AbortError when the user stops, and reports nothing", async () => {
    useOwnKey();
    hangingFetch();
    const controller = new AbortController();
    const onSpines = vi.fn();
    const onRead = vi.fn();

    const promise = readShelfWithAi(photo, { signal: controller.signal, onSpines, onRead });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    controller.abort();

    await expectAbort(promise);
    expect(onSpines).not.toHaveBeenCalled();
    expect(onRead).not.toHaveBeenCalled();
  });

  it("stops reporting spines once the user stops", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(
      respond(200, claudeAnswer([{ title: "A", series: "", volume: null, author: "", publisher: "", box: null }]))
    );
    const controller = new AbortController();
    const onRead = vi.fn();
    const onSpines = vi.fn(() => controller.abort());

    await expectAbort(readShelfWithAi(photo, { signal: controller.signal, onSpines, onRead }));
    expect(onRead).not.toHaveBeenCalled();
  });
});

describe("the books read", () => {
  const sporting = {
    title: "Astérix",
    series: "Astérix",
    volume: 3,
    author: "Goscinny",
    publisher: "Hachette",
    box: [10, 10, 60, 400],
  };

  it("become spines: previews first, then one read per spine", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(
      respond(200, claudeAnswer([sporting, { title: "", series: "", volume: null, author: "", publisher: "", box: null }]))
    );
    const ev = events();

    await readShelfWithAi(photo, ev);

    expect(ev.onSpines).toHaveBeenCalledTimes(1);
    const [previews] = ev.onSpines.mock.calls[0] as [{ id: string; image?: string }[]];
    expect(previews).toHaveLength(1);
    expect(previews[0].id).toEqual(expect.any(String));
    expect(previews[0].image).toMatch(/^data:image\/jpeg;base64,/);

    expect(ev.onRead).toHaveBeenCalledTimes(1);
    expect(ev.onRead).toHaveBeenCalledWith(previews[0].id, [
      {
        title: "Astérix",
        series: "Astérix",
        volume: 3,
        author: "Goscinny",
        publisher: "Hachette",
        reliable: true,
        image: previews[0].image,
      },
    ]);
  });

  it("uses the series as the title when the title is empty, and drops empty volume and author", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(
      respond(200, claudeAnswer([{ title: "", series: "Naruto", volume: null, author: "", publisher: "", box: [1, 1, 20, 30] }]))
    );
    const ev = events();

    await readShelfWithAi(photo, ev);

    const spine = ev.onRead.mock.calls[0][1][0];
    expect(spine.title).toBe("Naruto");
    expect(spine.volume).toBeUndefined();
    expect(spine.author).toBeUndefined();
  });

  it("drops entries with no text and no box", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(
      respond(200, claudeAnswer([{ title: "", series: "", volume: null, author: "", publisher: "", box: null }]))
    );
    const ev = events();

    await readShelfWithAi(photo, ev);

    expect(ev.onSpines).toHaveBeenCalledWith([]);
    expect(ev.onRead).not.toHaveBeenCalled();
  });

  it("keeps a box with no text, as a spine to type in", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(
      respond(200, claudeAnswer([{ title: "", series: "", volume: null, author: "", publisher: "", box: [100, 10, 150, 200] }]))
    );
    const ev = events();

    await readShelfWithAi(photo, ev);

    expect(ev.onRead.mock.calls[0][1][0].title).toBe("");
    expect(ev.onRead.mock.calls[0][1][0].image).toMatch(/^data:image\/jpeg/);
  });

  it("cuts the spine turned so its long side is horizontal, as high as it is on the photo (52 px here)", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(respond(200, claudeAnswer([sporting])));

    await readShelfWithAi(photo, events());

    // The first canvas is the photo sent; the next one is the spine.
    const spineCanvas = vi.mocked(canvasToJpeg).mock.calls[1][0];
    expect(spineCanvas.height).toBe(52);
    expect(spineCanvas.width).toBeGreaterThan(spineCanvas.height);
    expect(spineCanvas.width).toBeLessThanOrEqual(900);
    expect(drawCtx.rotate).toHaveBeenCalledWith(-Math.PI / 2);
  });

  it("does not turn a horizontal spine", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(respond(200, claudeAnswer([{ ...sporting, box: [10, 10, 400, 60] }])));

    await readShelfWithAi(photo, events());

    expect(drawCtx.rotate).not.toHaveBeenCalled();
  });

  it("has no image when the box is outside the photo or too small", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(
      respond(
        200,
        claudeAnswer([
          { ...sporting, box: [10, 10, 9000, 400] },
          { ...sporting, box: [0, 0, 5, 5] },
        ])
      )
    );
    const ev = events();

    await readShelfWithAi(photo, ev);

    expect(ev.onRead.mock.calls.map(([, spines]) => spines[0].image)).toEqual([undefined, undefined]);
    // Only the photo sent was encoded: no spine preview.
    expect(canvasToJpeg).toHaveBeenCalledTimes(1);
  });

  it("drops a book whose volume is not a plausible number", async () => {
    useOwnKey();
    fetchMock.mockResolvedValue(respond(200, claudeAnswer([{ ...sporting, volume: 12000 }])));
    const ev = events();

    await readShelfWithAi(photo, ev);

    expect(ev.onRead.mock.calls[0][1][0].volume).toBeUndefined();
  });
});
