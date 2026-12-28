import { StrictMode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "../i18n/I18nContext";
import type { PhotoRef } from "../services/scanStore";
import { ScanPhotoDialog } from "./ScanPhotoDialog";

const photo: PhotoRef = { id: "p1", lot: 1, n: 1 };
const blob = new Blob(["jpeg"], { type: "image/jpeg" });
const MISSING = "This photo is no longer on this device.";

/** A load that waits for the test to answer it. */
function deferred() {
  let answer!: (value: Blob | null) => void;
  const load = vi.fn(() => new Promise<Blob | null>((resolve) => (answer = resolve)));
  return { load, answer: (value: Blob | null) => answer(value) };
}

function setup(load: (id: string) => Promise<Blob | null>, onClose = vi.fn(), ref: PhotoRef = photo) {
  const utils = render(
    <I18nProvider>
      <ScanPhotoDialog photo={ref} load={load} onClose={onClose} />
    </I18nProvider>
  );
  return { ...utils, onClose };
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:photo-1");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  // The dialog frees its URL when it unmounts: that happens before the mocks go, or the cleanup would fail.
  cleanup();
  // jsdom has no object URLs: the mocks are put back as they were.
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
});

describe("ScanPhotoDialog: the frame", () => {
  it("is titled with the lot and number, and closes with its close button", async () => {
    const load = vi.fn(() => new Promise<Blob | null>(() => {}));
    const { onClose } = setup(load);
    expect(screen.getByRole("dialog", { name: "Lot 1 · Photo 1" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with Escape, as the close button does", async () => {
    const { onClose } = setup(() => new Promise<Blob | null>(() => {}));
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("ScanPhotoDialog: the picture", () => {
  it("reads the photo of its id, and shows it through an object URL", async () => {
    const load = vi.fn(async () => blob);
    setup(load);
    const image = await screen.findByRole("img", { name: "Lot 1 · Photo 1" });
    expect(image).toHaveAttribute("src", "blob:photo-1");
    expect(image).toHaveClass("object-contain");
    expect(load).toHaveBeenCalledWith("p1");
    expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
  });

  it("shows a neutral placeholder while the photo is read", () => {
    const { load } = deferred();
    setup(load);
    expect(screen.getByTestId("scan-photo-loading")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
  });

  it("says the photo is missing when it is not kept", async () => {
    setup(async () => null);
    expect(await screen.findByText(MISSING)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("says the photo is missing when reading it fails", async () => {
    setup(() => Promise.reject(new Error("disk")));
    expect(await screen.findByText(MISSING)).toBeInTheDocument();
  });

  it("says the photo is missing when the picture cannot be shown", async () => {
    setup(async () => blob);
    fireEvent.error(await screen.findByRole("img", { name: "Lot 1 · Photo 1" }));
    expect(await screen.findByText(MISSING)).toBeInTheDocument();
  });
});

describe("ScanPhotoDialog: the object URL is freed", () => {
  it("frees it when the dialog is closed", async () => {
    const { unmount } = setup(async () => blob);
    await screen.findByRole("img");
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo-1");
  });

  it("drops an answer that comes after the dialog is closed: no URL is made, so none leaks", async () => {
    const { load, answer } = deferred();
    const { unmount } = setup(load);
    unmount();
    answer(blob);
    await Promise.resolve();
    await Promise.resolve();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it("frees the URL of the previous photo when another photo is opened", async () => {
    URL.createObjectURL = vi.fn().mockReturnValueOnce("blob:photo-1").mockReturnValueOnce("blob:photo-2");
    const load = vi.fn(async () => blob);
    const { rerender } = render(
      <I18nProvider>
        <ScanPhotoDialog photo={photo} load={load} onClose={vi.fn()} />
      </I18nProvider>
    );
    await screen.findByRole("img", { name: "Lot 1 · Photo 1" });
    rerender(
      <I18nProvider>
        <ScanPhotoDialog photo={{ id: "p2", lot: 1, n: 2 }} load={load} onClose={vi.fn()} />
      </I18nProvider>
    );
    expect(await screen.findByRole("img", { name: "Lot 1 · Photo 2" })).toHaveAttribute("src", "blob:photo-2");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo-1");
    expect(load).toHaveBeenLastCalledWith("p2");
  });

  it("reads the photo once, even when the parent passes a new load function at each render", async () => {
    const { rerender } = render(
      <I18nProvider>
        <ScanPhotoDialog photo={photo} load={async () => blob} onClose={vi.fn()} />
      </I18nProvider>
    );
    await screen.findByRole("img");
    const load = vi.fn(async () => blob);
    rerender(
      <I18nProvider>
        <ScanPhotoDialog photo={photo} load={load} onClose={vi.fn()} />
      </I18nProvider>
    );
    expect(load).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it("keeps one URL and frees none in StrictMode, where effects run twice", async () => {
    const load = vi.fn(async () => blob);
    const { unmount } = render(
      <StrictMode>
        <I18nProvider>
          <ScanPhotoDialog photo={photo} load={load} onClose={vi.fn()} />
        </I18nProvider>
      </StrictMode>
    );
    await screen.findByRole("img", { name: "Lot 1 · Photo 1" });
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});
