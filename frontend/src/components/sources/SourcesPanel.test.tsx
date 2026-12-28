import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../../i18n/I18nContext";
import * as admin from "../../services/sources/admin";
import type { SourceRow } from "../../services/sources/types";
import { DEMO_DEFINITION } from "./sourceFakes";
import { SourcesPanel } from "./SourcesPanel";

const rest = vi.hoisted(() => vi.fn<(path: string) => Promise<unknown>>());
vi.mock("../../services/hub", () => ({ rest, hub: {} }));
vi.mock("../../services/sources/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/sources/admin")>()),
  switchSource: vi.fn(),
  deleteSource: vi.fn(),
  forgetKey: vi.fn(),
  saveSource: vi.fn(),
}));
vi.mock("../../services/sources/custom", () => ({ tryDefinition: vi.fn() }));
vi.mock("../../services/sources/definition", async () => {
  const fakes = await import("./sourceFakes");
  return { checkDefinition: fakes.checkDefinition, usesKey: fakes.usesKey };
});
vi.mock("../../services/sources/readAnswer", async () => {
  const fakes = await import("./sourceFakes");
  return { readAnswer: vi.fn(fakes.readAnswer), suggestMapping: fakes.suggestMapping };
});
vi.mock("../../services/sources/templates", async () => ({ SOURCE_TEMPLATES: (await import("./sourceFakes")).SOURCE_TEMPLATES }));

const source = (over: Partial<SourceRow>): SourceRow => ({
  id: "x",
  name: "X",
  enabled: true,
  definition: null,
  daily_limit: null,
  cache_days: 0,
  has_key: false,
  ...over,
});
const DEMO = source({ id: "demo", name: "Demo JSON", definition: DEMO_DEFINITION, has_key: true, daily_limit: 100, cache_days: 3 });

const show = () =>
  render(
    <I18nProvider>
      <SourcesPanel />
    </I18nProvider>
  );
const switchOf = (name: string) => screen.findByRole("switch", { name });

beforeEach(() => {
  vi.clearAllMocks();
  rest.mockReset().mockResolvedValue([]);
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => vi.restoreAllMocks());

describe("SourcesPanel", () => {
  it("lists the built-in sources, then the added ones, with their uses and key state", async () => {
    rest.mockResolvedValue([source({ id: "bnf", name: "BnF", enabled: false }), DEMO]);
    show();

    expect(await switchOf("Demo JSON")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "BnF" })).toHaveAttribute("aria-checked", "false");
    // A built-in source without a row is on.
    expect(screen.getByRole("switch", { name: "Open Library" })).toHaveAttribute("aria-checked", "true");
    const names = screen.getAllByRole("switch").map((control) => control.getAttribute("aria-label"));
    expect(names[0]).toBe("BnF");
    expect(names.at(-1)).toBe("Demo JSON");
    expect(screen.getAllByText("Covers").length).toBeGreaterThan(0);
    expect(screen.getByText("Key saved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  it("says a key is missing when the added source uses one and none is saved", async () => {
    rest.mockResolvedValue([source({ ...DEMO, has_key: false })]);
    show();
    expect(await screen.findByText("Key missing")).toBeInTheDocument();
  });

  it("switches a source through switchSource, and waits for the answer", async () => {
    vi.mocked(admin.switchSource).mockReturnValue(new Promise<SourceRow[]>(() => undefined));
    show();
    const sudoc = await switchOf("Sudoc");
    fireEvent.click(sudoc);

    expect(admin.switchSource).toHaveBeenCalledWith({ id: "sudoc", name: "Sudoc" }, false);
    expect(sudoc).toBeDisabled();
    expect(sudoc).toHaveAttribute("aria-checked", "false");
  });

  it("puts a switch back and says why when the change fails", async () => {
    vi.mocked(admin.switchSource).mockRejectedValue(new Error("no_access"));
    show();
    fireEvent.click(await switchOf("Sudoc"));

    expect(await screen.findByRole("alert")).toHaveTextContent("Only administrators can change the sources.");
    expect(screen.getByRole("switch", { name: "Sudoc" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Sudoc" })).not.toBeDisabled();
  });

  it("asks before switching BnF off, since the shelf photo scan depends on it", async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    show();
    fireEvent.click(await switchOf("BnF"));

    expect(window.confirm).toHaveBeenCalledWith("The shelf photo scan uses BnF. Switch it off anyway?");
    expect(admin.switchSource).not.toHaveBeenCalled();
    expect(screen.getByRole("switch", { name: "BnF" })).toHaveAttribute("aria-checked", "true");
  });

  it("deletes an added source once confirmed, and forgets its key", async () => {
    rest.mockResolvedValue([DEMO]);
    vi.mocked(admin.deleteSource).mockResolvedValue([]);
    vi.mocked(admin.forgetKey).mockResolvedValue([DEMO]);
    show();

    fireEvent.click(await screen.findByRole("button", { name: "Forget the key" }));
    await waitFor(() => expect(admin.forgetKey).toHaveBeenCalledWith("demo"));

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(admin.deleteSource).toHaveBeenCalledWith("demo"));
    await waitFor(() => expect(screen.queryByRole("switch", { name: "Demo JSON" })).toBeNull());
  });

  it("does not delete when the confirmation is refused", async () => {
    rest.mockResolvedValue([DEMO]);
    vi.mocked(window.confirm).mockReturnValue(false);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(admin.deleteSource).not.toHaveBeenCalled();
  });

  it("opens the form in place to add a source, and goes back to the list", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add a source" }));

    expect(screen.getByText(/^1\/3/)).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "BnF" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await switchOf("BnF")).toBeInTheDocument();
  });

  it("forgets an old error when the form opens, and reads the sources again", async () => {
    rest.mockRejectedValueOnce(new Error("the table is not there yet"));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("the table is not there yet");
    fireEvent.click(screen.getByRole("button", { name: "Add a source" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(rest).toHaveBeenCalledTimes(2));
  });
});
