import { render, screen } from "@testing-library/react";
import { DesignedCover, type DesignedCoverProps } from "./DesignedCover";
import { ACCENTS } from "./accent";

const book: DesignedCoverProps["book"] = {
  id: "b1",
  title: "Akira",
  author: "Katsuhiro Otomo",
  kind: "Manga",
  volume: "3",
  cover: "https://example.com/akira-3.jpg",
  isbn: "",
};

describe("DesignedCover", () => {
  it("shows the title, author and volume at medium size", () => {
    render(<DesignedCover book={book} />);
    expect(screen.getByRole("img", { name: "Akira, vol. 3" })).not.toBeNull();
    expect(screen.getByText("Akira")).not.toBeNull();
    expect(screen.getByText("Katsuhiro Otomo")).not.toBeNull();
    expect(screen.getByText("vol. 3")).not.toBeNull();
    expect(screen.getByText("Manga")).not.toBeNull();
  });

  it("shows only the volume number at small size", () => {
    render(<DesignedCover book={book} size="sm" />);
    expect(screen.getByText("3")).not.toBeNull();
    expect(screen.queryByText("Akira")).toBeNull();
    expect(screen.queryByText("Katsuhiro Otomo")).toBeNull();
  });

  it("uses the accent for the gradient", () => {
    const { container: plain } = render(<DesignedCover book={{ ...book, volume: "" }} />);
    const { container: accented } = render(
      <DesignedCover book={{ ...book, volume: "" }} accent={ACCENTS[1].value} />
    );
    const plainStyle = (plain.firstElementChild as HTMLElement).getAttribute("style");
    const accentStyle = (accented.firstElementChild as HTMLElement).getAttribute("style");
    expect(plainStyle).toBeTruthy();
    expect(accentStyle).toBeTruthy();
    expect(accentStyle).not.toBe(plainStyle);
  });

  it("renders the real cover image when the book has one", () => {
    const { container } = render(<DesignedCover book={book} />);
    const image = container.querySelector("img");
    expect(image).not.toBeNull();
    expect(image?.getAttribute("src")).toBe(book.cover);
    expect(image?.getAttribute("alt")).toBe("Akira");
  });
});
