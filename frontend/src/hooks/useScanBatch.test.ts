import { createElement, StrictMode, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { DRAFT_KEY } from "../services/batchDraft";
import { canValidate, groupOf, isSavable, toBooks, useScanBatch, type ScannedBook } from "./useScanBatch";

const lookupMock = vi.fn();
vi.mock("../services/bookLookup", () => ({ lookupBookReport: (isbn: string) => lookupMock(isbn) }));
const logTiming = vi.fn();
vi.mock("../services/scanTimings", () => ({ logScanTiming: (entry: unknown) => logTiming(entry) }));
vi.mock("../services/scanLogs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/scanLogs")>()),
  logScanFailure: vi.fn(),
}));

const findMock = vi.fn();
vi.mock("../services/shelfSearch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/shelfSearch")>()),
  findCandidates: (spine: unknown) => findMock(spine),
}));

const ISBN_A = "9782344059487";
const ISBN_B = "9780306406157";

describe("useScanBatch: timing of the shelf lookups", () => {
  const strict = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);
  /** Lets the answers of the lookups come in. */
  const settle = () => act(async () => {});

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    logTiming.mockReset();
    lookupMock.mockReset();
    lookupMock.mockResolvedValue({ result: { title: "Goetz", author: "Fane" }, trace: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("logs ONE lookup row for the shelf lookups, once none has been asked for during 3 seconds", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book", { source: "shelf", detected: "ONE" });
    });
    await settle();
    expect(result.current.main[0].status).toBe("found");

    act(() => vi.advanceTimersByTime(2999));
    expect(logTiming).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(logTiming).toHaveBeenCalledTimes(1);
    expect(logTiming.mock.calls[0][0]).toMatchObject({
      kind: "lookup",
      outcome: "done",
      engine: null,
      photos: 0,
      spines: 0,
      books: 1,
      queued_ms: null,
      prepare_ms: null,
      read_ms: null,
      search_ms: null,
      details: { spans: { lookup: { n: 1, hits: 1 }, "lookup.wait": { n: 1 } } },
    });
    expect(logTiming.mock.calls[0][0].total_ms).toBeGreaterThanOrEqual(0);
  });

  it("waits 3 more seconds when a lookup is asked for within them, and counts both in one row", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book", { source: "shelf" });
    });
    await settle();
    act(() => vi.advanceTimersByTime(2000));
    act(() => {
      result.current.add(ISBN_B, "Book", { source: "shelf" });
    });
    await settle();

    act(() => vi.advanceTimersByTime(2999));
    expect(logTiming).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(logTiming).toHaveBeenCalledTimes(1);
    expect(logTiming.mock.calls[0][0]).toMatchObject({ books: 2, details: { spans: { lookup: { n: 2 } } } });
  });

  it("logs nothing for barcode scans", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    await settle();
    act(() => vi.advanceTimersByTime(10000));
    expect(logTiming).not.toHaveBeenCalled();
  });

  it("logs what was collected when the page is left, and cancels the wait", async () => {
    const { result, unmount } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book", { source: "shelf" });
    });
    await settle();
    unmount();
    expect(logTiming).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(10000));
    expect(logTiming).toHaveBeenCalledTimes(1);
  });

  it("logs once under StrictMode, which runs the effects twice", async () => {
    const { result } = renderHook(() => useScanBatch([]), { wrapper: strict });
    act(() => {
      result.current.add(ISBN_A, "Book", { source: "shelf" });
    });
    await settle();
    act(() => vi.advanceTimersByTime(3000));
    expect(logTiming).toHaveBeenCalledTimes(1);
  });
});

