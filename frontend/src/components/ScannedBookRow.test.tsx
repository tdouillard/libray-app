import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LANG_KEY } from "hub/kit";
import type { ScannedBook } from "../hooks/useScanBatch";
import { setLanguage } from "../i18n";
import { I18nProvider } from "../i18n/I18nContext";
import type { PhotoRef } from "../services/scanStore";
import { ScannedBookRow } from "./ScannedBookRow";

const noop = () => {};
const entry: ScannedBook = {
  id: "1", isbn: "", kind: "BD", status: "choose", owned: false, confirmed: false, source: "shelf", title: "STRIKF", detected: "STRIKF",
  candidates: [{ isbn: "9782800115948", title: "Strike", series: "Jeremiah", volume: 13, publisher: "Dupuis", year: 1988, french: true, score: 1 }],
};

function setup(book: ScannedBook, variant: "main" | "rescan" = "main", onShowPhoto?: (photo: PhotoRef) => void) {
  const onChoose = vi.fn();
  const onSearch = vi.fn();
  const onReplace = vi.fn();
  const { container } = render(
    <I18nProvider>
      <ul>
        <ScannedBookRow
          book={book} variant={variant} onCycleKind={noop} onConfirm={noop} onRescan={noop} onMoveBack={noop} onRelookup={noop} onRemove={noop}
          onChoose={onChoose} onReplace={onReplace} onSearch={onSearch} onShowPhoto={onShowPhoto}
        />
      </ul>
    </I18nProvider>
  );
  return { container, onChoose, onSearch, onReplace };
}

