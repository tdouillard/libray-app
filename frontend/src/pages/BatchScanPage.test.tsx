import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { LANG_KEY } from "hub/kit";
import { setLanguage } from "../i18n";
import { I18nProvider } from "../i18n/I18nContext";
import { DRAFT_KEY } from "../services/batchDraft";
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
    available: { value: true },
    readDevice: vi.fn(),
    readAi: vi.fn(),
    quick: vi.fn(),
    thorough: vi.fn(),
    lookup: vi.fn(),
    /** The library: its books (by ISBN, title and volume) and the save. */
    library: { books: [] as Array<{ isbn: string; title: string; volume: string }>, addBooks: vi.fn() },
    auth: { isAdmin: false, user: undefined as { id: string } | undefined },
    /** The page's barcode scanner: its callback, and whether it runs at each render. */
    scan: { onIsbn: undefined as ((isbn: string) => void) | undefined, active: [] as boolean[] },
    /** The barcode scanner of the replace dialog: its callback. */
    dialogScan: { onIsbn: undefined as ((isbn: string) => void) | undefined },
    /** The catalogue search of the replace dialog. */
    search: vi.fn(),
  };
});

vi.mock("../aiSettings", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    get AI_READING_AVAILABLE() {
      return mocks.available.value;
    },
    getAiSettings: mocks.ai.get,
    useAiSettings: () => useSyncExternalStore(mocks.ai.subscribe, mocks.ai.get),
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
vi.mock("../hooks/useLibraryData", () => ({ useLibraryData: () => mocks.library }));
vi.mock("../services/catalogueSearch", () => ({ searchCatalogues: (text: string, options: unknown) => mocks.search(text, options) }));
vi.mock("../hooks/useBarcodeScanner", () => ({
  useBarcodeScanner: (options: { active: boolean; continuous?: boolean; onIsbn: (isbn: string) => void }) => {
    // The page's scanner is the continuous one; the scanner of a replace dialog is not.
    if (options.continuous) {
      mocks.scan.onIsbn = options.onIsbn;
      mocks.scan.active.push(options.active);
    } else {
      mocks.dialogScan.onIsbn = options.onIsbn;
    }
    return {
      error: "",
      hint: "",
      isStarting: false,
      torchAvailable: false,
      torchOn: false,
      toggleTorch: vi.fn(),
      restart: vi.fn(),
    };
  },
}));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => mocks.auth }));

const ISBN = "9782344059487";
const sure: ShelfMatch = { confidence: "sure", candidates: [{ isbn: ISBN, title: "Goetz", french: true, score: 1 }] };
const none: ShelfMatch = { confidence: "none", candidates: [] };
const never = () => new Promise<never>(() => {});
const aborted = (signal: AbortSignal | undefined) =>
  new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError"))));

