import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { LANG_KEY } from "hub/kit";
import { setLanguage } from "../i18n";
import { I18nProvider } from "../i18n/I18nContext";
import type { PhotoStatus, ScanPhoto } from "../services/scanStore";
import { ScanPhotosPanel } from "./ScanPhotosPanel";

const photo = (id: string, lot: number, n: number, status: PhotoStatus, extra: Partial<ScanPhoto> = {}): ScanPhoto => ({
  id,
  lot,
  n,
  name: `IMG_${id}.jpg`,
  kind: "Book",
  status,
  addedAt: 0,
  ...extra,
});

function setup(props: Partial<ComponentProps<typeof ScanPhotosPanel>> = {}) {
  const onShow = vi.fn();
  const onResume = vi.fn();
  const onRemove = vi.fn();
  const utils = render(
    <I18nProvider>
      <ScanPhotosPanel photos={[]} busyIds={[]} books={{}} notKept={false} onShow={onShow} onResume={onResume} onRemove={onRemove} {...props} />
    </I18nProvider>
  );
  return { ...utils, onShow, onResume, onRemove };
}

/** The list is folded by default: the tests open it when they look at the photos. */
const openList = async () => {
  await userEvent.click(screen.getByText(/^Photos of this scan \(\d+\)$/));
};

describe("ScanPhotosPanel: when it shows", () => {
  it("renders nothing without photos, and without a warning about keeping them", () => {
    const { container } = setup();
    expect(container).toBeEmptyDOMElement();
  });

  it("says the photos cannot be kept, without a list to open", () => {
    setup({ notKept: true });
    expect(screen.getByText(/This browser cannot keep the photos/)).toBeInTheDocument();
    expect(screen.queryByText(/Photos of this scan/)).not.toBeInTheDocument();
  });

  it("keeps the list folded by default", () => {
    const { container } = setup({ photos: [photo("p1", 1, 1, "done")] });
    expect(screen.getByText("Photos of this scan (1)")).toBeInTheDocument();
    expect(container.querySelector("details")).not.toHaveAttribute("open");
  });
});

