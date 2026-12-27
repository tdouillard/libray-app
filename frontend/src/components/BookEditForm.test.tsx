import { act, fireEvent, render, screen } from "@testing-library/react";
import { BookEditForm } from "./BookEditForm";
import type { Book } from "../types";

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: "1",
    kind: "Book",
    title: "The Hobbit",
    author: "J.R.R. Tolkien",
    writer: "",
    artist: "",
    volume: "",
    publisher: "",
    editorCollection: "",
    originalTitle: "",
    isbn: "",
    year: 2000,
    status: "owned",
    description: "Old text",
    tags: ["fantasy"],
    cover: "",
    rating: 0,
    collectionIds: [],
    ...overrides,
  };
}

function renderForm(book: Book, onSave = vi.fn().mockResolvedValue(undefined), onLeave = vi.fn()) {
  const view = render(<BookEditForm book={book} onSave={onSave} onLeave={onLeave} />);
  // Flushes the save that follows (a resolved or rejected onSave updates the form after the click).
  const save = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
  return { ...view, onSave, onLeave, save };
}

describe("BookEditForm", () => {
  it("sends only the fields that changed, with the tags and ISBN cleaned up", async () => {
    const { onSave, save } = renderForm(makeBook());

    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "1937" } });
    fireEvent.change(screen.getByLabelText("Tags"), { target: { value: " fantasy, classic , Classic, " } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "New text" } });
    fireEvent.change(screen.getByLabelText("ISBN"), { target: { value: "0-261-10334-2" } });
    await save();

    expect(onSave).toHaveBeenCalledWith({
      year: 1937,
      tags: ["fantasy", "classic"],
      description: "New text",
      isbn: "9780261103344",
    });
  });

  it("sends nothing when the form is unchanged, and just leaves", async () => {
    const { onSave, onLeave, save } = renderForm(makeBook({ isbn: "0261103342", tags: ["fantasy", "fantasy"] }));

    await save();

    expect(onSave).not.toHaveBeenCalled();
    expect(onLeave).toHaveBeenCalled();
  });

  it("stores an emptied year as 0", async () => {
    const { onSave, save } = renderForm(makeBook());

    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "" } });
    await save();

    expect(onSave).toHaveBeenCalledWith({ year: 0 });
  });

  it("rejects a year that is not a whole number", async () => {
    const { onSave, save } = renderForm(makeBook());

    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "19e7" } });
    await save();

    expect(screen.getByRole("alert").textContent).toBe("Enter a whole year, or leave it empty.");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows an invalid ISBN and does not save", async () => {
    const { onSave, onLeave, save } = renderForm(makeBook());

    fireEvent.change(screen.getByLabelText("ISBN"), { target: { value: "123" } });
    await save();

    expect(screen.getByRole("alert").textContent).toBe("Enter a valid ISBN-10 or ISBN-13, or leave it empty.");
    expect(screen.getByLabelText("ISBN").getAttribute("aria-invalid")).toBe("true");
    expect(onSave).not.toHaveBeenCalled();
    expect(onLeave).not.toHaveBeenCalled();
  });

  it("keeps the form open with the typed text when the save fails", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("Database is down"));
    const { onLeave, save } = renderForm(makeBook(), onSave);

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "The Hobbit, annotated" } });
    await save();

    expect((await screen.findByRole("alert")).textContent).toBe("The change could not be saved: Database is down");
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("The Hobbit, annotated");
    expect(onLeave).not.toHaveBeenCalled();
    // Can be saved again.
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("asks before dropping changes on Escape, and leaves only the form", async () => {
    const onParentKey = vi.fn();
    const onLeave = vi.fn();
    render(
      <div onKeyDown={onParentKey}>
        <BookEditForm book={makeBook()} onSave={vi.fn()} onLeave={onLeave} />
      </div>
    );
    const title = screen.getByLabelText("Title");
    fireEvent.change(title, { target: { value: "Changed" } });

    fireEvent.keyDown(title, { key: "Escape" });
    expect(screen.getByText("Discard changes?")).not.toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
    // The window above the form never saw the Escape.
    expect(onParentKey).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByText("Discard changes?")).toBeNull();
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Changed");

    fireEvent.keyDown(title, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("leaves at once on Escape when nothing was changed", async () => {
    const onLeave = vi.fn();
    render(<BookEditForm book={makeBook()} onSave={vi.fn()} onLeave={onLeave} />);

    fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Escape" });

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Discard changes?")).toBeNull();
  });

  it("writes the BD writer and artist, and derives the author line from them", async () => {
    const { onSave, save } = renderForm(
      makeBook({ kind: "BD", author: "Juan Díaz Canales, Juanjo Guarnido", writer: "Juan Díaz Canales", artist: "Juanjo Guarnido" })
    );

    fireEvent.change(screen.getByLabelText("Artist"), { target: { value: "Juanjo Guarnido, Someone" } });
    await save();

    expect(onSave).toHaveBeenCalledWith({ artist: "Juanjo Guarnido, Someone", author: "Juan Díaz Canales, Juanjo Guarnido, Someone" });
  });
});
