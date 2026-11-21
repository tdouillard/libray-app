import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SharedLibraryPage } from "./SharedLibraryPage";
import { fetchSharedLibrary, type SharedLibrary } from "../services/sharing";

vi.mock("../services/sharing", () => ({ fetchSharedLibrary: vi.fn() }));

const library: SharedLibrary = {
  owner: "douilles",
  books: [
    { title: "Dune", author: "Frank Herbert", isbn: "9782266320481", kind: "Book", volume: "", status: "owned" },
    { title: "Berserk", author: "Kentaro Miura", isbn: "9781593070120", kind: "Manga", volume: "3", status: "owned" },
    { title: "Blacksad", author: "Juan Díaz Canales", isbn: "9782505004509", kind: "BD", volume: "", status: "wishlist" },
  ],
};

beforeEach(() => {
  vi.mocked(fetchSharedLibrary).mockReset();
});

describe("SharedLibraryPage", () => {
  it("shows the owner's name in the title", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue(library);
    render(<SharedLibraryPage token="abc" />);
    expect(await screen.findByRole("heading", { name: "Library of douilles" })).toBeTruthy();
  });

  it("falls back to a generic title when no username is set", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue({ ...library, owner: "" });
    render(<SharedLibraryPage token="abc" />);
    expect(await screen.findByRole("heading", { name: "Shared library" })).toBeTruthy();
  });

  it("shows title, author and ISBN, with the volume in the title", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue(library);
    render(<SharedLibraryPage token="abc" />);
    expect(await screen.findByText("Berserk Vol.3")).toBeTruthy();
    expect(screen.getAllByText("Frank Herbert").length).toBeGreaterThan(0);
    expect(screen.getAllByText("9782266320481").length).toBeGreaterThan(0);
  });

  it("tags wishlist books", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue(library);
    render(<SharedLibraryPage token="abc" />);
    await screen.findByText("Blacksad");
    expect(screen.getByText("Wishlist")).toBeTruthy();
  });

  it("filters by title, author and ISBN from one search bar", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue(library);
    render(<SharedLibraryPage token="abc" />);
    const search = await screen.findByRole("searchbox");

    fireEvent.change(search, { target: { value: "miura" } });
    expect(screen.getByText("Berserk Vol.3")).toBeTruthy();
    expect(screen.queryByText("Dune")).toBeNull();
    expect(screen.getByText("1 / 3 books")).toBeTruthy();

    fireEvent.change(search, { target: { value: "978-2-266" } });
    expect(screen.getByText("Dune")).toBeTruthy();
    expect(screen.queryByText("Berserk Vol.3")).toBeNull();

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("No book matches your search.")).toBeTruthy();
  });

  it("shows the type of each book and filters by it", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue(library);
    render(<SharedLibraryPage token="abc" />);
    const search = await screen.findByRole("searchbox");
    expect(screen.getAllByText("Manga").length).toBeGreaterThan(0);
    expect(screen.getAllByText("BD").length).toBeGreaterThan(0);

    fireEvent.change(search, { target: { value: "bd" } });
    expect(screen.getByText("Blacksad")).toBeTruthy();
    expect(screen.queryByText("Dune")).toBeNull();
    expect(screen.getByText("1 / 3 books")).toBeTruthy();
  });

  it("filters by type with the buttons, combined with the search", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue(library);
    render(<SharedLibraryPage token="abc" />);
    const search = await screen.findByRole("searchbox");
    const group = screen.getByRole("group", { name: "Filter by type" });
    const button = (name: string) => within(group).getByRole("button", { name });

    fireEvent.click(button("Manga"));
    expect(button("Manga").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Berserk Vol.3")).toBeTruthy();
    expect(screen.queryByText("Dune")).toBeNull();
    expect(screen.queryByText("Blacksad")).toBeNull();
    expect(screen.getByText("1 / 3 books")).toBeTruthy();

    fireEvent.click(button("Book"));
    expect(screen.getByText("Dune")).toBeTruthy();
    expect(screen.queryByText("Berserk Vol.3")).toBeNull();

    fireEvent.click(button("All"));
    expect(screen.getByText("Blacksad")).toBeTruthy();
    expect(screen.getByText("3 / 3 books")).toBeTruthy();

    // Type filter and search combine: BD + "miura" matches nothing.
    fireEvent.click(button("BD"));
    fireEvent.change(search, { target: { value: "miura" } });
    expect(screen.getByText("No book matches your search.")).toBeTruthy();
  });

  it("shows the invalid-link message for an unknown or disabled token", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue(null);
    render(<SharedLibraryPage token="nope" />);
    expect(await screen.findByText("This link is invalid or has been disabled.")).toBeTruthy();
  });

  it("offers no editing controls", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue(library);
    render(<SharedLibraryPage token="abc" />);
    await screen.findByText("Dune");
    // The only buttons are the four type filters (toggles); nothing edits the library.
    const buttons = screen.queryAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["All", "Book", "BD", "Manga"]);
    expect(buttons.every((b) => b.hasAttribute("aria-pressed"))).toBe(true);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("adds noindex and no-referrer meta tags, removed on unmount", async () => {
    vi.mocked(fetchSharedLibrary).mockResolvedValue(library);
    const { unmount } = render(<SharedLibraryPage token="abc" />);
    await screen.findByText("Dune");
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex");
    expect(document.querySelector('meta[name="referrer"]')?.getAttribute("content")).toBe("no-referrer");
    unmount();
    await waitFor(() => expect(document.querySelector('meta[name="robots"]')).toBeNull());
  });
});
