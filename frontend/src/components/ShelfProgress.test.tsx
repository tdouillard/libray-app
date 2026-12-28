import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "../i18n/I18nContext";
import type { ShelfScanState } from "../services/shelfScan";
import { ShelfProgress } from "./ShelfProgress";

const base: ShelfScanState = {
  phase: "running",
  items: [],
  total: 0,
  read: 0,
  searched: 0,
  found: 0,
  likely: 0,
  choose: 0,
  notFound: 0,
  errors: 0,
  duplicate: 0,
  ignored: 0,
};
const scanState = (changes: Partial<ShelfScanState>): ShelfScanState => ({ ...base, ...changes });

function setup(state: ShelfScanState, reader: "ai" | "device" = "device") {
  const onStop = vi.fn();
  const onClose = vi.fn();
  const { container } = render(
    <I18nProvider>
      <ShelfProgress state={state} reader={reader} onStop={onStop} onClose={onClose} />
    </I18nProvider>
  );
  return { onStop, onClose, container };
}

describe("ShelfProgress", () => {
  it("gives the counts on one title line and the progress of both reading and searching", () => {
    setup(
      scanState({
        total: 8,
        read: 6,
        searched: 4,
        found: 3,
        items: [
          { id: "a", text: "Goetz", status: "found" },
          { id: "b", text: "", status: "waiting" },
        ],
      })
    );
    expect(screen.getByText("6/8 read · 3 found")).toBeInTheDocument();
    const bar = screen.getByRole("progressbar", { name: "Shelf scan progress" });
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    // (6 read + 4 searched) out of 2 × 8 steps.
    expect(bar).toHaveAttribute("aria-valuenow", "63");
  });

  it("shows one row per spine, with its text (or a dot while unread) and a written status", () => {
    setup(
      scanState({
        total: 3,
        items: [
          { id: "a", text: "Goetz", status: "found" },
          { id: "b", text: "Asterix", status: "choose" },
          { id: "c", text: "", status: "reading" },
        ],
      })
    );
    expect(screen.getByText("Goetz").closest("li")).toHaveTextContent("Found");
    expect(screen.getByText("Asterix").closest("li")).toHaveTextContent("To choose");
    expect(screen.getByText("…").closest("li")).toHaveTextContent("Reading");
  });

  it("stops the scan from the Stop button while it runs", async () => {
    const { onStop, onClose } = setup(scanState({ total: 1 }));
    await userEvent.click(screen.getByRole("button", { name: /Stop/ }));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("offers Close with the final summary once the scan is over", async () => {
    const { onClose } = setup(
      scanState({ phase: "done", total: 3, read: 3, searched: 3, found: 2, notFound: 1, ignored: 1, items: [{ id: "a", text: "x", status: "found" }] })
    );
    expect(screen.queryByRole("button", { name: /Stop/ })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done: 2 found, 1 not found, 1 without text, skipped."
    );
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says so when the scan was stopped", () => {
    setup(scanState({ phase: "stopped", total: 2, found: 1, items: [{ id: "b", text: "", status: "stopped" }] }));
    expect(screen.getByRole("status")).toHaveTextContent(/^Stopped: 1 found/);
    expect(screen.getByText("Stopped", { selector: "span" })).toBeInTheDocument();
  });

  it("is indeterminate while preparing, and explains what the first use does", () => {
    const { container } = setup(scanState({ phase: "preparing" }), "device");
    const bar = screen.getByRole("progressbar", { name: "Shelf scan progress" });
    expect(bar).not.toHaveAttribute("aria-valuenow");
    expect(screen.getByText("Reading your photo")).toBeInTheDocument();
    expect(screen.queryByText(/Reading 0\/0/)).toBeNull();
    expect(screen.getByText(/The first use downloads it to this device/)).toBeInTheDocument();
    expect(container.querySelector("ul")).toBeNull();
  });

  it("folds the spines once the scan is over, closed by default, with the count in the summary", () => {
    const { container } = setup(
      scanState({
        phase: "done",
        total: 2,
        read: 2,
        searched: 2,
        found: 1,
        notFound: 1,
        items: [
          { id: "a", text: "Goetz", status: "found" },
          { id: "b", text: "", status: "notFound" },
        ],
      })
    );
    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");
    expect(details?.querySelector("summary")).toHaveTextContent("Show the 2 spines");
    expect(details?.querySelectorAll("li")).toHaveLength(2);
    // The summary line stays outside the fold.
    expect(screen.getByRole("status")).toHaveTextContent(/^Done: 1 found/);
  });

  it("a spine whose search was refused is an error to search again, not a book not found", () => {
    setup(
      scanState({
        phase: "done",
        total: 2,
        read: 2,
        searched: 2,
        found: 1,
        errors: 1,
        items: [
          { id: "a", text: "Goetz", status: "found" },
          { id: "b", text: "Strike", status: "error" },
        ],
      })
    );
    expect(screen.getByRole("status")).toHaveTextContent("1 to search again");
    expect(screen.getByText("Refused: search again")).toBeInTheDocument();
    expect(screen.queryByText("Not found")).not.toBeInTheDocument();
  });

  it("does not fold the list while the scan runs", () => {
    const { container } = setup(scanState({ total: 1, items: [{ id: "a", text: "Goetz", status: "reading" }] }));
    expect(container.querySelector("details")).toBeNull();
  });

  it("follows the spine being read inside its own list, until the user touches it", () => {
    const now = vi.spyOn(Date, "now");
    const items = (reading: string) => ({
      phase: "running" as const,
      total: 3,
      items: [
        { id: "a", text: "Goetz", status: "found" as const },
        { id: "b", text: "", status: reading === "b" ? ("reading" as const) : ("waiting" as const) },
        { id: "c", text: "", status: "waiting" as const },
      ],
    });
    now.mockReturnValue(100_000);
    const { container, rerender } = render(
      <I18nProvider>
        <ShelfProgress state={scanState(items("b"))} reader="device" onStop={vi.fn()} onClose={vi.fn()} />
      </I18nProvider>
    );
    const list = container.querySelector("ul") as HTMLUListElement;
    const row = container.querySelector('[data-status="reading"]') as HTMLElement;
    Object.defineProperty(row, "offsetTop", { configurable: true, value: 120 });
    Object.defineProperty(list, "scrollTop", { configurable: true, writable: true, value: 0 });

    rerender(
      <I18nProvider>
        <ShelfProgress state={scanState(items("b"))} reader="device" onStop={vi.fn()} onClose={vi.fn()} />
      </I18nProvider>
    );
    expect(list.scrollTop).toBe(120);

    // The user touches the list: for 5 seconds it does not move, then it follows again.
    list.scrollTop = 0;
    fireEvent.pointerDown(list);
    now.mockReturnValue(103_000);
    rerender(
      <I18nProvider>
        <ShelfProgress state={scanState(items("b"))} reader="device" onStop={vi.fn()} onClose={vi.fn()} />
      </I18nProvider>
    );
    expect(list.scrollTop).toBe(0);

    now.mockReturnValue(106_000);
    rerender(
      <I18nProvider>
        <ShelfProgress state={scanState(items("b"))} reader="device" onStop={vi.fn()} onClose={vi.fn()} />
      </I18nProvider>
    );
    expect(list.scrollTop).toBe(120);
    now.mockRestore();
  });

  it("says Claude reads the photo when the AI reader is on", () => {
    setup(scanState({ phase: "preparing" }), "ai");
    expect(screen.getByText("Claude is reading the photo…")).toBeInTheDocument();
  });

  it("shows the download of the reader with a bar that has its value", () => {
    setup(scanState({ phase: "preparing", stage: { step: "download", percent: 42 } }), "device");
    expect(screen.getByText("Downloading the reader (first time only): 42 %")).toBeInTheDocument();
    const bar = screen.getByRole("progressbar", { name: "Shelf scan progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "42");
    expect(bar.firstElementChild).toHaveStyle({ width: "42%" });
  });

  it("then says the books are looked for, with an indeterminate bar", () => {
    setup(scanState({ phase: "preparing", stage: { step: "search" } }), "device");
    expect(screen.getByText("Looking for the books on the photo")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Shelf scan progress" })).not.toHaveAttribute("aria-valuenow");
  });

  it("has a single live region, for the summary", () => {
    const { container } = setup(scanState({ total: 1, items: [{ id: "a", text: "Goetz", status: "found" }] }));
    expect(container.querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(container.querySelector("[aria-live]")).toHaveAttribute("aria-live", "polite");
  });

  it("shows the spine photo as a button that enlarges it", () => {
    setup(scanState({ total: 1, items: [{ id: "a", image: "data:image/jpeg;base64,AA", text: "Goetz", status: "found" }] }));
    expect(screen.getByRole("button", { name: "Enlarge the photo of the spine" }).querySelector("img")).toHaveAttribute(
      "src",
      "data:image/jpeg;base64,AA"
    );
  });

describe("ShelfProgress (auto-selected spines)", () => {
  it("shows a spine the app picked with its own status, and counts it with the found ones", () => {
    setup(
      scanState({
        total: 2,
        read: 2,
        found: 1,
        likely: 1,
        items: [
          { id: "a", text: "Goetz", status: "found" },
          { id: "b", text: "Asterix", status: "likely" },
        ],
      })
    );
    expect(screen.getByText("2/2 read · 2 found")).toBeInTheDocument();
    expect(screen.getByText("Asterix").closest("li")).toHaveTextContent("Auto-selected");
  });

  it("sums up the auto-selected spines after the found ones", () => {
    setup(
      scanState({
        phase: "done",
        total: 2,
        read: 2,
        searched: 2,
        found: 1,
        likely: 1,
        items: [
          { id: "a", text: "Goetz", status: "found" },
          { id: "b", text: "Asterix", status: "likely" },
        ],
      })
    );
    expect(screen.getByRole("status")).toHaveTextContent("Done: 1 found, 1 auto-selected.");
  });
});
});
