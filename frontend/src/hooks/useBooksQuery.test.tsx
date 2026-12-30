import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { useBooksQuery } from "./useBooksQuery";

function setup(path: string, defaultSort: "recent" | "title" = "recent") {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
  );
  return renderHook(
    () => ({ query: useBooksQuery(defaultSort), location: useLocation() }),
    { wrapper }
  );
}

describe("useBooksQuery", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reads valid values and falls back on invalid ones", () => {
    const { result } = setup("/?status=owned&kind=BD&sort=year&q=asimov");
    expect(result.current.query.status).toBe("owned");
    expect(result.current.query.kind).toBe("BD");
    expect(result.current.query.sort).toBe("year");
    expect(result.current.query.search).toBe("asimov");

    const invalid = setup("/?status=sold&kind=Film&sort=size");
    expect(invalid.result.current.query.status).toBe("all");
    expect(invalid.result.current.query.kind).toBe("all");
    expect(invalid.result.current.query.sort).toBe("recent");

    // "lent" is a filter of its own, not a status.
    expect(setup("/?status=lent").result.current.query.status).toBe("lent");
  });

  it("uses the settings' sort when the address has none", () => {
    const { result } = setup("/", "title");
    expect(result.current.query.sort).toBe("title");
  });

  it("leaves a default out of the URL and keeps the other parameters", () => {
    const { result } = setup("/?foo=1&status=owned");

    act(() => result.current.query.setStatus("all"));
    expect(result.current.location.search).toBe("?foo=1");

    act(() => result.current.query.setSort("recent"));
    expect(result.current.location.search).toBe("?foo=1");

    act(() => result.current.query.setSort("rating"));
    expect(result.current.location.search).toBe("?foo=1&sort=rating");
  });

  it("writes the typed text after a pause, and drops it when cleared at once", () => {
    const { result } = setup("/");

    act(() => result.current.query.setSearch("dun"));
    act(() => result.current.query.setSearch("dune"));
    expect(result.current.location.search).toBe("");
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current.location.search).toBe("?q=dune");

    act(() => result.current.query.setSearch("herbert"));
    act(() => result.current.query.clearSearch());
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current.location.search).toBe("");
    expect(result.current.query.search).toBe("");
  });

  it("pushes an entry when a book opens, and goes back when it closes", () => {
    const { result } = setup("/");

    act(() => result.current.query.openBook("7"));
    expect(result.current.location.search).toBe("?book=7");
    expect(result.current.query.bookId).toBe("7");

    act(() => result.current.query.closeBook());
    expect(result.current.location.search).toBe("");
  });

  it("removes the book parameter when a search replaces the book window", () => {
    const { result } = setup("/?book=7");

    act(() => result.current.query.searchFor("Herbert"));
    expect(result.current.location.search).toBe("?q=Herbert");
    expect(result.current.query.bookId).toBeNull();
  });

  it("drops the typed text on unmount instead of writing it", () => {
    const { result, unmount } = setup("/");
    act(() => result.current.query.setSearch("late"));

    unmount();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    // Nothing is written after the hook is gone: the location stays where it was.
    expect(result.current.location.search).toBe("");
  });
});
