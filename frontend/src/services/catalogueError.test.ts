import { describe, expect, it } from "vitest";
import { CatalogueError, retryAfterMs, waitOf } from "./catalogueError";

describe("a refusal to wait", () => {
  it("is a 429 or a 503: the catalogue asks to wait, and the request is asked again", () => {
    expect(waitOf(new CatalogueError("HTTP 429", 429))).toEqual({ retryAfterMs: undefined });
    expect(waitOf(new CatalogueError("HTTP 503", 503, false, 4000))).toEqual({ retryAfterMs: 4000 });
  });

  it("is not a timeout, a network error, another failure or a plain error", () => {
    expect(waitOf(new CatalogueError("timeout", undefined, true))).toBeUndefined();
    expect(waitOf(new CatalogueError("network"))).toBeUndefined();
    expect(waitOf(new CatalogueError("HTTP 500", 500))).toBeUndefined();
    expect(waitOf(new CatalogueError("HTTP 404", 404))).toBeUndefined();
    expect(waitOf(new Error("boom"))).toBeUndefined();
  });
});

describe("the Retry-After header", () => {
  it("is a number of seconds, or a date; missing or unreadable, it gives nothing", () => {
    expect(retryAfterMs("12")).toBe(12000);
    expect(retryAfterMs("0")).toBe(0);
    expect(retryAfterMs(null)).toBeUndefined();
    expect(retryAfterMs("soon")).toBeUndefined();
    const now = Date.parse("2026-12-28T10:00:00Z");
    expect(retryAfterMs("Mon, 28 Dec 2026 10:00:20 GMT", now)).toBe(20000);
    expect(retryAfterMs("Mon, 28 Dec 2026 09:00:00 GMT", now)).toBe(0);
  });
});