function renderPage() {
  return render(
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
    mocks.library.books = [];
    mocks.library.addBooks.mockResolvedValue(undefined);
    mocks.auth.user = undefined;
    mocks.scan.onIsbn = undefined;
    mocks.scan.active = [];
    mocks.dialogScan.onIsbn = undefined;
    mocks.search.mockImplementation(() => new Promise(() => {}));
    mocks.ai.reset();
    mocks.available.value = true;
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
    expect(await screen.findByText("Done: 1 found, 1 without text, skipped.")).toBeInTheDocument();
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
      /^Stopped: 0 found, 1 not found/
    );
    expect(screen.getAllByText(/GOETZ FANE/).length).toBeGreaterThan(0);
    expect(within(screen.getByRole("region", { name: "Shelf scan" })).getByText("Stopped", { selector: "span" })).toBeInTheDocument();
  });

  it("does not suggest AI reading when it is off", () => {
    renderPage();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(/Anthropic|Claude/)).toBeNull();
  });

  it("says the photo is sent to Anthropic, with a link to the settings, when AI reading is on", () => {
    mocks.ai.set({ enabled: true, consent: true });
    renderPage();
    expect(screen.getByText(/The photo is sent to Anthropic/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "AI settings" })).toHaveAttribute("href", "/settings");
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

  it("reads on the device when AI reading is not available, even if the user had turned it on", async () => {
    mocks.available.value = false;
    mocks.ai.set({ enabled: true, consent: true });
    renderPage();
    expect(screen.queryByText(/Anthropic/)).toBeNull();

    choosePhoto("shelf.jpg");
    await vi.waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    expect(mocks.readAi).not.toHaveBeenCalled();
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
    // The message belonged to the panel: it goes with the panel.
    expect(screen.queryByText(message)).toBeNull();
  });

  it("keeps the photo buttons enabled during a scan, and queues another photo behind it", async () => {
    mocks.readDevice.mockImplementation(never);
    renderPage();

    choosePhoto("one.jpg");
    expect(await screen.findByRole("region", { name: "Shelf scan" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Shelf photo/ })).toBeEnabled();
    // Twice: the column of the camera and the row above the panels, which the phone shows.
    for (const button of screen.getAllByRole("button", { name: /From my photos/ })) expect(button).toBeEnabled();

    // The row above the panels takes another photo too.
    choosePhoto("two.jpg");
    expect(await screen.findByText("Photo 2/2")).toBeInTheDocument();
    expect(screen.getByText("Waiting for its turn")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add another photo/ })).toBeEnabled();
    expect(mocks.readDevice).toHaveBeenCalledTimes(1);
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
    expect(await screen.findByText("Done: 1 found.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /To review/ })).toHaveAttribute("aria-selected", "true");
  });

  it("says how many books the app picked for the user, above the save button", async () => {
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a" }]);
      events.onRead("a", [{ title: "GOETZ FANE" }]);
    });
    mocks.quick.mockResolvedValue({ confidence: "likely", candidates: [{ isbn: ISBN, title: "Goetz", french: true, score: 1 }] });
    renderPage();

    choosePhoto("shelf.jpg");

    const notice = await screen.findByRole("button", { name: "1 auto-selected: check them before saving" });
    // Tapping it goes to the list to review, where the picked book is.
    await userEvent.click(notice);
    expect(screen.getByRole("button", { name: "Add 1 book to library" })).toBeEnabled();
  });
});

const ISBN_ROW = "9782344059487";
const savedBook = (over: Record<string, unknown> = {}) => ({
  id: "1",
  isbn: ISBN_ROW,
  kind: "BD",
  status: "found",
  owned: false,
  confirmed: false,
  title: "Goetz",
  ...over,
});
/** The draft the page writes, as the page would find it on the next visit. */
const saveDraft = (main: unknown[], over: Record<string, unknown> = {}) =>
  localStorage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, userId: null, savedAt: Date.now(), main, rescan: [], ...over }));