describe("ScannedBookRow (shelf photo)", () => {
  it("lists the possible books and reports the choice", async () => {
    const { onChoose } = setup(entry);
    await userEvent.click(screen.getByRole("button", { name: /Jeremiah · 13 · Strike.*Dupuis · 1988/ }));
    expect(onChoose).toHaveBeenCalledWith("1", "9782800115948");
  });

  it("searches again with the corrected text", async () => {
    const { onSearch } = setup({ ...entry, status: "notFound", candidates: [] });
    const input = screen.getByRole("textbox");
    await userEvent.clear(input);
    await userEvent.type(input, "Jeremiah Strike{Enter}");
    expect(onSearch).toHaveBeenCalledWith("1", "Jeremiah Strike");
  });

  it("shows the photo of the spine, enlarged on tap", async () => {
    setup({ ...entry, spineImage: "data:image/jpeg;base64,AA" });
    const photo = screen.getByRole("button", { name: "Enlarge the photo of the spine" });
    expect(photo.querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,AA");
    await userEvent.click(photo);
    expect(await screen.findByRole("dialog", { name: "Enlarge the photo of the spine" })).toBeInTheDocument();
  });

  it("says the title could not be read, and takes the typed title", async () => {
    const { onSearch } = setup({
      ...entry, status: "notFound", isbn: "", detected: "", title: "", candidates: [], source: "shelf",
      spineImage: "data:image/jpeg;base64,AA",
    });
    expect(screen.getByTestId("scan-hint")).toHaveTextContent("The title could not be read. Type it, or scan the barcode.");
    const input = screen.getByRole("textbox", { name: "Text to search" });
    await userEvent.type(input, "Jeremiah Strike{Enter}");
    expect(onSearch).toHaveBeenCalledWith("1", "Jeremiah Strike");
  });

  it("shows the text read on the spine once: in the search field, not above it", () => {
    setup(entry);
    expect(screen.getByRole("textbox")).toHaveValue("STRIKF");
    expect(screen.queryByTestId("scan-detected")).toBeNull();
    expect(screen.queryByText("STRIKF")).toBeNull();
  });

  it("keeps the title and the spine line on a row without the search field", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", candidates: undefined });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("STRIKF")).toBeInTheDocument();
    expect(screen.getByTestId("scan-detected")).toHaveTextContent("Read on the spine: “STRIKF”");
  });

  it("shows the series and the number before the title of a volume", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", candidates: undefined, title: "La rivière des perles", series: "Zheng Shi", volume: "1" });
    expect(screen.getByText("Zheng Shi 1 · La rivière des perles")).toBeInTheDocument();
  });

  it("shows a title that already names its series as it is", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", candidates: undefined, title: "Zheng Shi - La rivière des perles", series: "Zheng Shi", volume: "1" });
    expect(screen.getByText("Zheng Shi - La rivière des perles")).toBeInTheDocument();
  });

  it("shows the cover of each possible book", () => {
    const { container } = setup(entry);
    expect(container.querySelector("li li img")?.getAttribute("src")).toContain("9782800115948");
  });

  it("lets the user change a choice, with the current one marked", async () => {
    const other = { isbn: "9782800118543", title: "Strike (new edition)", french: true, score: 0.9 };
    const { onChoose } = setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: [...entry.candidates!, other] });
    expect(screen.queryByRole("button", { name: /new edition/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Suggestions (1)" }));
    // The same button closes the list again.
    await userEvent.click(screen.getByRole("button", { name: "Suggestions (1)", expanded: true }));
    expect(screen.queryByRole("button", { name: /new edition/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Suggestions (1)", expanded: false }));
    // So does tapping the current one.
    await userEvent.click(screen.getByRole("button", { name: /Jeremiah · 13 · Strike/, pressed: true }));
    expect(onChoose).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /new edition/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Suggestions (1)" }));
    await userEvent.click(screen.getByRole("button", { name: /new edition/ }));
    expect(onChoose).toHaveBeenCalledWith("1", other.isbn);
  });

  it("has no suggestions button on a book the app was sure of, nor when nothing else is offered", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined });
    expect(screen.queryByRole("button", { name: /Suggestions/ })).not.toBeInTheDocument();
    setup({ ...entry, status: "found", isbn: "9782800115948", candidates: [entry.candidates![0]] });
    expect(screen.queryByRole("button", { name: /Suggestions/ })).not.toBeInTheDocument();
  });

  it("counts the other books and editions in the suggestions, not the one picked", () => {
    const edition = (isbn: string) => ({ isbn, title: "Strike", french: true, score: 1 });
    setup({
      ...entry,
      status: "found",
      isbn: "9782800115948",
      candidates: [{ ...entry.candidates![0], editions: [edition("9782800115949"), edition("9782800115950")] }, { ...edition("9782800118543"), title: "Other" }],
    });
    expect(screen.getByRole("button", { name: "Suggestions (3)" })).toBeInTheDocument();
  });

  it("lists the editions of a book under it, and marks the one picked", async () => {
    const edition = (isbn: string, publisher: string, year: number) => ({ isbn, title: "Strike", publisher, year, french: true, score: 1 });
    const { onChoose } = setup({
      ...entry,
      status: "found",
      isbn: "9782800115949",
      title: "Strike",
      candidates: [{ ...entry.candidates![0], editions: [edition("9782800115949", "Dupuis", 1990), edition("9782800115950", "Glénat", 2001)] }],
    });
    // The other edition and the other book: the one picked is not counted.
    await userEvent.click(screen.getByRole("button", { name: "Suggestions (2)" }));
    const editions = within(screen.getByRole("group", { name: "Other editions" }));
    expect(editions.getByRole("button", { name: "Dupuis · 1990 · 9782800115949", pressed: true })).toHaveClass("min-h-[44px]");
    await userEvent.click(editions.getByRole("button", { name: "Glénat · 2001 · 9782800115950" }));
    expect(onChoose).toHaveBeenCalledWith("1", "9782800115950");
  });

  it("shows the number of a volume that is only named after its series", () => {
    setup({ ...entry, status: "found", isbn: "9782253087663", title: "Vernon Subutex", series: "Vernon Subutex", volume: "1", candidates: undefined });
    expect(screen.getByText("Vernon Subutex 1")).toBeInTheDocument();
  });

  it("says the book was picked by the app, and that its number was guessed", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined, autoSelected: true, guessedVolume: true });
    expect(screen.getByText("Auto-selected")).toBeInTheDocument();
    expect(screen.getByText("Number guessed from the neighbouring books")).toBeInTheDocument();
  });

  it("confirms the book the app picked when the user taps it", async () => {
    const other = { isbn: "9782800118543", title: "Strike (new edition)", french: true, score: 0.9 };
    const { onChoose } = setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", autoSelected: true, candidates: [entry.candidates![0], other] });
    await userEvent.click(screen.getByRole("button", { name: "Suggestions (1)" }));
    await userEvent.click(screen.getByRole("button", { name: /Jeremiah · 13 · Strike/, pressed: true }));
    expect(onChoose).toHaveBeenCalledWith("1", "9782800115948");
  });

  it("warns when the library owns another edition of the book, but not when it owns this one", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined, ownedEdition: true });
    expect(screen.getByText("Other edition owned")).toBeInTheDocument();
  });

  it("does not warn about another edition for a book the library owns as it is", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined, owned: true, ownedEdition: true });
    expect(screen.getByText("Owned")).toBeInTheDocument();
    expect(screen.queryByText("Other edition owned")).not.toBeInTheDocument();
  });

  it("asks which volume as a grid, by number, with the title; the volumes without number come last", async () => {
    const volume = (isbn: string, title: string, number?: number) => ({ isbn, title, series: "Jeremiah", volume: number, french: true, score: 1 });
    const { onChoose } = setup({
      ...entry,
      askVolume: true,
      candidates: [volume("9782800000003", "La terre creuse", 3), volume("9782800000099", "Hors série"), volume("9782800000001", "Strike", 1)],
    });
    expect(screen.getByText("Which volume?")).toBeInTheDocument();
    const names = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"))
      .filter((name) => ["1 · Strike", "3 · La terre creuse", "Hors série"].includes(name ?? ""));
    expect(names).toEqual(["1 · Strike", "3 · La terre creuse", "Hors série"]);
    expect(screen.getByRole("button", { name: "3 · La terre creuse" })).toHaveClass("min-h-[44px]");
    await userEvent.click(screen.getByRole("button", { name: "3 · La terre creuse" }));
    expect(onChoose).toHaveBeenCalledWith("1", "9782800000003");
  });

  it("makes each candidate at least 44 px high, to tap on a phone", () => {
    setup(entry);
    expect(screen.getByRole("button", { name: /Jeremiah · 13 · Strike/ })).toHaveClass("min-h-[44px]");
  });
});

