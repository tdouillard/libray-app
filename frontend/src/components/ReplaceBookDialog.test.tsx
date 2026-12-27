import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LANG_KEY } from "hub/kit";
import type { ReplaceResult, ScannedBook } from "../hooks/useScanBatch";
import { setLanguage } from "../i18n";
import { I18nProvider } from "../i18n/I18nContext";
import type { CatalogueSearchOptions, CatalogueSearchUpdate } from "../services/catalogueSearch";
import type { Candidate } from "../services/shelfSearch";
import { ReplaceBookDialog, TYPING_SEARCH_MS, type ReplaceBookDialogProps } from "./ReplaceBookDialog";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  /** The barcode scanner of the dialog: its callback, kept so that a test can read a barcode. */
  scan: { onIsbn: undefined as ((isbn: string) => void) | undefined, options: 0 },
}));

vi.mock("../services/catalogueSearch", () => ({ searchCatalogues: (text: string, options: CatalogueSearchOptions) => mocks.search(text, options) }));
vi.mock("../hooks/useBarcodeScanner", () => ({
  useBarcodeScanner: (options: { onIsbn: (isbn: string) => void }) => {
    mocks.scan.onIsbn = options.onIsbn;
    mocks.scan.options += 1;
    return {
      error: "",
      setError: vi.fn(),
      hint: "",
      isStarting: false,
      torchAvailable: false,
      torchOn: false,
      toggleTorch: vi.fn(),
      restart: vi.fn(),
      decodeImageFile: vi.fn(),
    };
  },
}));

const ISBN = "9782800115948";
const OTHER = "9782344059487";
const strike: Candidate = { isbn: ISBN, title: "Strike", series: "Jeremiah", volume: 13, author: "Ross", publisher: "Dupuis", year: 1988, french: true, score: 1 };
const edition: Candidate = { isbn: "9782800000001", title: "Strike", author: "Ross", publisher: "Poche", year: 1995, french: true, score: 0.5 };
const withEdition: Candidate = { ...strike, editions: [edition] };
const other: Candidate = { isbn: OTHER, title: "Goetz", author: "Fane", publisher: "Glénat", year: 2010, french: true, score: 0.8 };

/** A search that never answers, unless the test says so. */
const silent = () => new Promise<never>(() => {});

function setup(book: Partial<ScannedBook> = {}, props: Partial<ReplaceBookDialogProps> = {}, onPickResult: ReplaceResult = "replaced") {
  const entry: ScannedBook = {
    id: "1",
    isbn: ISBN,
    kind: "BD",
    status: "found",
    owned: false,
    confirmed: false,
    title: "Strike",
    author: "Ross",
    source: "shelf",
    detected: "STRIKE RoSS",
    spineImage: "data:image/jpeg;base64,SPINE",
    ...book,
  };
  const onPick = vi.fn((): ReplaceResult => onPickResult);
  const onClose = vi.fn();
  const onCameraBusy = vi.fn();
  render(
    <I18nProvider>
      <ReplaceBookDialog book={entry} onPick={onPick} onClose={onClose} onCameraBusy={onCameraBusy} {...props} />
    </I18nProvider>
  );
  return { onPick, onClose, onCameraBusy };
}

/** Lets the test answer the search it started, as the catalogues would. */
function answerable() {
  const searches: Array<{ text: string; options: CatalogueSearchOptions; resolve: (update: CatalogueSearchUpdate) => void; reject: (e: unknown) => void }> = [];
  mocks.search.mockImplementation(
    (text: string, options: CatalogueSearchOptions) =>
      new Promise<CatalogueSearchUpdate>((resolve, reject) => {
        searches.push({ text, options, resolve, reject });
        options.signal?.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError")));
      })
  );
  return searches;
}

const field = () => screen.getByRole("textbox");
const submit = () => userEvent.click(screen.getByRole("button", { name: "Search" }));