describe("useScanBatch", () => {
  beforeEach(() => {
    localStorage.clear();
    lookupMock.mockReset();
    lookupMock.mockResolvedValue({ result: { title: "Goetz", author: "Fane", cover: "c.jpg" }, trace: [] });
    findMock.mockReset();
  });

  it("adds a row immediately and fills it from the lookup", async () => {
    const { result } = renderHook(() => useScanBatch([]));

    act(() => {
      expect(result.current.add(ISBN_A, "BD")).toBe("added");
    });
    expect(result.current.main[0]).toMatchObject({ isbn: ISBN_A, kind: "BD", status: "loading" });

    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    expect(result.current.main[0]).toMatchObject({ title: "Goetz", author: "Fane" });
  });

  it("keeps a row when nothing is found, and rejects invalid or repeated codes", async () => {
    lookupMock.mockResolvedValue({ result: null, trace: [{ name: "Open Library", status: "not-found" }] });
    const { result } = renderHook(() => useScanBatch([]));

    act(() => {
      expect(result.current.add("9782344059480", "Book")).toBe("invalid");
      expect(result.current.add(ISBN_A, "Book")).toBe("added");
      expect(result.current.add(ISBN_A, "Book")).toBe("duplicate");
    });
    await waitFor(() => expect(result.current.main[0].status).toBe("notFound"));
    expect(result.current.main[0]).toMatchObject({ reason: "not-found", trace: [{ name: "Open Library", status: "not-found" }] });
    expect(result.current.main).toHaveLength(1);
    expect(isSavable(result.current.main[0])).toBe(true);
  });

  it("flags books already in the library and excludes them from saving", async () => {
    const { result } = renderHook(() => useScanBatch(["978-2-344-05948-7"]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    expect(result.current.main[0].owned).toBe(true);
    expect(isSavable(result.current.main[0])).toBe(false);
  });

  it("moves books between the lists and restores a removed one in place", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
      result.current.add(ISBN_B, "Manga");
    });
    await waitFor(() => expect(result.current.main.every((b) => b.status === "found")).toBe(true));

    const [newest, oldest] = result.current.main;
    act(() => result.current.moveToRescan(newest.id));
    expect(result.current.main.map((b) => b.id)).toEqual([oldest.id]);
    expect(result.current.rescan.map((b) => b.id)).toEqual([newest.id]);

    act(() => result.current.moveBack(newest.id));
    expect(result.current.main.map((b) => b.id)).toEqual([newest.id, oldest.id]);

    let undo = () => {};
    act(() => {
      undo = result.current.remove(newest.id);
    });
    expect(result.current.main.map((b) => b.id)).toEqual([oldest.id]);
    act(() => undo());
    expect(result.current.main.map((b) => b.id)).toEqual([newest.id, oldest.id]);
  });

  it("changes the type of one book or of all of them", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
      result.current.add(ISBN_B, "Book");
    });
    act(() => result.current.setKind(result.current.main[0].id, "Manga"));
    expect(result.current.main.map((b) => b.kind)).toEqual(["Manga", "Book"]);

    act(() => result.current.setAllKinds("BD"));
    expect(result.current.main.map((b) => b.kind)).toEqual(["BD", "BD"]);
    await waitFor(() => expect(result.current.main.every((b) => b.status === "found")).toBe(true));
  });

  it("limits concurrent lookups to 3", async () => {
    let running = 0;
    let peak = 0;
    lookupMock.mockImplementation(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 20));
      running -= 1;
      return { result: { title: "x" }, trace: [] };
    });
    const isbns = ["9782344059487", "9780306406157", "9780140328721", "9780747532699", "9780439023528"];
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      isbns.forEach((i) => result.current.add(i, "Book"));
    });
    await waitFor(() => expect(result.current.main.every((b) => b.status === "found")).toBe(true));
    expect(peak).toBeLessThanOrEqual(3);
  });

  it("restores the session after a reload", async () => {
    const first = renderHook(() => useScanBatch([]));
    act(() => {
      first.result.current.add(ISBN_A, "BD");
    });
    await waitFor(() => expect(first.result.current.main[0].status).toBe("found"));
    first.unmount();

    const second = renderHook(() => useScanBatch([]));
    expect(second.result.current.main).toHaveLength(1);
    expect(second.result.current.main[0]).toMatchObject({ isbn: ISBN_A, kind: "BD", title: "Goetz" });
  });

  it("keeps the session with its spine photos, written when the page is left", () => {
    const { result, unmount } = renderHook(() => useScanBatch([]));
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    act(() => {
      result.current.addDetected({ title: "", reliable: true, image: "data:image/jpeg;base64,AA" }, "BD", null);
    });
    // The write is throttled: leaving the page writes what is pending.
    expect(setItem).not.toHaveBeenCalled();
    unmount();
    expect(setItem).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(String(setItem.mock.calls[0][1]));
    expect(saved.rescan).toHaveLength(1);
    expect(saved.rescan[0].spineImage).toBe("data:image/jpeg;base64,AA");
    expect(result.current.rescan[0].spineImage).toBe("data:image/jpeg;base64,AA");
    setItem.mockRestore();
  });

  it("builds library books with the chosen type", () => {
    const [book] = toBooks([
      { id: "1", isbn: ISBN_A, kind: "Manga", status: "notFound", owned: false, confirmed: false },
    ]);
    expect(book).toMatchObject({ kind: "Manga", isbn: ISBN_A, status: "owned", title: `Unknown book (${ISBN_A})` });
  });

  describe("shelf photo entries", () => {
    const candidate = (isbn: string) => ({ isbn, title: "Goetz", french: true, score: 1 });
    const spine = { title: "GOETZ FANE GLENAT" };

    it("looks up a sure match right away", async () => {
      const { result } = renderHook(() => useScanBatch([]));
      act(() => {
        expect(result.current.addDetected(spine, "BD", { confidence: "sure", candidates: [candidate(ISBN_A)] })).toBe("added");
      });
      await waitFor(() => expect(result.current.main[0]).toMatchObject({ isbn: ISBN_A, status: "found", detected: spine.title }));
      // Nothing to pick again: the row shows no list.
      expect(result.current.main[0].candidates).toBeUndefined();
    });

    it("keeps the title from the catalogue when the ISBN lookup fails, or was cut short by a reload", async () => {
      lookupMock.mockRejectedValueOnce(new Error("offline"));
      const { result, unmount } = renderHook(() => useScanBatch([]));
      act(() => {
        result.current.addDetected(spine, "BD", { confidence: "sure", candidates: [candidate(ISBN_A)] });
      });
      // Shown at once, and saved so that a reload finds it.
      expect(result.current.main[0]).toMatchObject({ status: "loading", title: "Goetz" });
      unmount();
      // Shown with its title, and looked up again: the reload cut the first lookup short.
      const reloaded = renderHook(() => useScanBatch([]));
      expect(reloaded.result.current.main[0]).toMatchObject({ status: "loading", title: "Goetz" });
      await waitFor(() => expect(reloaded.result.current.main[0]).toMatchObject({ status: "found", title: "Goetz", isbn: ISBN_A }));
    });

    it("keeps the series of the matched volume for the row, never in the library book", async () => {
      const { result } = renderHook(() => useScanBatch([]));
      const zheng = { isbn: ISBN_A, title: "La rivière des perles", series: "Zheng Shi", volume: 1, french: true, score: 1 };
      act(() => {
        result.current.addDetected({ title: "ZHENG SHI La Riviere des Perles" }, "BD", { confidence: "sure", candidates: [zheng] });
      });
      await waitFor(() => expect(result.current.main[0]).toMatchObject({ isbn: ISBN_A, series: "Zheng Shi", status: "found" }));
      expect(toBooks(result.current.main)[0]).not.toHaveProperty("series");
    });

    it("lets the user pick again, and ignores the late answer for the first pick", async () => {
      const answers: Record<string, (report: unknown) => void> = {};
      lookupMock.mockImplementation((isbn: string) => new Promise((resolve) => (answers[isbn] = resolve)));
      const { result } = renderHook(() => useScanBatch([]));
      act(() => {
        result.current.addDetected(spine, "BD", { confidence: "unsure", candidates: [candidate(ISBN_A), { ...candidate(ISBN_B), title: "Goetz 2" }] });
      });
      const { id } = result.current.main[0];
      act(() => void result.current.chooseCandidate(id, ISBN_A));
      expect(result.current.main[0].candidates).toHaveLength(2);
      act(() => void result.current.chooseCandidate(id, ISBN_B));
      await act(async () => answers[ISBN_A]({ result: { title: "Wrong", cover: "wrong.jpg" }, trace: [] }));
      expect(result.current.main[0]).toMatchObject({ isbn: ISBN_B, title: "Goetz 2", status: "loading" });
      await act(async () => answers[ISBN_B]({ result: { title: "Right" }, trace: [] }));
      expect(result.current.main[0]).toMatchObject({ isbn: ISBN_B, title: "Right", status: "found" });
      expect(result.current.main[0].cover).toBeUndefined();
      expect(result.current.main[0].candidates).toHaveLength(2);
    });

    it("takes the series of the edition the user chooses", async () => {
      const { result } = renderHook(() => useScanBatch([]));
      act(() => {
        result.current.addDetected(spine, "BD", { confidence: "unsure", candidates: [{ ...candidate(ISBN_A), series: "Jeremiah" }, candidate(ISBN_B)] });
      });
      act(() => void result.current.chooseCandidate(result.current.main[0].id, ISBN_A));
      expect(result.current.main[0]).toMatchObject({ isbn: ISBN_A, series: "Jeremiah" });
      await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    });

    it("waits for the user to choose between editions before it can be saved", async () => {
      const { result } = renderHook(() => useScanBatch([]));
      act(() => {
        expect(result.current.addDetected(spine, "BD", { confidence: "unsure", candidates: [candidate(ISBN_A), candidate(ISBN_B)] })).toBe(
          "choose"
        );
      });
      expect(isSavable(result.current.main[0])).toBe(false);
      expect(lookupMock).not.toHaveBeenCalled();

      act(() => expect(result.current.chooseCandidate(result.current.main[0].id, ISBN_B)).toBe(true));
      await waitFor(() => expect(result.current.main[0]).toMatchObject({ isbn: ISBN_B, status: "found" }));
      expect(isSavable(result.current.main[0])).toBe(true);
    });

    it("refuses a choice that is already in the batch", async () => {
      const { result } = renderHook(() => useScanBatch([]));
      act(() => void result.current.add(ISBN_A, "BD"));
      act(() => {
        result.current.addDetected(spine, "BD", { confidence: "unsure", candidates: [candidate(ISBN_A)] });
      });
      act(() => expect(result.current.chooseCandidate(result.current.main[0].id, ISBN_A)).toBe(false));
      expect(result.current.main[0].status).toBe("choose");
      await waitFor(() => expect(result.current.main[1].status).toBe("found"));
    });

    it("keeps unknown titles so the text can be corrected, and drops noise", async () => {
      const { result } = renderHook(() => useScanBatch([]));
      const none = { confidence: "none" as const, candidates: [] };
      act(() => {
        expect(result.current.addDetected({ title: "ew a wean" }, "BD", none)).toBe("ignored");
        expect(result.current.addDetected(spine, "BD", none)).toBe("unmatched");
      });
      expect(result.current.rescan).toHaveLength(1);
      expect(result.current.rescan[0]).toMatchObject({ reason: "not-found" });

      findMock.mockResolvedValue({ confidence: "sure", candidates: [candidate(ISBN_A)] });
      // A row without ISBN is searched again by the text read on its spine.
      const text = result.current.rescan[0].title;
      await act(() => result.current.relookup(result.current.rescan[0].id));
      expect(findMock).toHaveBeenLastCalledWith({ title: text });
      expect(result.current.rescan[0]).toMatchObject({ status: "choose", title: text });
    });

    it("tells a failed search from an unknown book", () => {
      const { result } = renderHook(() => useScanBatch([]));
      act(() => {
        expect(result.current.addDetected(spine, "BD", null)).toBe("unmatched");
      });
      expect(result.current.rescan[0].reason).toBe("error");
    });

    it("keeps an unread spine with its photo, to be typed in, and it cannot be saved yet", () => {
      const { result } = renderHook(() => useScanBatch([]));
      act(() => {
        expect(
          result.current.addDetected({ title: "", reliable: true, image: "data:image/jpeg;base64,AA" }, "BD", null)
        ).toBe("unmatched");
      });
      expect(result.current.rescan).toHaveLength(1);
      expect(result.current.rescan[0]).toMatchObject({ status: "notFound", reason: "not-found", spineImage: "data:image/jpeg;base64,AA" });
      expect(isSavable(result.current.rescan[0])).toBe(false);
    });

    it("keeps every unread spine instead of taking them for duplicates", () => {
      const { result } = renderHook(() => useScanBatch([]));
      const unread = { title: "", reliable: true };
      act(() => {
        expect(result.current.addDetected(unread, "BD", null)).toBe("unmatched");
        expect(result.current.addDetected(unread, "BD", null)).toBe("unmatched");
      });
      expect(result.current.rescan).toHaveLength(2);
    });

    describe("auto-selected matches", () => {
      const likely = (...candidates: Array<ReturnType<typeof candidate>>) => ({ confidence: "likely" as const, candidates, guessedVolume: undefined as boolean | undefined });

      it("adds a likely match with the app's pick marked, keeping the other books to change it", async () => {
        const { result } = renderHook(() => useScanBatch([]));
        act(() => {
          expect(result.current.addDetected(spine, "BD", { ...likely(candidate(ISBN_A), candidate(ISBN_B)), guessedVolume: true })).toBe("likely");
        });
        await waitFor(() => expect(result.current.main[0]).toMatchObject({ isbn: ISBN_A, status: "found", autoSelected: true, guessedVolume: true }));
        expect(result.current.main[0].candidates).toHaveLength(2);
        // Savable without a tap: the user decides, the app does not hold it back.
        expect(isSavable(result.current.main[0])).toBe(true);
      });

      it("clears the badge when the user picks another book, or confirms the one picked", async () => {
        const { result } = renderHook(() => useScanBatch([]));
        act(() => {
          result.current.addDetected(spine, "BD", likely(candidate(ISBN_A), candidate(ISBN_B)));
        });
        await waitFor(() => expect(result.current.main[0].status).toBe("found"));
        const { id } = result.current.main[0];

        // Confirming the book already picked: no new lookup. The pick itself validates it.
        lookupMock.mockClear();
        act(() => expect(result.current.chooseCandidate(id, ISBN_A)).toBe(true));
        expect(result.current.main[0]).toMatchObject({ isbn: ISBN_A, status: "found", confirmed: true });
        expect(result.current.main[0].autoSelected).toBeUndefined();
        expect(lookupMock).not.toHaveBeenCalled();

        // The pick already validated it: a click on the check un-confirms it, and the next one confirms it again.
        act(() => result.current.toggleConfirmed(id));
        expect(result.current.main[0]).toMatchObject({ confirmed: false });
        act(() => result.current.toggleConfirmed(id));
        expect(result.current.main[0]).toMatchObject({ confirmed: true, autoSelected: undefined });
      });

      it("clears the flags of the book it replaces when another one is picked", async () => {
        const { result } = renderHook(() => useScanBatch([]));
        act(() => {
          result.current.addDetected(spine, "BD", { ...likely(candidate(ISBN_A), candidate(ISBN_B)), guessedVolume: true });
        });
        await waitFor(() => expect(result.current.main[0].status).toBe("found"));
        act(() => void result.current.chooseCandidate(result.current.main[0].id, ISBN_B));
        expect(result.current.main[0]).toMatchObject({ isbn: ISBN_B, status: "loading" });
        expect(result.current.main[0].autoSelected).toBeUndefined();
        expect(result.current.main[0].guessedVolume).toBeUndefined();
        expect(result.current.main[0].askVolume).toBeUndefined();
      });

      it("picks an edition of a candidate by its ISBN, and keeps the editions of a sure match", async () => {
        const { result } = renderHook(() => useScanBatch([]));
        act(() => {
          result.current.addDetected(spine, "BD", { confidence: "sure", candidates: [{ ...candidate(ISBN_A), editions: [candidate(ISBN_B)] }] });
        });
        await waitFor(() => expect(result.current.main[0].status).toBe("found"));
        expect(result.current.main[0].candidates).toHaveLength(1);
        act(() => void result.current.chooseCandidate(result.current.main[0].id, ISBN_B));
        expect(result.current.main[0]).toMatchObject({ isbn: ISBN_B, status: "loading" });
      });

      it("offers another book when the auto-chosen one is already in the batch from another spine", () => {
        const { result } = renderHook(() => useScanBatch([]));
        act(() => {
          result.current.addDetected({ title: "GOETZ FANE" }, "BD", { confidence: "sure", candidates: [candidate(ISBN_A)] });
        });
        act(() => {
          // The same book on another spine: a different candidate is offered instead of hiding the spine.
          expect(result.current.addDetected({ title: "GOETZ 2" }, "BD", likely(candidate(ISBN_A), candidate(ISBN_B)))).toBe("choose");
        });
        expect(result.current.main[0]).toMatchObject({ status: "choose", title: "GOETZ 2" });
        expect(result.current.main[0].candidates).toHaveLength(2);
      });

      it("keeps the duplicate answer when the book is already in the batch and no other book fits", async () => {
        const { result } = renderHook(() => useScanBatch([]));
        act(() => void result.current.add(ISBN_A, "BD"));
        act(() => {
          // A barcode is not another spine: the book is a duplicate, as before.
          expect(result.current.addDetected(spine, "BD", likely(candidate(ISBN_A), candidate(ISBN_B)))).toBe("duplicate");
        });
        await waitFor(() => expect(result.current.main[0].status).toBe("found"));
        act(() => {
          // A sure match never gets a second chance: duplicate, as it always was.
          expect(result.current.addDetected({ title: "GOETZ 2" }, "BD", { confidence: "sure", candidates: [candidate(ISBN_A), candidate(ISBN_B)] })).toBe("duplicate");
        });
      });

      it("never picks the volume of a series itself, even when the search is likely", () => {
        const { result } = renderHook(() => useScanBatch([]));
        const volumes = [
          { ...candidate(ISBN_A), series: "Jeremiah", volume: 1 },
          { ...candidate(ISBN_B), series: "Jeremiah", volume: 2 },
        ];
        act(() => {
          expect(result.current.addDetected({ title: "JEREMIAH" }, "BD", { confidence: "likely", candidates: volumes, askVolume: true })).toBe("choose");
        });
        expect(lookupMock).not.toHaveBeenCalled();
        expect(result.current.main[0]).toMatchObject({ status: "choose", askVolume: true });
      });

      it("lets the user pick again after a corrected text, even for a likely answer", async () => {
        const { result } = renderHook(() => useScanBatch([]));
        const none = { confidence: "none" as const, candidates: [] };
        act(() => {
          result.current.addDetected(spine, "BD", none);
        });
        findMock.mockResolvedValue(likely(candidate(ISBN_A), candidate(ISBN_B)));
        await act(() => result.current.relookup(result.current.rescan[0].id));
        expect(result.current.rescan[0]).toMatchObject({ status: "choose" });
        expect(result.current.rescan[0].autoSelected).toBeUndefined();
      });

      it("loads a draft saved before the flags existed", () => {
        localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({
            version: 1,
            userId: null,
            savedAt: Date.now(),
            main: [{ id: "1", isbn: ISBN_A, kind: "BD", status: "found", owned: false, confirmed: false, title: "Goetz" }],
            rescan: [],
          })
        );
        const { result } = renderHook(() => useScanBatch([]));
        expect(result.current.main[0]).toMatchObject({ isbn: ISBN_A, title: "Goetz" });
        expect(result.current.main[0].autoSelected).toBeUndefined();
        expect(isSavable(result.current.main[0])).toBe(true);
      });

      describe("the same book in another edition of the library", () => {
        it("warns when the library has the same title and volume under another ISBN, and still allows the save", async () => {
          lookupMock.mockResolvedValue({ result: { title: "Goetz", volume: "1" }, trace: [] });
          const { result } = renderHook(() => useScanBatch([{ isbn: ISBN_B, title: "Goetz", volume: "1" }]));
          act(() => {
            result.current.addDetected(spine, "BD", { confidence: "sure", candidates: [{ ...candidate(ISBN_A), volume: 1 }] });
          });
          await waitFor(() => expect(result.current.main[0].status).toBe("found"));
          expect(result.current.main[0]).toMatchObject({ ownedEdition: true, owned: false });
          expect(isSavable(result.current.main[0])).toBe(true);
        });

        it("does not warn for another volume, a loading or a choice entry, or an empty title", async () => {
          lookupMock.mockResolvedValue({ result: { title: "Goetz", volume: "1" }, trace: [] });
          const { result } = renderHook(() => useScanBatch([{ isbn: ISBN_B, title: "Goetz", volume: "2" }]));
          act(() => {
            result.current.addDetected(spine, "BD", { confidence: "sure", candidates: [{ ...candidate(ISBN_A), volume: 1 }] });
          });
          await waitFor(() => expect(result.current.main[0].status).toBe("found"));
          expect(result.current.main[0].ownedEdition).toBe(false);
          act(() => {
            result.current.addDetected({ title: "GOETZ 2" }, "BD", { confidence: "unsure", candidates: [candidate(ISBN_A)] });
          });
          expect(result.current.main[0]).toMatchObject({ status: "choose", ownedEdition: false });
        });

        it("matches the series form of the title, and ignores a library book without title", async () => {
          lookupMock.mockResolvedValue({ result: { title: "La rivière des perles", volume: "1" }, trace: [] });
          const library = [
            { isbn: "", title: "", volume: "1" },
            { isbn: ISBN_B, title: "Zheng Shi - La rivière des perles", volume: "1" },
          ];
          const { result } = renderHook(() => useScanBatch(library));
          const zheng = { isbn: ISBN_A, title: "La rivière des perles", series: "Zheng Shi", volume: 1, french: true, score: 1 };
          act(() => {
            result.current.addDetected({ title: "ZHENG SHI" }, "BD", { confidence: "sure", candidates: [zheng] });
          });
          await waitFor(() => expect(result.current.main[0].status).toBe("found"));
          expect(result.current.main[0].ownedEdition).toBe(true);
        });
      });
    });
  });
});

