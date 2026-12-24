import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/I18nContext";
import { AiError } from "../services/shelfAi";
import type { ShelfMatch } from "../services/shelfSearch";
import { BatchScanPage } from "./BatchScanPage";

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const defaults = { enabled: false, consent: false, source: "shared", ownKey: "", model: "haiku" };
  let settings: Record<string, unknown> = { ...defaults };
  const ai = {
    get: () => settings,
    set: (changes: Record<string, unknown>) => {
      settings = { ...settings, ...changes };
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset: () => {
      settings = { ...defaults };
    },
  };
  return {
    ai,
    updateAi: vi.fn((changes: Record<string, unknown>) => ai.set(changes)),
    readDevice: vi.fn(),
    readAi: vi.fn(),
    quick: vi.fn(),
    thorough: vi.fn(),
    lookup: vi.fn(),
  };
});

vi.mock("../aiSettings", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    getAiSettings: mocks.ai.get,
    updateAiSettings: mocks.updateAi,
    useAiSettings: () => useSyncExternalStore(mocks.ai.subscribe, mocks.ai.get),
  };
});
vi.mock("../components/AiConsentDialog", async () => {
  const { createElement } = await import("react");
  return {
    AiConsentDialog: ({ open, onAccept, onCancel }: { open: boolean; onAccept: () => void; onCancel: () => void }) =>
      open
        ? createElement(
            "div",
            { role: "dialog" },
            createElement("button", { onClick: onAccept }, "Accept consent"),
            createElement("button", { onClick: onCancel }, "Cancel consent")
          )
        : null,
  };
});
vi.mock("../services/shelfDeviceReader", () => ({ prepareShelfReader: vi.fn(), readShelfOnDevice: mocks.readDevice }));
vi.mock("../services/shelfAi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/shelfAi")>()),
  readShelfWithAi: mocks.readAi,
}));
vi.mock("../services/shelfSearch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/shelfSearch")>()),
  createShelfSearcher: () => ({ learn: vi.fn(), quick: mocks.quick, thorough: mocks.thorough }),
}));
vi.mock("../services/bookLookup", () => ({ lookupBookReport: mocks.lookup }));
vi.mock("../hooks/useLibraryData", () => ({ useLibraryData: () => ({ books: [], addBooks: vi.fn() }) }));
vi.mock("../hooks/useBarcodeScanner", () => ({
  useBarcodeScanner: () => ({
    error: "",
    hint: "",
    isStarting: false,
    torchAvailable: false,
    torchOn: false,
    toggleTorch: vi.fn(),
    restart: vi.fn(),
  }),
}));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ isAdmin: false }) }));

const ISBN = "9782344059487";
const sure: ShelfMatch = { confidence: "sure", candidates: [{ isbn: ISBN, title: "Goetz", french: true, score: 1 }] };
const none: ShelfMatch = { confidence: "none", candidates: [] };
const never = () => new Promise<never>(() => {});
const aborted = (signal: AbortSignal | undefined) =>
  new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError"))));

function renderPage() {
  render(
    <MemoryRouter>
      <I18nProvider>
        <BatchScanPage />
      </I18nProvider>
    </MemoryRouter>
  );
}

const choosePhoto = (...names: string[]) => {
  const input = screen.getByTestId("shelf-file-input");
  fireEvent.change(input, { target: { files: names.map((name) => new File(["x"], name, { type: "image/jpeg" })) } });
};