describe("ReplaceBookDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.scan.onIsbn = undefined;
    mocks.search.mockImplementation(silent);
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.removeItem(LANG_KEY);
    setLanguage("en");
  });

  it("is a dialog named after the replacement, with the photo of the spine and the current book", () => {
    setup();
    const dialog = screen.getByRole("dialog", { name: "Replace this book" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByRole("img", { name: "Photo of the spine" })).toHaveAttribute("src", "data:image/jpeg;base64,SPINE");
    expect(within(dialog).getByText("Current book")).toBeInTheDocument();
    expect(within(dialog).getByText("Strike")).toBeInTheDocument();
  });

  it("fills the search field with the text read on the spine, with its hint, and searches nothing until asked", () => {
    setup();
    expect(field()).toHaveValue("STRIKE RoSS");
    expect(field()).toHaveAccessibleDescription("Title, author or ISBN");
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("searches the text on submit", async () => {
    setup();
    await userEvent.clear(field());
    await userEvent.type(field(), "Strike Ross");
    await submit();
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search).toHaveBeenCalledWith("Strike Ross", expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("searches a typed text 500 ms after the typing stops, from 3 characters", () => {
    vi.useFakeTimers();
    setup({ detected: "" });
    fireEvent.change(field(), { target: { value: "Go" } });
    act(() => vi.advanceTimersByTime(TYPING_SEARCH_MS + 10));
    expect(mocks.search).not.toHaveBeenCalled();

    fireEvent.change(field(), { target: { value: "Goe" } });
    act(() => vi.advanceTimersByTime(TYPING_SEARCH_MS - 1));
    fireEvent.change(field(), { target: { value: "Goetz" } });
    act(() => vi.advanceTimersByTime(TYPING_SEARCH_MS - 1));
    expect(mocks.search).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search).toHaveBeenCalledWith("Goetz", expect.anything());
  });

  it("opened from the search field of a row, searches the text at once", () => {
    setup({ detected: "" }, { query: "Jeremiah Strike" });
    expect(mocks.search).toHaveBeenCalledWith("Jeremiah Strike", expect.anything());
    expect(field()).toHaveValue("Jeremiah Strike");
  });

  it("aborts the previous search when a new one starts, and the searches of a closed dialog", async () => {
    const searches = answerable();
    const { onClose } = setup();
    await userEvent.clear(field());
    await userEvent.type(field(), "Strike");
    await submit();
    await userEvent.clear(field());
    await userEvent.type(field(), "Goetz");
    await submit();
    expect(searches).toHaveLength(2);
    expect(searches[0].options.signal?.aborted).toBe(true);
    expect(searches[1].options.signal?.aborted).toBe(false);

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(searches[1].options.signal?.aborted).toBe(true);
  });

  it("shows the books as the catalogues answer, and says which are still searched and which did not answer", async () => {
    const searches = answerable();
    setup({ detected: "" }, { query: "Strike" });
    expect(screen.getByRole("status")).toHaveTextContent("Searching…");

    await act(async () => searches[0].options.onUpdate?.({ candidates: [strike], pending: ["BnF", "Inventaire"], failed: [] }));
    expect(screen.getByRole("status")).toHaveTextContent("Searching: BnF, Inventaire…");
    expect(screen.getByRole("button", { name: /Jeremiah · 13 · Strike.*Dupuis · 1988/ })).toBeInTheDocument();

    await act(async () => searches[0].options.onUpdate?.({ candidates: [strike, other], pending: ["Inventaire"], failed: ["BnF"] }));
    expect(screen.getByText("No answer from BnF.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Goetz.*Glénat/ })).toBeInTheDocument();

    await act(async () => searches[0].resolve({ candidates: [strike, other], pending: [], failed: ["BnF"] }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.getByText("No answer from BnF.")).toBeInTheDocument();
  });

  it("says nothing was found, and suggests the author or the barcode", async () => {
    const searches = answerable();
    setup({ detected: "" }, { query: "Zzzz" });
    await act(async () => searches[0].resolve({ candidates: [], pending: [], failed: [] }));
    expect(screen.getByRole("status")).toHaveTextContent("Nothing found. Try the author’s name, or scan the barcode.");
  });

  it("says the search failed when it cannot run", async () => {
    mocks.search.mockRejectedValueOnce(new Error("offline"));
    setup({ detected: "" }, { query: "Zzzz" });
    expect(await screen.findByText("The search failed. Try again.")).toBeInTheDocument();
  });

  it("replaces the book with the one tapped, and closes", async () => {
    const searches = answerable();
    const { onPick, onClose } = setup({ detected: "" }, { query: "Strike" });
    await act(async () => searches[0].resolve({ candidates: [strike], pending: [], failed: [] }));
    await userEvent.click(screen.getByRole("button", { name: /Jeremiah · 13 · Strike/ }));
    expect(onPick).toHaveBeenCalledWith(ISBN, strike);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers the other editions of a book one tap away, and replaces with the edition tapped", async () => {
    const searches = answerable();
    const { onPick } = setup({ detected: "" }, { query: "Strike" });
    await act(async () => searches[0].resolve({ candidates: [withEdition], pending: [], failed: [] }));
    const group = screen.getByRole("group", { name: "Other editions" });
    await userEvent.click(within(group).getByRole("button", { name: /Poche · 1995 · 9782800000001/ }));
    expect(onPick).toHaveBeenCalledWith(edition.isbn, edition);
  });

  it("keeps the dialog open and says so when the book is already in the batch", async () => {
    const searches = answerable();
    const { onClose } = setup({ detected: "" }, { query: "Strike" }, "duplicate");
    await act(async () => searches[0].resolve({ candidates: [strike], pending: [], failed: [] }));
    await userEvent.click(screen.getByRole("button", { name: /Jeremiah · 13 · Strike/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("This book is already in the batch.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("changes nothing on Cancel, on Close or on Escape", async () => {
    const { onPick, onClose } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("opens the barcode scanner for this book: the barcode read replaces the book and closes both windows", async () => {
    const { onPick, onClose, onCameraBusy } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Scan the barcode" }));
    expect(onCameraBusy).toHaveBeenLastCalledWith(true);
    expect(screen.getByTestId("scanner-file-input")).toBeInTheDocument();

    act(() => mocks.scan.onIsbn?.(OTHER));
    expect(onPick).toHaveBeenCalledWith(OTHER, undefined);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCameraBusy).toHaveBeenLastCalledWith(false);
  });

  it("says a barcode of a book already in the batch, and keeps the dialog open", async () => {
    const { onClose, onCameraBusy } = setup({}, {}, "duplicate");
    await userEvent.click(screen.getByRole("button", { name: "Scan the barcode" }));
    act(() => mocks.scan.onIsbn?.(OTHER));
    expect(screen.getByRole("alert")).toHaveTextContent("This book is already in the batch.");
    expect(screen.queryByTestId("scanner-file-input")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onCameraBusy).toHaveBeenLastCalledWith(false);
  });

  it("closes the barcode scanner on Escape, and keeps the dialog and its book", async () => {
    const { onPick, onClose, onCameraBusy } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Scan the barcode" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("scanner-file-input")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
    expect(onCameraBusy).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("dialog", { name: "Replace this book" })).toBeInTheDocument();
  });

  it("keeps the camera of the page off while its barcode scanner is open", async () => {
    const { onCameraBusy } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Scan the barcode" }));
    expect(onCameraBusy.mock.calls.map((c) => c[0])).toEqual([true]);
  });

  it("clears the search with its own button", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Clear the search" }));
    expect(field()).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Clear the search" })).not.toBeInTheDocument();
  });

  it("is the same dialog in French", () => {
    window.localStorage.setItem(LANG_KEY, "fr");
    render(
      <I18nProvider>
        <ReplaceBookDialog
          book={{ id: "1", isbn: ISBN, kind: "BD", status: "found", owned: false, confirmed: false, title: "Strike" }}
          onPick={() => "replaced"}
          onClose={() => {}}
          onCameraBusy={() => {}}
        />
      </I18nProvider>
    );
    expect(screen.getByRole("dialog", { name: "Remplacer ce livre" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Scanner le code-barres" })).toBeInTheDocument();
  });
});
