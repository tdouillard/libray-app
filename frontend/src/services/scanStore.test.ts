import "fake-indexeddb/auto";
import { STORE_MAX_AGE_MS, type ScanPhoto } from "./scanStore";

// Each test loads the module again, against an emptied database: no row leaks from one test to the next.
let store: typeof import("./scanStore");

const NOW = Date.UTC(2026, 11, 28);
const TOO_OLD = NOW - STORE_MAX_AGE_MS - 1000;

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase("library.scan");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function photo(id: string, lot: number, n: number, addedAt = NOW): ScanPhoto {
  return { id, lot, n, name: `${id}.jpg`, kind: "Book", status: "pending", addedAt };
}

function blob(bytes: number[]): Blob {
  return new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
}

// FileReader, not Blob.arrayBuffer: the test must not depend on the code under test or on the jsdom realm.
function bytesOf(file: Blob): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Array.from(new Uint8Array(reader.result as ArrayBuffer)));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

beforeEach(async () => {
  vi.resetModules();
  await deleteDatabase();
  store = await import("./scanStore");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("scanStore: photos", () => {
  it("keeps a photo and gives back its file with the same bytes", async () => {
    const p = photo("p1", 1, 1);

    expect(await store.savePhoto("alice", p, blob([1, 2, 3, 250]))).toBe(true);

    const file = await store.readPhotoFile("p1");
    expect(file).toBeInstanceOf(File);
    expect(file?.name).toBe("p1.jpg");
    expect(file?.type).toBe("image/jpeg");
    expect(await bytesOf(file as Blob)).toEqual([1, 2, 3, 250]);
  });

  it("returns null for the file of a photo that is not kept", async () => {
    expect(await store.readPhotoFile("missing")).toBeNull();
  });

  it("lists by lot then number, without the owner or the bytes", async () => {
    await store.savePhoto("alice", photo("b21", 2, 1), blob([1]));
    await store.savePhoto("alice", photo("a12", 1, 2), blob([1]));
    await store.savePhoto("alice", photo("a11", 1, 1), blob([1]));

    const list = await store.listPhotos("alice", NOW);

    expect(list.map((p) => p.id)).toEqual(["a11", "a12", "b21"]);
    expect(list[0]).toEqual(photo("a11", 1, 1));
    expect(Object.keys(list[0])).not.toContain("owner");
    expect(Object.keys(list[0])).not.toContain("bytes");
  });

  it("keeps the photos of no account under null", async () => {
    await store.savePhoto(null, photo("anon", 1, 1), blob([7]));

    const list = await store.listPhotos(null, NOW);

    expect(list).toEqual([photo("anon", 1, 1)]);
    expect(await bytesOf((await store.readPhotoFile("anon")) as Blob)).toEqual([7]);
  });

  it("updates the status and the thumb of a photo", async () => {
    await store.savePhoto("alice", photo("p1", 1, 1), blob([1]));

    await store.updatePhoto("p1", { status: "done", thumb: "data:image/jpeg;base64,AA" });

    const [updated] = await store.listPhotos("alice", NOW);
    expect(updated.status).toBe("done");
    expect(updated.thumb).toBe("data:image/jpeg;base64,AA");
  });

  it("deletes a photo and its file", async () => {
    await store.savePhoto("alice", photo("p1", 1, 1), blob([1]));
    await store.savePhoto("alice", photo("p2", 1, 2), blob([2]));

    await store.deletePhotos(["p1"]);

    expect((await store.listPhotos("alice", NOW)).map((p) => p.id)).toEqual(["p2"]);
    expect(await store.readPhotoFile("p1")).toBeNull();
  });

  it("does not lose an update asked right after the save, nor a delete", async () => {
    const saved = store.savePhoto("alice", photo("p1", 1, 1), blob([1, 2]));
    const updated = store.updatePhoto("p1", { status: "done" });
    await Promise.all([saved, updated]);

    expect((await store.listPhotos("alice", NOW))[0].status).toBe("done");

    void store.savePhoto("alice", photo("p2", 1, 2), blob([3]));
    void store.deletePhotos(["p2"]);
    await store.deletePhotos([]);

    expect((await store.listPhotos("alice", NOW)).map((p) => p.id)).toEqual(["p1"]);
  });

  it("keeps all the photos of a batch saved at once", async () => {
    const saves = Array.from({ length: 35 }, (_, i) => store.savePhoto("alice", photo(`p${i}`, 1, i + 1), blob([i])));

    expect(await Promise.all(saves)).toEqual(Array(35).fill(true));
    expect(await store.listPhotos("alice", NOW)).toHaveLength(35);
  });

  it("deletes the photos of another account and the ones that are too old, with their files", async () => {
    await store.savePhoto("bob", photo("bob1", 1, 1), blob([1]));
    await store.savePhoto("alice", photo("old", 1, 1, TOO_OLD), blob([2]));
    await store.savePhoto("alice", photo("fresh", 1, 2), blob([3]));

    const list = await store.listPhotos("alice", NOW);

    expect(list.map((p) => p.id)).toEqual(["fresh"]);
    expect(await store.readPhotoFile("bob1")).toBeNull();
    expect(await store.readPhotoFile("old")).toBeNull();
    expect(await bytesOf((await store.readPhotoFile("fresh")) as Blob)).toEqual([3]);
  });
});

describe("scanStore: spines", () => {
  it("keeps spine pictures and gives back the ids kept", async () => {
    expect(await store.saveSpines("alice", [{ id: "s1", image: "data:1" }, { id: "s2", image: "data:2" }], NOW)).toEqual([
      "s1",
      "s2",
    ]);

    expect(await store.readSpines("alice", NOW)).toEqual(
      new Map([
        ["s1", "data:1"],
        ["s2", "data:2"],
      ]),
    );
  });

  it("deletes spine pictures", async () => {
    await store.saveSpines("alice", [{ id: "s1", image: "data:1" }, { id: "s2", image: "data:2" }], NOW);

    await store.deleteSpines(["s1"]);

    expect(await store.readSpines("alice", NOW)).toEqual(new Map([["s2", "data:2"]]));
  });

  it("deletes the spine pictures of another account and the ones that are too old", async () => {
    await store.saveSpines("bob", [{ id: "b1", image: "data:b" }], NOW);
    await store.saveSpines("alice", [{ id: "old", image: "data:old" }], TOO_OLD);
    await store.saveSpines("alice", [{ id: "fresh", image: "data:fresh" }], NOW);

    expect(await store.readSpines("alice", NOW)).toEqual(new Map([["fresh", "data:fresh"]]));
    expect(await store.readSpines("bob", NOW)).toEqual(new Map());
  });
});

describe("scanStore: without IndexedDB", () => {
  it("answers the 'not kept' value of each function", async () => {
    vi.stubGlobal("indexedDB", undefined);

    expect(store.storeAvailable()).toBe(false);
    expect(await store.savePhoto("alice", photo("p1", 1, 1), blob([1]))).toBe(false);
    await expect(store.updatePhoto("p1", { status: "done" })).resolves.toBeUndefined();
    expect(await store.listPhotos("alice", NOW)).toEqual([]);
    expect(await store.readPhotoFile("p1")).toBeNull();
    await expect(store.deletePhotos(["p1"])).resolves.toBeUndefined();
    expect(await store.saveSpines("alice", [{ id: "s1", image: "data:1" }], NOW)).toEqual([]);
    expect(await store.readSpines("alice", NOW)).toEqual(new Map());
    await expect(store.deleteSpines(["s1"])).resolves.toBeUndefined();
  });

  it("does not remember the missing IndexedDB: the next call opens the database", async () => {
    vi.stubGlobal("indexedDB", undefined);
    expect(await store.savePhoto("alice", photo("p1", 1, 1), blob([1]))).toBe(false);

    vi.unstubAllGlobals();

    expect(await store.savePhoto("alice", photo("p1", 1, 1), blob([1]))).toBe(true);
  });
});

describe("scanStore: failed writes", () => {
  it("returns false for a write that fails, and the next write works", async () => {
    // A function cannot be stored (DataCloneError): the write fails and the transaction is rolled back.
    const broken = { ...photo("x", 1, 1), thumb: (() => "nope") as unknown as string };

    expect(await store.savePhoto("alice", broken, blob([1]))).toBe(false);
    expect(await store.listPhotos("alice", NOW)).toEqual([]);

    expect(await store.savePhoto("alice", photo("p1", 1, 1), blob([2]))).toBe(true);
    expect((await store.listPhotos("alice", NOW)).map((p) => p.id)).toEqual(["p1"]);
  });

  it("reports only the spines really kept when one of a batch cannot be written", async () => {
    const broken = { id: "s2", image: (() => "nope") as unknown as string };

    // The row before the failing one is written even though its batch failed: it must be reported, and be in the store.
    // The rows after it are not written, so they are not reported.
    expect(await store.saveSpines("alice", [{ id: "s1", image: "data:1" }, broken, { id: "s3", image: "data:3" }], NOW)).toEqual(["s1"]);
    expect(await store.readSpines("alice", NOW)).toEqual(new Map([["s1", "data:1"]]));
  });

  it("returns [] for spines when the database cannot be written at all", async () => {
    // Every row of the batch fails: nothing is kept, so nothing is reported.
    const broken = (id: string) => ({ id, image: (() => "nope") as unknown as string });

    expect(await store.saveSpines("alice", [broken("s1"), broken("s2")], NOW)).toEqual([]);
    expect(await store.readSpines("alice", NOW)).toEqual(new Map());
  });
});
