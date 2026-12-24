import { render, screen } from "@testing-library/react";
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
  choose: 0,
  notFound: 0,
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
    expect(screen.getByText("Reading 6/8 · Searching 4/8 · 3 found")).toBeInTheDocument();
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
      "Done: 2 found, 0 to choose, 1 not found, 0 already in the batch, 1 unreadable."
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
    expect(screen.getByText(/The first use downloads it to this device/)).toBeInTheDocument();
    expect(container.querySelector("ul")).toBeNull();
  });

  it("says Claude reads the photo when the AI reader is on", () => {
    setup(scanState({ phase: "preparing" }), "ai");
    expect(screen.getByText("Claude is reading the photo…")).toBeInTheDocument();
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
});