describe("useScanBatch: replacing the book of an entry", () => {
  const ISBN_C = "9782413091851";
  const pick = (isbn: string, title: string, author = "Ann") => ({ isbn, title, author, french: true, score: 1 });
  const spine = { title: "GOETZ FANE GLENAT", image: "data:image/jpeg;base64,SPINE" };
  const sure = (isbn: string) => ({ confidence: "sure" as const, candidates: [pick(isbn, "Goetz")] });

  beforeEach(() => {
    localStorage.clear();
    lookupMock.mockReset();
    lookupMock.mockImplementation(async (isbn: string) => ({ result: { title: `Book ${isbn}`, cover: `${isbn}.jpg` }, trace: [] }));
    findMock.mockReset();
  });

  it("gives the entry another book, keeping its place, its kind and what was read on its spine", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.addDetected(spine, "Manga", sure(ISBN_A));
    });
    await waitFor(() => expect(result.current.main[0]).toMatchObject({ status: "found", isbn: ISBN_A }));
    const id = result.current.main[0].id;
    act(() => result.current.toggleConfirmed(id));
    expect(result.current.main[0].confirmed).toBe(true);

    let outcome = "";
    act(() => {
      outcome = result.current.replaceBook(id, ISBN_B);
    });
    expect(outcome).toBe("replaced");
    expect(result.current.main).toHaveLength(1);
    expect(result.current.main[0]).toMatchObject({
      id,
      kind: "Manga",
      source: "shelf",
      detected: "GOETZ FANE GLENAT",
      spineImage: "data:image/jpeg;base64,SPINE",
      isbn: ISBN_B,
      confirmed: false,
    });
    // Nothing of the old book is left while the new one is looked up.
    expect(result.current.main[0]).toMatchObject({ status: "loading", title: undefined, author: undefined, cover: undefined, fromCatalogue: undefined });
    await waitFor(() => expect(result.current.main[0]).toMatchObject({ status: "found", title: `Book ${ISBN_B}`, cover: `${ISBN_B}.jpg` }));
    expect(lookupMock).toHaveBeenLastCalledWith(ISBN_B);
  });

  it("clears the flags of the old book: auto-selected, guessed volume, the candidates of its search are kept", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.addDetected(spine, "BD", { confidence: "likely", candidates: [pick(ISBN_A, "Goetz"), pick(ISBN_B, "Goetz 2")], guessedVolume: true });
    });
    const id = result.current.main[0].id;
    expect(result.current.main[0]).toMatchObject({ autoSelected: true, guessedVolume: true });
    act(() => {
      result.current.replaceBook(id, ISBN_C);
    });
    expect(result.current.main[0]).toMatchObject({ isbn: ISBN_C, autoSelected: undefined, guessedVolume: undefined, askVolume: undefined });
    expect(result.current.main[0].candidates).toHaveLength(2);
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
  });

  it("fills the title and the author at once from the candidate, before the lookup answers", () => {
    lookupMock.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    const id = result.current.main[0].id;
    act(() => {
      expect(result.current.replaceBook(id, ISBN_B, { ...pick(ISBN_B, "Le Monde sans fin", "Blain"), series: "Serie", volume: 2 })).toBe("replaced");
    });
    expect(result.current.main[0]).toMatchObject({
      isbn: ISBN_B,
      status: "loading",
      title: "Le Monde sans fin",
      author: "Blain",
      series: "Serie",
      volume: "2",
      fromCatalogue: true,
    });
  });

  it("says duplicate when another entry has the ISBN, and changes nothing", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
      result.current.add(ISBN_B, "Book");
    });
    await waitFor(() => expect(result.current.main.every((b) => b.status === "found")).toBe(true));
    const [second, first] = [result.current.main[0].id, result.current.main[1].id];
    let outcome = "";
    act(() => {
      outcome = result.current.replaceBook(second, ISBN_A);
    });
    expect(outcome).toBe("duplicate");
    expect(result.current.main.find((b) => b.id === second)?.isbn).toBe(ISBN_B);
    expect(result.current.main.find((b) => b.id === first)?.isbn).toBe(ISBN_A);
  });

  it("says invalid for a code that is not an ISBN, or an entry that is gone", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    const id = result.current.main[0].id;
    act(() => {
      expect(result.current.replaceBook(id, "12345")).toBe("invalid");
      expect(result.current.replaceBook("gone", ISBN_B)).toBe("invalid");
    });
    expect(result.current.main[0]).toMatchObject({ isbn: ISBN_A, status: "found" });
  });

  it("ignores the late answer of the old ISBN, which would overwrite the new book", async () => {
    const answers: Record<string, (report: unknown) => void> = {};
    lookupMock.mockImplementation((isbn: string) => new Promise((resolve) => (answers[isbn] = resolve)));
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    const id = result.current.main[0].id;
    act(() => {
      result.current.replaceBook(id, ISBN_B);
    });
    await act(async () => answers[ISBN_B]({ result: { title: "Right" }, trace: [] }));
    expect(result.current.main[0]).toMatchObject({ isbn: ISBN_B, title: "Right", status: "found" });

    await act(async () => answers[ISBN_A]({ result: { title: "Wrong", cover: "wrong.jpg" }, trace: [] }));
    expect(result.current.main[0]).toMatchObject({ isbn: ISBN_B, title: "Right", status: "found" });
    expect(result.current.main[0].cover).toBeUndefined();
  });

  it("works on the rescan list too, and the book given by a bare ISBN is validated at the top of the review list", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.addDetected(spine, "BD", { confidence: "likely", candidates: [pick(ISBN_A, "Goetz")] });
    });
    await waitFor(() => expect(result.current.main[0]).toMatchObject({ status: "found", autoSelected: true }));
    act(() => result.current.moveToRescan(result.current.main[0].id));
    const id = result.current.rescan[0].id;
    act(() => {
      expect(result.current.replaceBook(id, ISBN_B)).toBe("replaced");
    });
    expect(result.current.rescan).toHaveLength(0);
    expect(result.current.main[0]).toMatchObject({ id, isbn: ISBN_B, status: "loading", confirmed: true, autoSelected: undefined });
    expect(groupOf(result.current.main[0])).toBe("validated");
    await waitFor(() => expect(result.current.main[0]).toMatchObject({ status: "found", title: `Book ${ISBN_B}` }));
    expect(groupOf(result.current.main[0])).toBe("validated");
  });

  it("validates a rescan entry given a bare ISBN, and it is not validated when its lookup then fails", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    act(() => result.current.moveToRescan(result.current.main[0].id));
    const id = result.current.rescan[0].id;
    lookupMock.mockResolvedValueOnce({ result: null, trace: [{ name: "Open Library", status: "not-found" }] });
    act(() => {
      expect(result.current.replaceBook(id, ISBN_B)).toBe("replaced");
    });
    expect(result.current.main[0]).toMatchObject({ id, isbn: ISBN_B, confirmed: true });
    await waitFor(() => expect(result.current.main[0]).toMatchObject({ id, status: "notFound", confirmed: false }));
    expect(groupOf(result.current.main[0])).toBe("choose");
  });

  it("validates an entry given a book by the user's candidate, and moves it from the rescan list to the top of the review list", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_B, "Book");
    });
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    const other = result.current.main[0].id;
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    const id = result.current.main[0].id;
    act(() => result.current.moveToRescan(id));
    expect(result.current.rescan[0]).toMatchObject({ id, confirmed: false });
    act(() => {
      expect(result.current.replaceBook(id, ISBN_C, pick(ISBN_C, "Le Monde"))).toBe("replaced");
    });
    expect(result.current.rescan).toHaveLength(0);
    expect(result.current.main.map((b) => b.id)).toEqual([id, other]);
    expect(result.current.main[0]).toMatchObject({ id, isbn: ISBN_C, confirmed: true, title: "Le Monde" });
    expect(groupOf(result.current.main[0])).toBe("validated");
  });

  it("keeps an entry of the review list given a bare ISBN where it is, not validated", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    const inMain = result.current.main[0].id;
    act(() => result.current.toggleConfirmed(inMain));
    act(() => {
      expect(result.current.replaceBook(inMain, ISBN_C)).toBe("replaced");
    });
    expect(result.current.main[0]).toMatchObject({ id: inMain, isbn: ISBN_C, confirmed: false });
    expect(groupOf(result.current.main[0])).toBe("auto");
  });

  it("validates a rescan entry given a candidate, and keeps the other rescan entries where they are", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.addDetected(spine, "BD", null);
      result.current.addDetected({ title: "QUI EST RENARD BLEU" }, "BD", null);
    });
    const [first, second] = result.current.rescan.map((b) => b.id);
    act(() => {
      expect(result.current.replaceBook(first, ISBN_B, pick(ISBN_B, "Le Monde"))).toBe("replaced");
    });
    expect(result.current.main[0]).toMatchObject({ id: first, isbn: ISBN_B, confirmed: true });
    expect(result.current.rescan.map((b) => b.id)).toEqual([second]);
    expect(result.current.rescan[0]).toMatchObject({ id: second, confirmed: false });
  });
});

