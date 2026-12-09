import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useAutoCollections } from "./useAutoCollections";
import type { Book } from "../types";

const akira = (id: string, volume: string): Book => ({
  id, kind: "Manga", title: "Akira", author: "", writer: "", artist: "", volume, publisher: "", editorCollection: "",
  originalTitle: "", isbn: "", year: 1988, status: "owned", description: "", tags: [], cover: "", rating: 0,
  collectionIds: [],
});

beforeEach(() => {
  window.localStorage.clear();
});

describe("useAutoCollections", () => {
  it("remembers the first visit silently, then logs what changed", () => {
    const { result, rerender } = renderHook(
      ({ books }: { books: Book[] }) => useAutoCollections(books, [], false),
      { initialProps: { books: [] as Book[] } }
    );
    expect(result.current.activity).toEqual([]);

    rerender({ books: [akira("a1", "1"), akira("a2", "2")] });
    expect(result.current.activity).toHaveLength(1);
    expect(result.current.activity[0]).toMatchObject({
      kind: "created",
      collectionId: "series:akira",
      grouping: "series",
      name: "Akira",
    });
  });

  it("does not log anything while the library is loading", () => {
    const { result } = renderHook(() => useAutoCollections([akira("a1", "1"), akira("a2", "2")], [], true));
    expect(result.current.activity).toEqual([]);
    expect(window.localStorage.getItem("libray.autoCollections.snapshot")).toBeNull();
  });

  it("hiding a collection does not log it as removed", () => {
    const { result, rerender } = renderHook(
      ({ books }: { books: Book[] }) => useAutoCollections(books, [], false),
      { initialProps: { books: [] as Book[] } }
    );
    rerender({ books: [akira("a1", "1"), akira("a2", "2")] });
    expect(result.current.activity).toHaveLength(1);

    act(() => result.current.hide("series:akira"));
    expect(result.current.result.collections).toHaveLength(0);
    expect(result.current.result.hidden.map((c) => c.id)).toEqual(["series:akira"]);
    expect(result.current.activity).toHaveLength(1);
    expect(result.current.findById("series:akira")?.name).toBe("Akira");
  });

  it("pins, renames and persists both on the device", () => {
    const books = [akira("a1", "1"), akira("a2", "2")];
    const { result } = renderHook(() => useAutoCollections(books, [], false));

    act(() => result.current.togglePin("series:akira"));
    expect(result.current.result.collections[0].pinned).toBe(true);
    expect(JSON.parse(window.localStorage.getItem("libray.autoCollections.prefs") ?? "{}").pinned).toEqual([
      "series:akira",
    ]);

    act(() => result.current.rename("series:akira", "  Akira (manga)  "));
    expect(result.current.result.collections[0].name).toBe("Akira (manga)");
    expect(result.current.result.collections[0].originalName).toBe("Akira");

    act(() => result.current.rename("series:akira", "   "));
    expect(result.current.result.collections[0].name).toBe("Akira");
  });

  it("tolerates corrupt stored JSON", () => {
    window.localStorage.setItem("libray.autoCollections.settings", "{not json");
    window.localStorage.setItem("libray.autoCollections.prefs", "[1,2");
    const { result } = renderHook(() => useAutoCollections([akira("a1", "1"), akira("a2", "2")], [], false));
    expect(result.current.settings.thresholds.series).toBe(2);
    expect(result.current.prefs.pinned).toEqual([]);
  });
});
