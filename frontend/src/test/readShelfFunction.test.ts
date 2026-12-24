import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { handle, type Env } from "../../../supabase/functions/library-read-shelf/handler.ts";

// The function's handler, run with a fake fetch: no network, no Supabase, no Anthropic.

// The handler logs its failures with console.warn. The spy keeps the test output quiet and lets a test read the logs.
let warn: MockInstance<(...data: unknown[]) => void>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
});

const FUNCTION_URL = "https://abc.supabase.co/functions/v1/library-read-shelf";
const SUPABASE_URL = "https://abc.supabase.co";
const CLAIM_URL = `${SUPABASE_URL}/rest/v1/rpc/claim_ai_photo`;
const CLAUDE_URL = "https://api.anthropic.com/v1/messages";
const ENV: Env = { supabaseUrl: SUPABASE_URL, anthropicKey: "sk-ant-test-SECRET-KEY" };
const ORIGIN = "https://library.tdouillard.fr";
const TOKEN = "caller-user-jwt";
const APIKEY = "publishable-key";
// The start of a JPEG file, in base64.
const IMAGE = "/9j/4AAQSkZJRg==";

const CLAUDE_BOOKS = {
  books: [
    { title: "Astérix le Gaulois", series: "Astérix", volume: 1, author: "Goscinny", publisher: "Hachette", box: [10, 20, 50, 200] },
  ],
};
const CLAUDE_OK = {
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(CLAUDE_BOOKS) }],
};

type Reply = Response | (() => Response | Promise<Response>);

interface Call {
  url: string;
  init: RequestInit;
}

/** Fake fetch. Answers the claim and the Claude calls with the given replies; records every call. */
function fakeFetch(replies: { claim?: Reply; claude?: Reply } = {}) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    const reply = url === CLAIM_URL ? replies.claim ?? claimOk(9) : replies.claude ?? claudeOk();
    return typeof reply === "function" ? reply() : reply.clone();
  }) as typeof fetch;
  return { fetcher, calls };
}

const claimOk = (left: number) => new Response(JSON.stringify(left), { status: 200 });
const claudeOk = () => new Response(JSON.stringify(CLAUDE_OK), { status: 200 });
const raised = (message: string, status = 400) =>
  new Response(JSON.stringify({ code: "P0001", message }), { status, headers: { "content-type": "application/json" } });
const text = (body: string, status: number) => new Response(body, { status });

function request(
  body: unknown,
  options: { headers?: Record<string, string | undefined>; origin?: string | null; method?: string } = {},
): Request {
  const headers: Record<string, string> = {
    authorization: `Bearer ${TOKEN}`,
    apikey: APIKEY,
    "content-type": "application/json",
  };
  if (options.origin !== null) headers.origin = options.origin ?? ORIGIN;
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (value === undefined) delete headers[name];
    else headers[name] = value;
  }
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Request(FUNCTION_URL, {
    method: options.method ?? "POST",
    headers,
    body: options.method === "GET" ? undefined : payload,
  });
}

const goodBody = { image: IMAGE };

async function run(req: Request, env: Env = ENV, replies?: Parameters<typeof fakeFetch>[0]) {
  const fake = fakeFetch(replies);
  const response = await handle(req, env, fake.fetcher);
  const body = await response.text();
  return { response, body, calls: fake.calls, json: body ? JSON.parse(body) : null };
}

