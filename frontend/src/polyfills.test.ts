import { randomUuid } from "./polyfills";

describe("polyfills", () => {
  it("makes a version 4 UUID, another one each time", () => {
    const ids = Array.from({ length: 50 }, randomUuid);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(50);
  });

  it("gives Object.hasOwn to a browser without it", async () => {
    const native = Object.getOwnPropertyDescriptor(Object, "hasOwn")!;
    delete (Object as { hasOwn?: unknown }).hasOwn;
    try {
      vi.resetModules();
      await import("./polyfills");
      expect([Object.hasOwn({ a: 1 }, "a"), Object.hasOwn({}, "toString")]).toEqual([true, false]);
    } finally {
      Object.defineProperty(Object, "hasOwn", native);
    }
  });

  it("gives crypto.randomUUID to a browser without it", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    try {
      vi.resetModules();
      await import("./polyfills");
      expect(crypto.randomUUID()).toHaveLength(36);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
