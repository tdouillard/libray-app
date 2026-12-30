import { fireEvent, render, screen } from "@testing-library/react";
import { BookLentField } from "./BookLentField";
import type { Book } from "../types";

const book = (lentTo?: string): Book => ({
  id: "b1",
  kind: "Book",
  title: "Dune",
  author: "Frank Herbert",
  writer: "",
  artist: "",
  volume: "",
  publisher: "",
  editorCollection: "",
  originalTitle: "",
  isbn: "",
  year: 1965,
  status: "owned",
  description: "",
  tags: [],
  cover: "",
  rating: 0,
  collectionIds: [],
  lentTo,
});

describe("BookLentField", () => {
  it("saves the trimmed name on Enter", () => {
    const onChange = vi.fn();
    render(<BookLentField book={book()} onChange={onChange} />);
    const input = screen.getByLabelText("Lent to");
    fireEvent.change(input, { target: { value: "  Alice " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("b1", "Alice");
  });

  it("saves when the field loses focus, and not when nothing changed", () => {
    const onChange = vi.fn();
    render(<BookLentField book={book("Alice")} onChange={onChange} />);
    const input = screen.getByLabelText("Lent to");
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "Bob" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith("b1", "Bob");
  });

  it("clears the name with Returned", () => {
    const onChange = vi.fn();
    render(<BookLentField book={book("Alice")} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Returned" }));
    expect(onChange).toHaveBeenCalledWith("b1", "");
  });

  it("has no Returned button when the book is not lent", () => {
    render(<BookLentField book={book()} onChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Returned" })).toBeNull();
  });

  it("puts the saved name back on Escape, without closing the window", () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <BookLentField book={book("Alice")} onChange={onChange} />
      </div>
    );
    const input = screen.getByLabelText("Lent to") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Bo" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("Alice");
    expect(outer).not.toHaveBeenCalled();
  });

  it("puts the saved name back when saving fails", async () => {
    const onChange = vi.fn().mockRejectedValue(new Error("offline"));
    render(<BookLentField book={book("Alice")} onChange={onChange} />);
    const input = screen.getByLabelText("Lent to") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Bob" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await vi.waitFor(() => expect(input.value).toBe("Alice"));
  });
});
