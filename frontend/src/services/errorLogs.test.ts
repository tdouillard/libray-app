const mocks = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(message: string, public status = 0) {
      super(message);
      this.name = "ApiError";
    }
  }
  return {
    ApiError,
    hub: { user: null as null | { id: string } },
    rest: vi.fn<(path: string, init: { body: Record<string, any> }) => Promise<unknown>>(),
    session: { changed: () => {} },
  };
});
vi.mock("./hub", () => ({
  ApiError: mocks.ApiError,
  hub: mocks.hub,
  rest: mocks.rest,
  onSessionChange: (listener: () => void) => {
    mocks.session.changed = listener;
  },
}));

type Module = typeof import("./errorLogs");
let logs: Module;

const bodies = () => mocks.rest.mock.calls.map(([, init]) => init.body);
const waiting = () => JSON.parse(window.localStorage.getItem(logs.QUEUE_KEY) ?? "[]") as unknown[];

beforeEach(async () => {
  window.localStorage.clear();
  mocks.hub.user = { id: "u1" };
  mocks.rest.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "info").mockImplementation(() => {});
  // Fresh counters: an error is only sent twice per page load.
  vi.resetModules();
  logs = await import("./errorLogs");
});
afterEach(() => vi.restoreAllMocks());

describe("logError", () => {
  it("sends the error with its stack, the last steps and what the browser has", async () => {
    const { noteStep } = await import("./breadcrumbs");
    noteStep("photo.decode");
    logs.logError("shelf-photo", Object.assign(new TypeError("Type error"), { workerStep: "detect" }), { engine: "tesseract" });
    await vi.waitFor(() => expect(waiting()).toEqual([]));

    expect(mocks.rest.mock.calls[0][0]).toBe("/error_logs");
    const [body] = bodies();
    expect(body).toMatchObject({ source: "shelf-photo", name: "TypeError", message: "Type error", context: { engine: "tesseract", workerStep: "detect" } });
    expect(body.stack).toContain("TypeError");
    expect(body.context.steps).toEqual([{ step: "photo.decode", at: expect.any(Number) }]);
    expect(body.context.browser.has).toHaveProperty("OffscreenCanvas");
  });

  it("ignores a scan the user stopped, and the same error after two times", async () => {
    // Both in the same millisecond: two equal entries, and each one is sent.
    vi.spyOn(Date.prototype, "toISOString").mockReturnValue("2026-12-26T08:00:00.000Z");
    vi.spyOn(performance, "now").mockReturnValue(1);
    logs.logError("shelf-photo", new DOMException("stopped", "AbortError"));
    const error = new Error("again");
    for (let i = 0; i < 5; i += 1) logs.logError("window", error);
    await vi.waitFor(() => expect(waiting()).toEqual([]));
    expect(mocks.rest).toHaveBeenCalledTimes(2);
  });

  it("keeps an error until somebody signs in", async () => {
    mocks.hub.user = null;
    logs.startErrorLogs();
    logs.logError("window", new Error("early"));
    expect(mocks.rest).not.toHaveBeenCalled();
    expect(waiting()).toHaveLength(1);

    mocks.hub.user = { id: "u1" };
    mocks.session.changed();
    await vi.waitFor(() => expect(waiting()).toEqual([]));
    expect(bodies()[0].message).toBe("early");
  });

  it("keeps an error while offline, and drops one the database refuses", async () => {
    mocks.rest.mockRejectedValueOnce(new mocks.ApiError("offline", 0));
    logs.logError("window", new Error("one"));
    await vi.waitFor(() => expect(console.info).toHaveBeenCalled());
    expect(waiting()).toHaveLength(1);

    mocks.rest.mockRejectedValueOnce(new mocks.ApiError("refused", 400));
    await logs.sendWaitingErrors();
    expect(waiting()).toEqual([]);
  });

  it("does not send the error of one user under the name of another", async () => {
    mocks.rest.mockRejectedValueOnce(new mocks.ApiError("offline", 0));
    logs.logError("window", new Error("of u1"));
    await vi.waitFor(() => expect(console.info).toHaveBeenCalled());
    mocks.rest.mockClear();

    mocks.hub.user = { id: "u2" };
    await logs.sendWaitingErrors();
    expect(mocks.rest).not.toHaveBeenCalled();
    expect(waiting()).toEqual([]);
  });
});

describe("scrub", () => {
  it("takes out keys, tokens, emails, embedded files and URL queries", () => {
    const text = logs.scrub(
      "sk-ant-api03-SECRET eyJSECRET.SECRET.SECRET secret@example.com data:image/png;base64,SECRET https://catalogue.bnf.fr/api/SRU?query=SECRET at https://x.fr/a.js:1:2"
    );
    expect(text).not.toMatch(/secret/i);
    expect(text).toContain("https://catalogue.bnf.fr/api/SRU?…");
    expect(text).toContain("https://x.fr/a.js:1:2");
  });
});