describe("useScanBatch: review columns and validation", () => {
  const spine = { title: "GOETZ FANE GLENAT" };
  const candidate = (isbn: string) => ({ isbn, title: "Goetz", french: true, score: 1 });
  const none = { confidence: "none" as const, candidates: [] };
  const entry = (over: Partial<ScannedBook> = {}): ScannedBook => ({
    id: "1",
    isbn: ISBN_A,
    kind: "Book",
    status: "found",
    owned: false,
    confirmed: false,
    title: "Goetz",
    ...over,
  });

  beforeEach(() => {
    localStorage.clear();
    lookupMock.mockReset();
    lookupMock.mockResolvedValue({ result: { title: "Goetz", author: "Fane" }, trace: [] });
    findMock.mockReset();
  });

  it("puts an entry in its column: a choice, the auto-selected or looked-up books, the validated ones", () => {
    expect(groupOf(entry({ status: "loading" }))).toBe("auto");
    expect(groupOf(entry())).toBe("auto");
    expect(groupOf(entry({ confirmed: true }))).toBe("validated");
    expect(groupOf(entry({ status: "notFound", isbn: "", title: undefined }))).toBe("choose");
    expect(groupOf(entry({ status: "choose", isbn: "" }))).toBe("choose");
    // A choice stays a choice even when it was validated before.
    expect(groupOf(entry({ status: "choose", isbn: "", confirmed: true }))).toBe("choose");
  });

  it("validates only a book that is known or still being looked up", () => {
    expect(canValidate(entry({ status: "loading" }))).toBe(true);
    expect(canValidate(entry())).toBe(true);
    expect(canValidate(entry({ status: "notFound" }))).toBe(true);
    expect(canValidate(entry({ status: "notFound", isbn: "", title: undefined }))).toBe(false);
    expect(canValidate(entry({ status: "choose", isbn: "" }))).toBe(false);
  });

  it("does not validate a choice to make", () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.addDetected(spine, "BD", { confidence: "unsure", candidates: [candidate(ISBN_A), candidate(ISBN_B)] });
    });
    act(() => result.current.toggleConfirmed(result.current.main[0].id));
    expect(result.current.main[0]).toMatchObject({ status: "choose", confirmed: false });
    expect(groupOf(result.current.main[0])).toBe("choose");
  });

  it("un-confirms a choice that was validated before, whatever its state", () => {
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        version: 1,
        userId: null,
        savedAt: Date.now(),
        main: [{ id: "1", isbn: "", kind: "BD", status: "choose", owned: false, confirmed: true, title: "GOETZ", candidates: [] }],
        rescan: [],
      })
    );
    const { result } = renderHook(() => useScanBatch([]));
    act(() => result.current.toggleConfirmed("1"));
    expect(result.current.main[0].confirmed).toBe(false);
  });

  it("validates a book whose lookup is still pending", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    act(() => result.current.toggleConfirmed(result.current.main[0].id));
    expect(result.current.main[0]).toMatchObject({ status: "loading", confirmed: true });
    expect(groupOf(result.current.main[0])).toBe("validated");
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    expect(result.current.main[0].confirmed).toBe(true);
  });

  it("looks a validated book again when its lookup fails, and keeps it validated when the lookup works", async () => {
    const answers: Record<string, (report: unknown) => void> = {};
    lookupMock.mockImplementation((isbn: string) => new Promise((resolve) => (answers[isbn] = resolve)));
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
      result.current.add(ISBN_B, "Book");
    });
    const idOf = (isbn: string) => result.current.main.find((b) => b.isbn === isbn)!.id;
    act(() => result.current.toggleConfirmed(idOf(ISBN_A)));
    act(() => result.current.toggleConfirmed(idOf(ISBN_B)));

    await act(async () => answers[ISBN_A]({ result: null, trace: [{ name: "Open Library", status: "not-found" }] }));
    expect(result.current.main.find((b) => b.isbn === ISBN_A)).toMatchObject({ status: "notFound", confirmed: false });
    expect(groupOf(result.current.main.find((b) => b.isbn === ISBN_A)!)).toBe("choose");

    await act(async () => answers[ISBN_B]({ result: { title: "Right" }, trace: [] }));
    expect(result.current.main.find((b) => b.isbn === ISBN_B)).toMatchObject({ status: "found", confirmed: true });
  });

  it("keeps a validated book validated when its lookup fails but the catalogue already gave its title", async () => {
    lookupMock.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.addDetected(spine, "BD", { confidence: "sure", candidates: [candidate(ISBN_A)] });
    });
    act(() => result.current.toggleConfirmed(result.current.main[0].id));
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    expect(result.current.main[0]).toMatchObject({ title: "Goetz", confirmed: true });
  });

  it("validates the book the user picks among the candidates, in the review list", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.addDetected(spine, "BD", { confidence: "unsure", candidates: [candidate(ISBN_A), candidate(ISBN_B)] });
    });
    const id = result.current.main[0].id;
    act(() => expect(result.current.chooseCandidate(id, ISBN_B)).toBe(true));
    expect(result.current.main[0]).toMatchObject({ isbn: ISBN_B, confirmed: true });
    expect(groupOf(result.current.main[0])).toBe("validated");
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
  });

  it("moves an entry picked from the rescan list to the top of the review list, and looks it up as before", async () => {
    findMock.mockResolvedValue({ confidence: "unsure", candidates: [candidate(ISBN_A), candidate(ISBN_B)] });
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_B, "Book");
      result.current.addDetected(spine, "BD", none);
    });
    const rescanId = result.current.rescan[0].id;
    await act(() => result.current.relookup(rescanId));
    expect(result.current.rescan[0]).toMatchObject({ status: "choose" });

    act(() => expect(result.current.chooseCandidate(rescanId, ISBN_A)).toBe(true));
    expect(result.current.rescan).toHaveLength(0);
    expect(result.current.main.map((b) => b.id)).toEqual([rescanId, result.current.main[1].id]);
    expect(result.current.main[0]).toMatchObject({ id: rescanId, isbn: ISBN_A, confirmed: true });
    await waitFor(() => expect(result.current.main[0]).toMatchObject({ status: "found", isbn: ISBN_A }));
    expect(lookupMock).toHaveBeenLastCalledWith(ISBN_A);
  });

  it("clears the validation when the corrected text is searched again", async () => {
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        version: 1,
        userId: null,
        savedAt: Date.now(),
        main: [{ id: "1", isbn: "", kind: "BD", status: "notFound", owned: false, confirmed: true, title: "GOETZ", source: "shelf", detected: "GOETZ" }],
        rescan: [],
      })
    );
    findMock.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useScanBatch([]));
    expect(groupOf(result.current.main[0])).toBe("validated");
    act(() => void result.current.relookup("1"));
    expect(result.current.main[0]).toMatchObject({ status: "loading", title: "GOETZ", confirmed: false });
    expect(findMock).toHaveBeenCalledWith({ title: "GOETZ" });
  });

  it("moves back a found entry from the rescan list validated, its auto-selected badge gone", async () => {
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.addDetected(spine, "BD", { confidence: "likely", candidates: [candidate(ISBN_A)] });
    });
    await waitFor(() => expect(result.current.main[0]).toMatchObject({ status: "found", autoSelected: true }));
    const id = result.current.main[0].id;
    act(() => result.current.moveToRescan(id));
    act(() => result.current.moveBack(id));
    expect(result.current.rescan).toHaveLength(0);
    expect(result.current.main[0]).toMatchObject({ id, confirmed: true, autoSelected: undefined });
    expect(groupOf(result.current.main[0])).toBe("validated");
  });

  it("moves back a not found entry from the rescan list to the choose column, not validated", async () => {
    lookupMock.mockResolvedValue({ result: null, trace: [{ name: "Open Library", status: "not-found" }] });
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    await waitFor(() => expect(result.current.main[0].status).toBe("notFound"));
    const id = result.current.main[0].id;
    act(() => result.current.moveToRescan(id));
    act(() => result.current.moveBack(id));
    expect(result.current.main[0]).toMatchObject({ id, status: "notFound", confirmed: false });
    expect(groupOf(result.current.main[0])).toBe("choose");
  });

  it("moves back an entry whose lookup is still pending to the auto-selected column, not validated", () => {
    lookupMock.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
    });
    const id = result.current.main[0].id;
    act(() => result.current.moveToRescan(id));
    act(() => result.current.moveBack(id));
    expect(result.current.main[0]).toMatchObject({ id, status: "loading", confirmed: false });
    expect(groupOf(result.current.main[0])).toBe("auto");
  });
});