describe("BatchScanPage (the batch is kept)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.library.books = [];
    mocks.library.addBooks.mockResolvedValue(undefined);
    mocks.auth.user = undefined;
    mocks.scan.onIsbn = undefined;
    mocks.readDevice.mockResolvedValue(undefined);
    mocks.readAi.mockResolvedValue(undefined);
    mocks.quick.mockResolvedValue(none);
    mocks.thorough.mockResolvedValue(none);
    mocks.lookup.mockResolvedValue({ result: { title: "Goetz" }, trace: [] });
  });

  afterEach(() => {
    window.localStorage.removeItem(LANG_KEY);
    setLanguage("en");
  });

  it("keeps the batch when the page is left, and brings it back on the next visit", async () => {
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a" }]);
      events.onRead("a", [{ title: "GOETZ FANE" }]);
    });
    mocks.quick.mockResolvedValue(sure);
    const first = renderPage();
    choosePhoto("shelf.jpg");
    expect(await screen.findByText("Goetz")).toBeInTheDocument();
    first.unmount();

    renderPage();
    expect(await screen.findByText("1 book from your last scan is back.")).toBeInTheDocument();
    expect(screen.getByText("Goetz")).toBeInTheDocument();
  });

  it("says the batch of the last visit is back, and asks once in place before clearing it", async () => {
    saveDraft([savedBook()]);
    renderPage();
    expect(await screen.findByText("1 book from your last scan is back.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Clear the list" }));
    expect(screen.getByText("Remove every book from the list?")).toBeInTheDocument();
    expect(screen.getByText("Goetz")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Goetz")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Clear the list" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, clear the list" }));
    expect(screen.queryByText("Goetz")).toBeNull();
    expect(screen.queryByText(/is back\./)).toBeNull();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("dismisses the notice and keeps the batch", async () => {
    saveDraft([savedBook()]);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(screen.queryByText(/is back\./)).toBeNull();
    expect(screen.getByText("Goetz")).toBeInTheDocument();
  });

  it("does not show the batch of another account, and deletes it", () => {
    mocks.auth.user = { id: "u2" };
    saveDraft([savedBook()], { userId: "u1" });
    renderPage();
    expect(screen.queryByText(/is back\./)).toBeNull();
    expect(screen.queryByText("Goetz")).toBeNull();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("looks up again, once, a book whose lookup the reload cut short", async () => {
    saveDraft([savedBook({ status: "loading", title: undefined })]);
    renderPage();
    expect(await screen.findByText("Goetz")).toBeInTheDocument();
    expect(mocks.lookup).toHaveBeenCalledTimes(1);
    expect(mocks.lookup).toHaveBeenCalledWith(ISBN_ROW, { kind: "BD" });
  });

  it("leaves out the books the library already has, until they are added for this batch", async () => {
    mocks.library.books = [{ isbn: ISBN_ROW, title: "Goetz", volume: "" }];
    mocks.readDevice.mockImplementation(async (_photo, events) => {
      events.onSpines([{ id: "a" }]);
      events.onRead("a", [{ title: "GOETZ FANE" }]);
    });
    mocks.quick.mockResolvedValue(sure);
    renderPage();
    choosePhoto("shelf.jpg");

    expect(await screen.findByText("Owned")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add 0 books to library" })).toBeDisabled();
    expect(screen.getByText("1 book already in your library: not added")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Add them too" }));
    expect(screen.queryByText(/already in your library/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Add 1 book to library" }));

    expect(mocks.library.addBooks).toHaveBeenCalledTimes(1);
    expect(mocks.library.addBooks.mock.calls[0][0]).toEqual([expect.objectContaining({ isbn: ISBN_ROW })]);
    expect(await screen.findByRole("link", { name: "View library" })).toBeInTheDocument();
  });

  it("says the whole main controls in French, with no English left", async () => {
    window.localStorage.setItem(LANG_KEY, "fr");
    saveDraft([savedBook({ kind: "Book" })]);
    renderPage();

    expect(await screen.findByText("1 livre de votre dernier scan est revenu.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ajouter 1 livre à la bibliothèque" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "À vérifier (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "📖 Livre" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Relancer/ })).toBeInTheDocument();
    const text = document.body.textContent ?? "";
    for (const english of ["Restart", "Apply to all", "New scans", "To review", "Type ISBN", "Validate", "Rescan later", "Remove", "Add 1 book"]) {
      expect(text).not.toContain(english);
    }
  });

  it("announces a barcode with its title once it is looked up, and a repeated one as already in the batch", async () => {
    renderPage();
    act(() => mocks.scan.onIsbn?.(ISBN_ROW));
    expect(await screen.findByText("Goetz added")).toHaveAttribute("aria-live", "polite");

    act(() => mocks.scan.onIsbn?.(ISBN_ROW));
    expect(screen.getByText("Already in this batch")).toHaveAttribute("aria-live", "polite");
    // Said once: the title is not repeated on the next render.
    expect(screen.queryByText("Goetz added")).toBeNull();
  });
});

describe("BatchScanPage (replacing a book)", () => {
  const OTHER = "9780306406157";

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.library.books = [];
    mocks.auth.user = undefined;
    mocks.scan.onIsbn = undefined;
    mocks.scan.active = [];
    mocks.dialogScan.onIsbn = undefined;
    mocks.search.mockImplementation(() => new Promise(() => {}));
    mocks.lookup.mockImplementation(async (isbn: string) => ({ result: { title: isbn === OTHER ? "Other book" : "Goetz" }, trace: [] }));
  });

  /** A batch as the draft of the page keeps it: here, a row of a shelf photo that waits for the user to choose. */
  const keepChoiceRow = () =>
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        version: 1,
        userId: null,
        savedAt: Date.now(),
        main: [
          {
            id: "c1",
            isbn: "",
            kind: "BD",
            status: "choose",
            owned: false,
            confirmed: false,
            source: "shelf",
            title: "STRIKE",
            detected: "STRIKE",
            candidates: [{ isbn: ISBN, title: "Strike", french: true, score: 1 }],
          },
        ],
        rescan: [],
      })
    );

  it("replaces the book of a row with the barcode read in the dialog: the row takes it, and no row is added", async () => {
    renderPage();
    act(() => mocks.scan.onIsbn?.(ISBN));
    expect(await screen.findByText("Goetz")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Replace" }));
    await userEvent.click(screen.getByRole("button", { name: "Scan the barcode" }));
    act(() => mocks.dialogScan.onIsbn?.(OTHER));

    expect(await screen.findByText("Other book")).toBeInTheDocument();
    expect(screen.getAllByTestId("scanned-row")).toHaveLength(1);
    expect(screen.queryByRole("dialog", { name: "Replace this book" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("scanner-file-input")).not.toBeInTheDocument();
    expect(mocks.lookup).toHaveBeenLastCalledWith(OTHER, expect.anything());
  });

  it("pauses the camera of the page while the replace dialog is open, adds no row meanwhile, and starts it again after", async () => {
    renderPage();
    act(() => mocks.scan.onIsbn?.(ISBN));
    await screen.findByText("Goetz");
    expect(mocks.scan.active.at(-1)).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(screen.getByRole("dialog", { name: "Replace this book" })).toBeInTheDocument();
    expect(mocks.scan.active.at(-1)).toBe(false);
    expect(screen.getAllByTestId("scanned-row")).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Replace this book" })).not.toBeInTheDocument();
    expect(mocks.scan.active.at(-1)).toBe(true);
    expect(screen.getAllByTestId("scanned-row")).toHaveLength(1);
  });

  it("keeps the camera off during the dialog's barcode scan, which replaces the row and no other", async () => {
    renderPage();
    act(() => mocks.scan.onIsbn?.(ISBN));
    await screen.findByText("Goetz");
    await userEvent.click(screen.getByRole("button", { name: "Replace" }));
    await userEvent.click(screen.getByRole("button", { name: "Scan the barcode" }));
    expect(mocks.scan.active.at(-1)).toBe(false);

    act(() => mocks.dialogScan.onIsbn?.(OTHER));
    expect(await screen.findByText("Other book")).toBeInTheDocument();
    expect(screen.getAllByTestId("scanned-row")).toHaveLength(1);
    expect(screen.queryByRole("dialog", { name: "Replace this book" })).not.toBeInTheDocument();
    expect(mocks.scan.active.at(-1)).toBe(true);
  });

  it("starts the camera again when the replaced row disappears while the dialog is open", async () => {
    renderPage();
    act(() => mocks.scan.onIsbn?.(ISBN));
    await screen.findByText("Goetz");
    await userEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(mocks.scan.active.at(-1)).toBe(false);

    // The row goes (here: removed from the list behind the dialog): there is nothing to replace any more.
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByRole("dialog", { name: "Replace this book" })).not.toBeInTheDocument();
    expect(screen.queryAllByTestId("scanned-row")).toHaveLength(0);
    expect(mocks.scan.active.at(-1)).toBe(true);
  });

  it("the search field of a row opens the replace dialog with its text, and searches it at once; the row is kept", async () => {
    keepChoiceRow();
    renderPage();
    const rowField = screen.getByRole("textbox", { name: "Text to search" });
    await userEvent.clear(rowField);
    await userEvent.type(rowField, "Strike Ross{Enter}");

    const dialog = screen.getByRole("dialog", { name: "Replace this book" });
    expect(within(dialog).getByRole("textbox")).toHaveValue("Strike Ross");
    expect(mocks.search).toHaveBeenCalledWith("Strike Ross", expect.anything());
    expect(screen.getAllByTestId("scanned-row")).toHaveLength(1);
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("the replace dialog of a choice row starts with the text read on its spine, and searches it when asked", async () => {
    keepChoiceRow();
    renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Replace" }));
    const dialog = screen.getByRole("dialog", { name: "Replace this book" });
    expect(within(dialog).getByRole("textbox")).toHaveValue("STRIKE");
    expect(mocks.search).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Search" }));
    expect(mocks.search).toHaveBeenCalledWith("STRIKE", expect.anything());
  });
});