describe("ScanPhotosPanel: the photos not finished", () => {
  it("asks at once, outside the list, to resume those a reload cut short, and resumes them all", async () => {
    const { onResume } = setup({
      photos: [photo("p1", 1, 1, "pending"), photo("p2", 1, 2, "pending"), photo("p3", 1, 3, "done")],
      busyIds: [],
    });
    expect(screen.getByText("2 photo(s) not finished. The books already found are kept.").closest("details")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Resume 2 photo(s)" }));
    expect(onResume).toHaveBeenCalledWith(["p1", "p2"]);
  });

  it("does not count the photo being read as not finished", () => {
    setup({ photos: [photo("p1", 1, 1, "pending"), photo("p2", 1, 2, "pending")], busyIds: ["p2"] });
    expect(screen.getByRole("button", { name: "Resume 1 photo(s)" })).toBeInTheDocument();
  });

  it("asks nothing when every photo is finished or being read", () => {
    setup({ photos: [photo("p1", 1, 1, "done"), photo("p2", 1, 2, "pending")], busyIds: ["p2"] });
    expect(screen.queryByRole("button", { name: /Resume/ })).not.toBeInTheDocument();
  });

  it("shows the notice even when the list is folded", () => {
    const { container } = setup({ photos: [photo("p1", 1, 1, "pending")] });
    expect(screen.getByRole("button", { name: "Resume 1 photo(s)" })).toBeInTheDocument();
    expect(container.querySelector("details")).not.toHaveAttribute("open");
  });
});

describe("ScanPhotosPanel: the list of the photos", () => {
  const photos = [
    photo("a", 1, 2, "done"),
    photo("b", 1, 1, "done"),
    photo("c", 2, 1, "pending"),
    photo("d", 2, 2, "failed"),
  ];

  it("groups the photos by lot, the newest lot first, then by number", async () => {
    setup({ photos });
    await openList();
    expect(screen.getAllByText(/^Lot \d+: /).map((line) => line.textContent)).toEqual(["Lot 2: 0/2 done", "Lot 1: 2/2 done"]);
    const names = screen.getAllByRole("button", { name: /^Show the photo/ }).map((button) => button.getAttribute("aria-label"));
    expect(names).toEqual([
      "Show the photo: lot 2, photo 1",
      "Show the photo: lot 2, photo 2",
      "Show the photo: lot 1, photo 1",
      "Show the photo: lot 1, photo 2",
    ]);
  });

  it("writes the lot and number, the file name, and the status as text", async () => {
    setup({ photos });
    await openList();
    expect(screen.getByText("Lot 2 · Photo 1")).toBeInTheDocument();
    expect(screen.getByText("IMG_c.jpg")).toBeInTheDocument();
    expect(screen.getByText("Not finished")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getAllByText("Done")).toHaveLength(2);
  });

  it("shows its thumb, or a grey place when there is none, and never the full photo", async () => {
    const { container } = setup({ photos: [photo("a", 1, 1, "done", { thumb: "data:image/jpeg;base64,AA" }), photo("b", 1, 2, "done")] });
    await openList();
    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(1);
    expect(images[0]).toHaveAttribute("src", "data:image/jpeg;base64,AA");
  });

  it("says how many books of the list come from each photo, none when there are none", async () => {
    setup({ photos, books: { a: 3 } });
    await openList();
    const first = screen.getByRole("button", { name: "Show the photo: lot 1, photo 2" });
    expect(within(first).getByText("3 in the list")).toBeInTheDocument();
    const other = screen.getByRole("button", { name: "Show the photo: lot 1, photo 1" });
    expect(within(other).getByText("0 in the list")).toBeInTheDocument();
  });

  it("opens the photo when its thumb or its name is tapped", async () => {
    const { onShow } = setup({ photos });
    await openList();
    await userEvent.click(screen.getByRole("button", { name: "Show the photo: lot 1, photo 1" }));
    expect(onShow).toHaveBeenLastCalledWith(expect.objectContaining({ id: "b", lot: 1, n: 1 }));
    await userEvent.click(screen.getByText("IMG_c.jpg"));
    expect(onShow).toHaveBeenLastCalledWith(expect.objectContaining({ id: "c", lot: 2, n: 1 }));
  });

  it("is in a scroll box of at most half the screen, which does not scroll the sides", async () => {
    const { container } = setup({ photos });
    await openList();
    const box = container.querySelector(".max-h-\\[50vh\\]");
    expect(box).toHaveClass("overflow-y-auto", "overflow-x-hidden");
  });
});

describe("ScanPhotosPanel: what can be done with a photo", () => {
  const photos = [photo("a", 1, 1, "done"), photo("b", 1, 2, "pending"), photo("c", 1, 3, "failed")];

  it("reads a photo again, and removes it, but not while it is being read", async () => {
    const { onResume, onRemove } = setup({ photos, busyIds: ["b"] });
    await openList();
    expect(screen.getAllByRole("button", { name: "Read again" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Remove photo 2 of lot 1" })).not.toBeInTheDocument();
    expect(screen.getByText("In progress")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove photo 3 of lot 1" }));
    expect(onRemove).toHaveBeenCalledWith(["c"]);
    await userEvent.click(screen.getAllByRole("button", { name: "Read again" })[1]);
    expect(onResume).toHaveBeenCalledWith(["c"]);
  });

  it("removes the finished photos at once, except those being read", async () => {
    const { onRemove } = setup({ photos: [photo("a", 1, 1, "done"), photo("b", 1, 2, "done"), photo("c", 1, 3, "done")], busyIds: ["b"] });
    await openList();
    await userEvent.click(screen.getByRole("button", { name: "Remove the finished photos" }));
    expect(onRemove).toHaveBeenCalledWith(["a", "c"]);
  });

  it("does not offer to remove the finished photos when there are none", async () => {
    setup({ photos: [photo("a", 1, 1, "failed"), photo("b", 1, 2, "stopped")] });
    await openList();
    expect(screen.queryByRole("button", { name: "Remove the finished photos" })).not.toBeInTheDocument();
  });
});

describe("ScanPhotosPanel: its texts follow the language", () => {
  afterEach(() => {
    window.localStorage.removeItem(LANG_KEY);
    setLanguage("en");
  });

  it("says the photos in French", async () => {
    window.localStorage.setItem(LANG_KEY, "fr");
    setup({ photos: [photo("a", 1, 1, "done"), photo("b", 1, 2, "pending")] });
    expect(screen.getByRole("button", { name: "Reprendre 1 photo(s)" })).toBeInTheDocument();
    await userEvent.click(screen.getByText("Photos de ce scan (2)"));
    expect(screen.getByText("Lot 1 : 1/2 terminée(s)")).toBeInTheDocument();
    expect(screen.getByText("Pas terminée")).toBeInTheDocument();
  });
});