describe("library-read-shelf: CORS", () => {
  it("answers a preflight from the library origin with the allowed headers and methods", async () => {
    const { response, calls } = await run(request(null, { method: "OPTIONS" }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("access-control-allow-headers")).toBe("authorization, apikey, content-type");
    expect(response.headers.get("access-control-allow-methods")).toBe("POST");
    expect(response.headers.get("vary")).toBe("Origin");
    expect(calls).toHaveLength(0);
  });

  it.each(["http://localhost:5173", "http://localhost:4001", "http://localhost"])("echoes the local origin %s", async (origin) => {
    const { response } = await run(request(goodBody, { origin }));
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
  });

  it.each(["https://evil.example", "http://localhost.evil.example", "https://localhost:5173", "http://library.tdouillard.fr"])(
    "does not allow the origin %s",
    async (origin) => {
      const { response } = await run(request(goodBody, { origin }));
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(response.headers.get("vary")).toBe("Origin");
    },
  );

  it("sends no CORS origin when the request has no Origin header", async () => {
    const { response } = await run(request(goodBody, { origin: null }));
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers every JSON error with CORS headers and no-store", async () => {
    const { response } = await run(request(goodBody, { headers: { apikey: undefined } }));
    expect(response.status).toBe(401);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("refuses other methods with 405", async () => {
    const { response, json, calls } = await run(new Request(FUNCTION_URL, { method: "GET", headers: { origin: ORIGIN } }));
    expect(response.status).toBe(405);
    expect(json).toEqual({ error: "method_not_allowed" });
    expect(response.headers.get("allow")).toBe("POST");
    expect(calls).toHaveLength(0);
  });
});

describe("library-read-shelf: rejections", () => {
  it("returns 503 not_configured without calling anything when the Anthropic key is missing", async () => {
    const { response, json, calls } = await run(request(goodBody), { ...ENV, anthropicKey: "" });
    expect(response.status).toBe(503);
    expect(json).toEqual({ error: "not_configured" });
    expect(calls).toHaveLength(0);
  });

  it("returns 503 not_configured when the Supabase URL is missing", async () => {
    const { response, json } = await run(request(goodBody), { ...ENV, supabaseUrl: "" });
    expect(response.status).toBe(503);
    expect(json).toEqual({ error: "not_configured" });
  });

  it.each([
    ["no Authorization header", { authorization: undefined }],
    ["no apikey header", { apikey: undefined }],
    ["a Basic Authorization header", { authorization: "Basic abc" }],
    ["a bearer header with no token", { authorization: "Bearer " }],
  ])("returns 401 no_access for %s", async (_label, headers) => {
    const { response, json, calls } = await run(request(goodBody, { headers }));
    expect(response.status).toBe(401);
    expect(json).toEqual({ error: "no_access" });
    expect(calls).toHaveLength(0);
  });

  it("returns 413 too_long when content-length is over 8 MB, without reading the body", async () => {
    const { response, json, calls } = await run(
      request(goodBody, { headers: { "content-length": String(8 * 1024 * 1024 + 1) } }),
    );
    expect(response.status).toBe(413);
    expect(json).toEqual({ error: "too_long" });
    expect(calls).toHaveLength(0);
  });

  it("returns 413 too_long when the actual body is over 8 MB", async () => {
    const big = JSON.stringify({ image: IMAGE, padding: "a".repeat(8 * 1024 * 1024) });
    const { response, json, calls } = await run(request(big));
    expect(response.status).toBe(413);
    expect(json).toEqual({ error: "too_long" });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["not JSON", "{image"],
    ["an empty body", ""],
    ["a JSON array", [IMAGE]],
    ["no image field", { photo: IMAGE }],
    ["an image that is not a string", { image: 42 }],
    ["a PNG", { image: "iVBORw0KGgo=" }],
    ["a data: URL", { image: `data:image/jpeg;base64,${IMAGE}` }],
    ["a string with a space", { image: "/9j/4AAQ SkZJRg==" }],
    ["a length that is not a multiple of 4", { image: "/9j/4AAQSkZJRg=" }],
  ])("returns 400 bad_request for %s, and does not take a photo from the quota", async (_label, body) => {
    const { response, json, calls } = await run(request(body));
    expect(response.status).toBe(400);
    expect(json).toEqual({ error: "bad_request" });
    expect(calls).toHaveLength(0);
  });
});

describe("library-read-shelf: quota and Claude", () => {
  it("takes the quota before calling Claude, and returns the books and the photos left", async () => {
    const { response, json, calls } = await run(request(goodBody), ENV, { claim: claimOk(7) });
    expect(response.status).toBe(200);
    expect(json).toEqual({ books: expect.any(Array), left: 7 });
    expect(json.books[0]).toMatchObject({ title: "Astérix le Gaulois", volume: 1, box: [10, 20, 50, 200] });
    expect(calls.map((c) => c.url)).toEqual([CLAIM_URL, CLAUDE_URL]);
  });

  it("forwards the caller's own headers to the quota call, with the library schema", async () => {
    const { calls } = await run(request(goodBody));
    const headers = new Headers(calls[0].init.headers);
    expect(calls[0].init.method).toBe("POST");
    expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers.get("apikey")).toBe(APIKEY);
    expect(headers.get("content-profile")).toBe("library");
    expect(calls[0].init.body).toBe("{}");
  });

  it("never sends the Anthropic key to Supabase, and never returns it", async () => {
    const ok = await run(request(goodBody));
    const failed = await run(request(goodBody), ENV, { claude: text("{}", 500) });
    const supabaseCall = JSON.stringify(ok.calls[0].init.headers);
    expect(supabaseCall).not.toContain(ENV.anthropicKey);
    expect(ok.calls[0].url).toBe(CLAIM_URL);
    expect(ok.body).not.toContain(ENV.anthropicKey);
    expect(failed.body).not.toContain(ENV.anthropicKey);
  });

  it("sends the key, the version and the photo to Claude, with the model forced to haiku", async () => {
    const { calls } = await run(request({ image: IMAGE, model: "claude-opus-5-6" }));
    const claude = calls[1];
    const headers = new Headers(claude.init.headers);
    expect(headers.get("x-api-key")).toBe(ENV.anthropicKey);
    expect(headers.get("anthropic-version")).toBe("2026-10-21");
    const sent = JSON.parse(String(claude.init.body));
    expect(sent.model).toBe("claude-haiku-5-5");
    expect(sent.messages[0].content[0].source).toEqual({ type: "base64", media_type: "image/jpeg", data: IMAGE });
    expect(claude.init.signal).toBeDefined();
  });

  it("returns 403 no_access and does not call Claude when the caller has no library access", async () => {
    const { response, json, calls } = await run(request(goodBody), ENV, { claim: raised("no_access") });
    expect(response.status).toBe(403);
    expect(json).toEqual({ error: "no_access" });
    expect(calls).toHaveLength(1);
  });

  it.each([401, 403])("maps a %i from PostgREST to 403 no_access", async (status) => {
    const { response, json, calls } = await run(request(goodBody), ENV, {
      claim: text(JSON.stringify({ code: "PGRST301", message: "JWT expired" }), status),
    });
    expect(response.status).toBe(403);
    expect(json).toEqual({ error: "no_access" });
    expect(calls).toHaveLength(1);
  });

  it("returns 429 quota and does not call Claude when the daily limit is reached", async () => {
    const { response, json, calls } = await run(request(goodBody), ENV, { claim: raised("quota") });
    expect(response.status).toBe(429);
    expect(json).toEqual({ error: "quota" });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["a 500 without a known message", () => text("oops", 500)],
    ["a 503 from the database", () => text("", 503)],
    ["a database error with another message", () => raised("something else", 400)],
    ["a non-numeric answer", () => new Response(JSON.stringify({ left: 3 }), { status: 200 })],
    ["a network failure", () => Promise.reject(new TypeError("fetch failed"))],
  ])("returns 503 busy and does not call Claude for %s", async (_label, claim) => {
    const { response, json, calls } = await run(request(goodBody), ENV, { claim: claim as Reply });
    expect(response.status).toBe(503);
    expect(json).toEqual({ error: "busy" });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["401 from Anthropic", 503, "not_configured", () => text("{}", 401)],
    ["403 from Anthropic", 503, "not_configured", () => text("{}", 403)],
    ["402", 503, "no_credit", () => text("{}", 402)],
    [
      "a 400 about the credit balance",
      503,
      "no_credit",
      () => text(JSON.stringify({ error: { message: "Your credit balance is too low to access the API." } }), 400),
    ],
    ["a 400 about something else", 503, "busy", () => text("{}", 400)],
    ["429", 503, "busy", () => text("{}", 429)],
    ["529", 503, "busy", () => text("{}", 529)],
    ["500", 503, "busy", () => text("{}", 500)],
    ["a timeout", 503, "busy", () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
  ])("maps %s to %i %s", async (_label, status, error, claude) => {
    const { response, json } = await run(request(goodBody), ENV, { claude: claude as Reply });
    expect(response.status).toBe(status);
    expect(json).toEqual({ error });
  });

  it("does not put the Anthropic error text in the answer", async () => {
    const { body } = await run(request(goodBody), ENV, {
      claude: text(JSON.stringify({ error: { message: "credit balance secret-detail" } }), 400),
    });
    expect(body).not.toContain("secret-detail");
  });

  it.each([
    ["a refusal", 502, "refused", { stop_reason: "refusal", content: [] }],
    ["a cut answer", 502, "too_long", { stop_reason: "max_tokens", content: [{ type: "text", text: "{" }] }],
    ["a text that is not JSON", 502, "bad_answer", { stop_reason: "end_turn", content: [{ type: "text", text: "sorry" }] }],
    ["no text block", 502, "bad_answer", { stop_reason: "end_turn", content: [] }],
  ])("maps %s to %i %s", async (_label, status, error, answer) => {
    const { response, json } = await run(request(goodBody), ENV, { claude: () => new Response(JSON.stringify(answer), { status: 200 }) });
    expect(response.status).toBe(status);
    expect(json).toEqual({ error });
  });

  it("logs only the status or the error type, never the secrets, the photo or the books", async () => {
    await run(request(goodBody), ENV, { claude: text("{}", 500) });
    await run(request(goodBody), ENV, { claim: raised("quota") });
    await run(request(goodBody), ENV);
    const logged = warn.mock.calls.map((args) => args.map(String).join(" ")).join("\n");
    expect(logged).toContain("claude: 500");
    expect(logged).not.toContain(ENV.anthropicKey);
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain(IMAGE);
    expect(logged).not.toContain("Astérix");
  });

  it("returns the cleaned books only (no extra fields from Claude)", async () => {
    const answer = {
      stop_reason: "end_turn",
      content: [
        {
          type: "text",
          text: JSON.stringify({ books: [{ title: "  Titre  ", series: "", volume: 2000, author: "A", publisher: "P", box: [1, 1, 0, 5], extra: "x" }] }),
        },
      ],
    };
    const { json } = await run(request(goodBody), ENV, { claude: () => new Response(JSON.stringify(answer), { status: 200 }) });
    expect(json.books).toEqual([{ title: "Titre", series: "", volume: null, author: "A", publisher: "P", box: null }]);
  });

  it("answers with 503 busy when something unexpected throws", async () => {
    const { response, json } = await run(request(goodBody), ENV, {
      claim: () => {
        throw new Error("boom");
      },
    });
    expect(response.status).toBe(503);
    expect(json).toEqual({ error: "busy" });
  });
});