describe("BatchScanPage (shelf photos)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The batch is kept in localStorage: each test starts with an empty one.
    localStorage.clear();
    mocks.ai.reset();
    mocks.readDevice.mockResolvedValue(undefined);
    mocks.readAi.mockResolvedValue(undefined);
    mocks.quick.mockResolvedValue(none);
    mocks.thorough.mockResolvedValue(none);
    mocks.lookup.mockResolvedValue({ result: { title: "Goetz" }, trace: [] });
  });

  it("lists each spine as it is read, and sums up when the photo is done", async () => {
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a", image: "data:a" }, { id: "b", image: "data:b" }]);
      events.onReading?.("a");
      events.onRead("a", [{ title: "GOETZ FANE" }]);
      events.onRead("b", []);
    });
    mocks.quick.mockResolvedValue(sure);
    renderPage();

    choosePhoto("shelf.jpg");

    expect(await screen.findByText("Goetz")).toBeInTheDocument();
    expect(await screen.findByText("Done: 1 found, 0 to choose, 0 not found, 0 already in the batch, 1 unreadable.")).toBeInTheDocument();
  });

  it("stops the scan, keeps what was read, and does not read the rest", async () => {
    mocks.readDevice.mockImplementation((_photo, events) => {
      events.onSpines([{ id: "a" }, { id: "b" }]);
      events.onRead("a", [{ title: "GOETZ FANE" }]);
      return aborted(events.signal);
    });
    mocks.quick.mockImplementation(never);
    renderPage();

    choosePhoto("shelf.jpg");
    expect(await screen.findByText("1/2 read · 0 found")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Stop/ }));

    expect(await screen.findByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Shelf scan" })).getByRole("status")).toHaveTextContent(
      /^Stopped: 0 found, 0 to choose, 1 not found/
    );
    expect(screen.getAllByText(/GOETZ FANE/).length).toBeGreaterThan(0);
    expect(screen.getByText("Stopped", { selector: "span" })).toBeInTheDocument();
  });

  it("asks for consent before the first AI reading, and keeps the switch off when refused", async () => {
    renderPage();
    await userEvent.click(screen.getByRole("switch"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Cancel consent" }));
    expect(mocks.updateAi).not.toHaveBeenCalled();
    expect(screen.getByRole("switch")).not.toBeChecked();

    await userEvent.click(screen.getByRole("switch"));
    await userEvent.click(screen.getByRole("button", { name: "Accept consent" }));
    expect(mocks.updateAi).toHaveBeenLastCalledWith({ consent: true, enabled: true });
    expect(screen.getByRole("switch")).toBeChecked();
    expect(screen.getByRole("link")).toHaveAttribute("href", "/settings");
  });

  it("reads with Claude when it is on and consented", async () => {
    mocks.ai.set({ enabled: true, consent: true });
    mocks.readAi.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a" }]);
      events.onRead("a", [{ title: "GOETZ FANE" }]);
    });
    mocks.quick.mockResolvedValue(sure);
    renderPage();

    choosePhoto("shelf.jpg");
    expect(await screen.findByText("Goetz")).toBeInTheDocument();
    expect(mocks.readAi).toHaveBeenCalledTimes(1);
    expect(mocks.readDevice).not.toHaveBeenCalled();
  });

  it("reads on the device when Claude fails before reading anything", async () => {
    mocks.ai.set({ enabled: true, consent: true });
    mocks.readAi.mockRejectedValue(new AiError("quota"));
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a" }]);
      events.onRead("a", [{ title: "GOETZ FANE" }]);
    });
    mocks.quick.mockResolvedValue(sure);
    renderPage();

    choosePhoto("shelf.jpg");

    expect(await screen.findByText(/Read on this device instead\./)).toBeInTheDocument();
    expect(await screen.findByText("Goetz")).toBeInTheDocument();
    expect(mocks.readAi).toHaveBeenCalledTimes(1);
    expect(mocks.readDevice).toHaveBeenCalledTimes(1);
  });

  it("does not read on the device after the user stopped Claude", async () => {
    mocks.ai.set({ enabled: true, consent: true });
    mocks.readAi.mockImplementation((_photo, events) => {
      events.onSpines([{ id: "a" }]);
      return aborted(events.signal);
    });
    renderPage();

    choosePhoto("shelf.jpg");
    expect(await screen.findByText("0/1 read · 0 found")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Stop/ }));

    expect(await screen.findByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(mocks.readDevice).not.toHaveBeenCalled();
  });

  it("reads several photos one after another, with their number", async () => {
    // The first photo is done at once; the second one waits, so its number stays on screen.
    mocks.readDevice.mockResolvedValueOnce(undefined).mockImplementation((_photo, events) => aborted(events.signal));
    renderPage();

    choosePhoto("one.jpg", "two.jpg");
    expect(await screen.findByText("Photo 2/2")).toBeInTheDocument();
    expect(mocks.readDevice).toHaveBeenCalledTimes(2);
    await userEvent.click(screen.getByRole("button", { name: /Stop/ }));
    expect(mocks.readDevice).toHaveBeenCalledTimes(2);
  });

  it("hides the camera column during a scan, keeps the video, and shows the message once above the progress", async () => {
    mocks.readDevice.mockRejectedValue(new Error("boom"));
    // The page logs the failure on purpose: keep the test output quiet.
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderPage();
    const column = document.querySelector("video")?.closest("div.sticky") as HTMLElement;
    expect(column).not.toHaveClass("hidden");

    choosePhoto("shelf.jpg");
    const message = "The photo could not be analysed: boom";
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getAllByText(message)).toHaveLength(1);
    expect(column).toHaveClass("hidden", "lg:block");
    // The video stays mounted: the camera comes back as it was.
    expect(document.querySelector("video")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(column).not.toHaveClass("hidden");
    expect(screen.getAllByText(message)).toHaveLength(1);
  });

  it("shows the To review list once a photo is done, even after the Rescan tab was open", async () => {
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a" }]);
      events.onRead("a", [{ title: "GOETZ FANE" }]);
    });
    mocks.quick.mockResolvedValue(sure);
    renderPage();
    await userEvent.click(screen.getByRole("tab", { name: /Rescan/ }));
    expect(screen.getByRole("tab", { name: /Rescan/ })).toHaveAttribute("aria-selected", "true");

    choosePhoto("shelf.jpg");
    expect(await screen.findByText("Done: 1 found, 0 to choose, 0 not found, 0 already in the batch, 0 unreadable.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /To review/ })).toHaveAttribute("aria-selected", "true");
  });
});
