import { createRef } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "../i18n/I18nContext";
import { ScanSaveBar } from "./ScanSaveBar";

function setup(props: Partial<Parameters<typeof ScanSaveBar>[0]> = {}) {
  const handlers = { onSave: vi.fn(), onShowPending: vi.fn(), onAddOwned: vi.fn() };
  const barProps = {
    barRef: createRef<HTMLDivElement>(),
    count: 2,
    saving: false,
    saveError: "",
    pendingCount: 0,
    ownedCount: 0,
    pendingLookups: 0,
    ...handlers,
    ...props,
  };
  const ui = (p: typeof barProps) => (
    <I18nProvider>
      <ScanSaveBar {...p} />
    </I18nProvider>
  );
  const utils = render(ui(barProps));
  return { ...handlers, rerender: (next: Partial<typeof barProps>) => utils.rerender(ui({ ...barProps, ...next })) };
}

describe("ScanSaveBar: books not validated yet", () => {
  it("says one book is not added, and tapping the line shows them", async () => {
    const { onShowPending } = setup({ pendingCount: 1 });
    const line = screen.getByRole("button", { name: "1 book not validated yet: not added" });
    await userEvent.click(line);
    expect(onShowPending).toHaveBeenCalledTimes(1);
  });

  it("says how many books are not added", () => {
    setup({ pendingCount: 3 });
    expect(screen.getByRole("button", { name: "3 books not validated yet: not added" })).toBeInTheDocument();
  });

  it("hides the line when every book is validated", () => {
    setup({ pendingCount: 0 });
    expect(screen.queryByText(/not validated yet/)).toBeNull();
  });
});

describe("ScanSaveBar: the save button", () => {
  it("labels the validated books", () => {
    setup({ count: 2 });
    expect(screen.getByRole("button", { name: "Add 2 validated books to library" })).toBeEnabled();
    cleanup();
    setup({ count: 1 });
    expect(screen.getByRole("button", { name: "Add 1 validated book to library" })).toBeEnabled();
  });

  it("is disabled with no validated book", () => {
    setup({ count: 0 });
    expect(screen.getByRole("button", { name: "Add 0 validated books to library" })).toBeDisabled();
  });
});

describe("ScanSaveBar: asking before adding", () => {
  it("asks first, and does not save on the tap", async () => {
    const { onSave } = setup({ count: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Add 2 validated books to library" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Add these 2 validated books to your library?" })).toBeInTheDocument();
    expect(screen.getByText("Add these 2 validated books to your library?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add 2 validated books to library" })).toBeNull();
  });

  it("saves once when confirmed, and closes the question", async () => {
    const { onSave } = setup({ count: 1 });
    await userEvent.click(screen.getByRole("button", { name: "Add 1 validated book to library" }));
    expect(screen.getByRole("button", { name: "Yes, add" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Yes, add" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("cancels without saving, and brings the save button back", async () => {
    const { onSave } = setup({ count: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Add 2 validated books to library" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByRole("button", { name: "Add 2 validated books to library" })).toBeEnabled();
  });

  it("closes the question by itself when the list is emptied", async () => {
    const { rerender } = setup({ count: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Add 2 validated books to library" }));
    rerender({ count: 0 });
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("asks again on a retry after an error", async () => {
    const { onSave } = setup({ count: 1, saveError: "Could not save the books." });
    await userEvent.click(screen.getByRole("button", { name: "Retry: add 1 validated book to library" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Add this validated book to your library?" })).toBeInTheDocument();
  });
});
