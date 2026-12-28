import type { SourceDefinition } from "./types";

const rest = vi.hoisted(() => vi.fn<(path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>>());
const db = vi.hoisted(() => ({ existing: [] as { id: string }[], failRpc: false }));
vi.mock("../hub", () => ({ rest }));

import { deleteSource, forgetKey, newSourceId, saveSource, SourceSavedWithoutKeyError, switchSource } from "./admin";

const definition: SourceDefinition = {
  transport: "server",
  format: "json",
  headers: { "X-Key": "{key}" },
  operations: { isbn: { method: "GET", url: "https://demo.example/isbn/{query}", items: "", fields: { title: "title" } } },
};

const calls = (method: string) => rest.mock.calls.filter(([, init]) => (init?.method ?? "GET") === method);
const upsertBody = () => calls("POST").find(([path]) => path === "/sources")![1]!.body as Record<string, unknown>;
const rpcCalls = () => calls("POST").filter(([path]) => path === "/rpc/set_source_key");

beforeEach(() => {
  db.existing = [];
  db.failRpc = false;
  rest.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith("/sources?select=id")) return db.existing;
    if (path.startsWith("/sources?select=*")) return [];
    if (path === "/rpc/set_source_key" && db.failRpc) throw new Error("bad_source");
    return undefined;
  });
});

describe("switchSource", () => {
  it("upserts only the id, the name and the switch, then reads the rows again", async () => {
    await switchSource({ id: "bnf", name: "BnF" }, false);

    const [path, init] = calls("POST")[0];
    expect(path).toBe("/sources");
    expect(init).toMatchObject({ headers: { Prefer: "resolution=merge-duplicates,return=minimal" } });
    expect(upsertBody()).toEqual({ id: "bnf", name: "BnF", enabled: false });
    expect(rest).toHaveBeenLastCalledWith("/sources?select=*&order=created_at,id");
  });

  it("reads the rows again when the change fails, then rejects", async () => {
    rest.mockRejectedValueOnce(new Error("no_access"));
    await expect(switchSource({ id: "bnf", name: "BnF" }, true)).rejects.toThrow("no_access");
    expect(rest).toHaveBeenLastCalledWith("/sources?select=*&order=created_at,id");
  });
});

describe("saveSource", () => {
  const row = { id: "demo", name: "Demo", enabled: true, definition, daily_limit: 100, cache_days: 3 };

  it("saves the definition without any key when none is typed", async () => {
    await saveSource(row);
    expect(upsertBody()).toEqual(row);
    expect(rpcCalls()).toHaveLength(0);
  });

  it("stores a typed key apart: never in the definition or in the saved row", async () => {
    db.existing = [{ id: "demo" }];
    await saveSource(row, "s3cret-key");

    expect(JSON.stringify(upsertBody())).not.toContain("s3cret-key");
    expect(rpcCalls()[0][1]!.body).toEqual({ source_id: "demo", secret: "s3cret-key" });
  });

  it("keeps the stored key when the key is left empty", async () => {
    db.existing = [{ id: "demo" }];
    await saveSource(row, "");
    expect(rpcCalls()).toHaveLength(0);
  });

  it("says that a new source was saved without its key when the key fails", async () => {
    db.failRpc = true;
    const saved = saveSource(row, "s3cret-key");
    await expect(saved).rejects.toBeInstanceOf(SourceSavedWithoutKeyError);
    expect(upsertBody()).toMatchObject({ id: "demo" });
    expect(rest).toHaveBeenLastCalledWith("/sources?select=*&order=created_at,id");
  });

  it("rethrows the key error of an existing source as it is", async () => {
    db.existing = [{ id: "demo" }];
    db.failRpc = true;
    await expect(saveSource(row, "s3cret-key")).rejects.toThrow("bad_source");
    await expect(saveSource(row, "s3cret-key")).rejects.not.toBeInstanceOf(SourceSavedWithoutKeyError);
  });
});

describe("forgetKey and deleteSource", () => {
  it("forgets the key by storing no secret", async () => {
    await forgetKey("demo");
    expect(rpcCalls()[0][1]!.body).toEqual({ source_id: "demo", secret: null });
  });

  it("deletes the added source by its id", async () => {
    await deleteSource("ma source");
    expect(rest).toHaveBeenCalledWith("/sources?id=eq.ma%20source", { method: "DELETE" });
    expect(rest).toHaveBeenLastCalledWith("/sources?select=*&order=created_at,id");
  });
});

describe("newSourceId", () => {
  it("makes a slug of letters, digits and dashes", () => {
    expect(newSourceId("Bibliothèque de Lyon (BML)", [])).toBe("bibliotheque-de-lyon-bml");
    expect(newSourceId("  ¡¡  ", [])).toBe("source");
  });

  it("is at most 40 characters and does not end with a dash", () => {
    const id = newSourceId("a".repeat(35) + " bcdef ghij", []);
    expect(id.length).toBeLessThanOrEqual(40);
    expect(id).not.toMatch(/-$/);
  });

  it("is unique among the taken ids, even after truncation", () => {
    expect(newSourceId("Ma source", ["ma-source"])).toBe("ma-source-2");
    expect(newSourceId("Ma source", ["ma-source", "ma-source-2"])).toBe("ma-source-3");
    const long = "x".repeat(60);
    const first = newSourceId(long, []);
    const second = newSourceId(long, [first]);
    expect(second).not.toBe(first);
    expect(second.length).toBeLessThanOrEqual(40);
  });

  it("is never the id of a built-in source", () => {
    expect(newSourceId("BnF", [])).toBe("bnf-2");
    expect(newSourceId("Wikidata", [])).toBe("wikidata-2");
  });
});
