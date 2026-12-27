import { createElement, StrictMode, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { DRAFT_KEY } from "../services/batchDraft";
import { isReady, useScanBatch, type ScannedBook } from "./useScanBatch";

const lookupMock = vi.fn();
vi.mock("../services/bookLookup", () => ({ lookupBookReport: (isbn: string) => lookupMock(isbn) }));
vi.mock("../services/scanTimings", () => ({ logScanTiming: vi.fn() }));
vi.mock("../services/scanLogs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/scanLogs")>()),
  logScanFailure: vi.fn(),
}));

const ISBN_A = "9782344059487";
const ISBN_B = "9780306406157";
const DAY = 24 * 60 * 60 * 1000;
const book: ScannedBook = { id: "1", isbn: ISBN_A, kind: "BD", status: "found", owned: false, confirmed: false, title: "Goetz" };
const strict = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);

/** A draft as the page writes it; the fields a test needs to change are passed in. */
const draft = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ version: 1, userId: null, savedAt: Date.now(), main: [book], rescan: [], ...over });

describe("useScanBatch: the draft", () => {
  beforeEach(() => {
    localStorage.clear();
    lookupMock.mockReset();
    lookupMock.mockResolvedValue({ result: { title: "Goetz", author: "Fane" }, trace: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("restores the batch of this account, and says how many books came back", () => {
    localStorage.setItem(DRAFT_KEY, draft({ userId: "u1" }));
    const { result } = renderHook(() => useScanBatch([], "u1"));
    expect(result.current.main).toHaveLength(1);
    expect(result.current.restored).toBe(1);
  });

  it("does not restore the batch of another account, and deletes it", () => {
    localStorage.setItem(DRAFT_KEY, draft({ userId: "someone-else" }));
    const { result } = renderHook(() => useScanBatch([], "u1"));
    expect(result.current.main).toEqual([]);
    expect(result.current.restored).toBe(0);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("ignores a draft that is too old, and deletes it", () => {
    localStorage.setItem(DRAFT_KEY, draft({ savedAt: Date.now() - 91 * DAY }));
    const { result } = renderHook(() => useScanBatch([]));
    expect(result.current.main).toEqual([]);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("keeps a recent draft", () => {
    localStorage.setItem(DRAFT_KEY, draft({ savedAt: Date.now() - 30 * DAY }));
    const { result } = renderHook(() => useScanBatch([]));
    expect(result.current.main).toHaveLength(1);
  });

  it("ignores a broken draft, or one of another version, and deletes it", () => {
    localStorage.setItem(DRAFT_KEY, "{not json");
    const broken = renderHook(() => useScanBatch([]));
    expect(broken.result.current.main).toEqual([]);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();

    localStorage.setItem(DRAFT_KEY, draft({ version: 2 }));
    const other = renderHook(() => useScanBatch([]));
    expect(other.result.current.main).toEqual([]);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("writes at most once per 500 ms, once the burst of changes is over", () => {
    vi.useFakeTimers();
    // The lookups stay pending: their answers would be changes of their own.
    lookupMock.mockImplementation(() => new Promise(() => {}));
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { result } = renderHook(() => useScanBatch([]));
    act(() => {
      result.current.add(ISBN_A, "Book");
      result.current.add(ISBN_B, "Book");
    });
    act(() => vi.advanceTimersByTime(499));
    expect(setItem).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null")).toMatchObject({ version: 1, userId: null });
  });

  it("saves the account the batch belongs to", () => {
    const { result, unmount } = renderHook(() => useScanBatch([], "u1"));
    act(() => {
      result.current.add(ISBN_A, "BD");
    });
    unmount();
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null")).toMatchObject({ userId: "u1" });
  });

  it("leaves the draft of another tab alone when this page changed nothing, even when it is left", () => {
    const page = renderHook(() => useScanBatch([]));
    // Another tab writes its batch while this page is open and empty.
    localStorage.setItem(DRAFT_KEY, draft({ userId: null }));
    act(() => window.dispatchEvent(new Event("pagehide")));
    page.unmount();
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null").main).toHaveLength(1);
  });

  it("deletes the draft when the batch is emptied", () => {
    localStorage.setItem(DRAFT_KEY, draft({ userId: "u1" }));
    const { result } = renderHook(() => useScanBatch([], "u1"));
    act(() => result.current.clearAll());
    expect(result.current.main).toEqual([]);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("looks up a restored row that was still loading, once, even under StrictMode", async () => {
    localStorage.setItem(DRAFT_KEY, draft({ main: [{ ...book, status: "loading", title: undefined }] }));
    const { result } = renderHook(() => useScanBatch([]), { wrapper: strict });
    expect(result.current.main[0].status).toBe("loading");
    await waitFor(() => expect(result.current.main[0].status).toBe("found"));
    expect(lookupMock).toHaveBeenCalledTimes(1);
    expect(lookupMock).toHaveBeenCalledWith(ISBN_A);
  });

  it("gives up on a restored search that had no ISBN, and does not look it up", () => {
    localStorage.setItem(DRAFT_KEY, draft({ main: [{ ...book, isbn: "", status: "loading", title: "Goetz" }] }));
    const { result } = renderHook(() => useScanBatch([]));
    expect(result.current.main[0]).toMatchObject({ status: "notFound", reason: "error", title: "Goetz" });
    expect(lookupMock).not.toHaveBeenCalled();
  });

  it("keeps working when the storage is full, and when it is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    const full = renderHook(() => useScanBatch([]));
    act(() => {
      expect(full.result.current.add(ISBN_A, "BD")).toBe("added");
    });
    expect(() => full.unmount()).not.toThrow();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const blocked = renderHook(() => useScanBatch([]));
    expect(blocked.result.current.main).toEqual([]);
  });

  it("does not let the answer of a page that was left overwrite a newer draft", async () => {
    // Every lookup waits for its answer, which the test gives in the order it chooses.
    const pending: Array<{ isbn: string; resolve: (report: unknown) => void }> = [];
    lookupMock.mockImplementation((isbn: string) => new Promise((resolve) => pending.push({ isbn, resolve })));

    const first = renderHook(() => useScanBatch([]));
    act(() => {
      first.result.current.add(ISBN_A, "BD");
    });
    first.unmount();

    // Another visit: the book of the first one is restored, still loading, and looked up again.
    const second = renderHook(() => useScanBatch([]));
    act(() => {
      second.result.current.add(ISBN_B, "BD");
    });
    await act(async () => pending[0].resolve({ result: { title: "Late" }, trace: [] }));
    await act(() => new Promise((r) => setTimeout(r, 600)));

    // The draft has the second visit's batch: the late answer of the first one is not in it.
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null");
    expect(saved.main.map((b: ScannedBook) => [b.isbn, b.status])).toEqual([
      [ISBN_B, "loading"],
      [ISBN_A, "loading"],
    ]);
    second.unmount();
  });
});

describe("isReady", () => {
  it("is true for a book whose lookup has answered, owned or not", () => {
    expect(isReady({ ...book, owned: true })).toBe(true);
    expect(isReady({ ...book, status: "loading" })).toBe(false);
  });
});