describe("ScannedBookRow: its texts follow the language", () => {
  afterEach(() => {
    window.localStorage.removeItem(LANG_KEY);
    setLanguage("en");
  });

  it("says a found book without title is an unknown book", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "", candidates: undefined });
    expect(screen.getByText("Unknown book")).toBeInTheDocument();
  });

  it("says every control of the row in French", () => {
    window.localStorage.setItem(LANG_KEY, "fr");
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", owned: true, candidates: undefined, source: undefined, detected: undefined });
    expect(screen.getByText("Possédé")).toBeInTheDocument();
    expect(screen.getByText("ISBN 9782800115948")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Type : BD. Passer à Manga" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Valider" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rescanner plus tard" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retirer" })).toBeInTheDocument();
  });

  it("says a book being looked up in French", () => {
    window.localStorage.setItem(LANG_KEY, "fr");
    setup({ ...entry, status: "loading", isbn: "9782800115948", title: "", candidates: undefined, source: undefined, detected: undefined });
    expect(screen.getByText("Recherche…")).toBeInTheDocument();
  });
});

describe("ScannedBookRow: the photo a book comes from", () => {
  const photo: PhotoRef = { id: "p12", lot: 1, n: 12 };

  it("shows the lot and number of the photo, above the title", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined, photo });
    const pill = screen.getByText("Lot 1 · Photo 12");
    expect(pill.tagName).toBe("SPAN");
    expect(pill.compareDocumentPosition(screen.getByText("Strike")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows it on every status, the text of a row being chosen or not found included", () => {
    const statuses: ScannedBook[] = [
      { ...entry, photo },
      { ...entry, status: "notFound", candidates: [], photo },
      { ...entry, status: "loading", isbn: "", title: "", candidates: undefined, source: undefined, detected: undefined, photo },
    ];
    for (const book of statuses) {
      const { unmount } = render(
        <I18nProvider>
          <ul>
            <ScannedBookRow
              book={book} variant="main" onCycleKind={noop} onConfirm={noop} onRescan={noop} onMoveBack={noop} onRelookup={noop} onRemove={noop}
              onChoose={noop} onReplace={noop} onSearch={noop}
            />
          </ul>
        </I18nProvider>
      );
      expect(screen.getByText("Lot 1 · Photo 12")).toBeInTheDocument();
      unmount();
    }
  });

  it("opens the photo from a button of at least 32 px when the page can show it", async () => {
    const onShowPhoto = vi.fn();
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined, photo }, "main", onShowPhoto);
    const button = screen.getByRole("button", { name: "Show the photo: lot 1, photo 12" });
    expect(button).toHaveTextContent("Lot 1 · Photo 12");
    expect(button).toHaveClass("min-h-[32px]");
    await userEvent.click(button);
    expect(onShowPhoto).toHaveBeenCalledWith(photo);
  });

  it("writes the photo without a button when the page cannot show it", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined, photo });
    expect(screen.queryByRole("button", { name: /Show the photo/ })).not.toBeInTheDocument();
    expect(screen.getByText("Lot 1 · Photo 12")).toBeInTheDocument();
  });

  it("writes nothing for a book added without a photo", () => {
    setup({ ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined });
    expect(screen.queryByText(/Photo \d+/)).not.toBeInTheDocument();
  });
});

describe("ScannedBookRow: replacing its book", () => {
  it("has a Replace button, at least 44 px high, on every row whatever its status", async () => {
    const statuses: ScannedBook[] = [
      entry,
      { ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined, source: undefined, detected: undefined },
      { ...entry, status: "notFound", isbn: "9782800115948", title: "", candidates: [] },
      { ...entry, status: "loading", isbn: "9782800115948", title: "", candidates: undefined, source: undefined, detected: undefined },
    ];
    for (const book of statuses) {
      for (const variant of ["main", "rescan"] as const) {
        const { onReplace } = setup(book, variant);
        const button = screen.getByRole("button", { name: "Replace" });
        expect(button).toHaveClass("min-h-[44px]");
        await userEvent.click(button);
        expect(onReplace).toHaveBeenCalledWith("1");
        cleanup();
      }
    }
  });
});

describe("ScannedBookRow: validating with ✓", () => {
  const renderMain = (book: ScannedBook) => {
    const onConfirm = vi.fn();
    render(
      <I18nProvider>
        <ul>
          <ScannedBookRow
            book={book} variant="main" onCycleKind={noop} onConfirm={onConfirm} onRescan={noop} onMoveBack={noop} onRelookup={noop} onRemove={noop}
            onChoose={noop} onReplace={noop} onSearch={noop}
          />
        </ul>
      </I18nProvider>
    );
    return { onConfirm, validate: screen.getByRole("button", { name: "Validate" }) };
  };
  const found: ScannedBook = { ...entry, status: "found", isbn: "9782800115948", title: "Strike", candidates: undefined, source: undefined, detected: undefined };

  it("disables ✓ on a book still to choose, and enables it on a found book", async () => {
    const { validate } = renderMain(entry);
    expect(validate).toBeDisabled();
    expect(validate).toHaveAttribute("aria-pressed", "false");
    cleanup();
    const { onConfirm, validate: ok } = renderMain(found);
    expect(ok).toBeEnabled();
    await userEvent.click(ok);
    expect(onConfirm).toHaveBeenCalledWith("1");
  });

  it("shows a validated book as pressed, in the filled emerald style", () => {
    const { validate } = renderMain({ ...found, confirmed: true });
    expect(validate).toHaveAttribute("aria-pressed", "true");
    expect(validate).toHaveClass("bg-emerald-700", "text-white");
    expect(validate).not.toHaveClass("bg-white", "text-emerald-600", "hover:bg-slate-50");
  });
});
