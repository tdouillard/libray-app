import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../../i18n/I18nContext";
import * as admin from "../../services/sources/admin";
import { SourceSavedWithoutKeyError } from "../../services/sources/admin";
import * as custom from "../../services/sources/custom";
import { readAnswer } from "../../services/sources/readAnswer";
import type { CustomSource } from "../../services/sources/types";
import { DEMO_DEFINITION } from "./sourceFakes";
import { SourceForm } from "./SourceForm";

const rest = vi.hoisted(() => vi.fn<(path: string) => Promise<unknown>>());
vi.mock("../../services/hub", () => ({ rest, hub: {} }));
vi.mock("../../services/sources/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/sources/admin")>()),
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

const BODY = '{"book":{}}';
const KEY_SAVED = "A key is saved: leave empty to keep it.";

const renderForm = (source: CustomSource | null = null) => {
  const onDone = vi.fn();
  render(
    <I18nProvider>
      <SourceForm source={source} taken={["demo"]} onDone={onDone} />
    </I18nProvider>
  );
  return onDone;
};
const next = () => screen.getByRole("button", { name: "Next" });
const startFromTemplate = () => fireEvent.change(screen.getByLabelText("Start from"), { target: { value: "demo" } });
const testIsbn = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  await screen.findByText(/^(Read \d|Nothing read\.)/);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(custom.tryDefinition).mockReset().mockResolvedValue(BODY);
  vi.mocked(admin.saveSource).mockReset().mockResolvedValue([]);
});

describe("SourceForm", () => {
  it("goes from a template to saving: the key is sent apart and never stored in the definition", async () => {
    const onDone = renderForm();
    startFromTemplate();
    expect(screen.getByLabelText("Name")).toHaveValue("Demo JSON");

    fireEvent.change(screen.getByLabelText("Key"), { target: { value: "s3cret-key" } });
    expect(screen.getByLabelText("Key")).toHaveAttribute("type", "password");
    expect(screen.getByLabelText("Key")).toHaveAttribute("autocomplete", "off");
    expect(screen.getByRole("link", { name: "Where to get a key" })).toHaveAttribute("href", "https://demo.example/keys");

    fireEvent.click(next());
    expect(screen.getByText(/^2\/3/)).toBeInTheDocument();
    await testIsbn();
    expect(custom.tryDefinition).toHaveBeenCalledWith(expect.objectContaining({ format: "json" }), "isbn", "9782205049657", "s3cret-key", null);
    expect(screen.getByText("Blacksad")).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("title");

    fireEvent.click(next());
    expect(screen.getByText(/^3\/3/)).toBeInTheDocument();
    expect(screen.getByLabelText("Requests a day for everybody")).toHaveValue(100);
    expect(screen.getByLabelText("Days an answer is kept")).toHaveValue(3);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onDone).toHaveBeenCalledWith());
    const [row, key] = vi.mocked(admin.saveSource).mock.calls[0];
    expect(row).toMatchObject({ id: "demo-json", name: "Demo JSON", enabled: true, daily_limit: 100, cache_days: 3 });
    expect(row.definition).toMatchObject({ transport: "server", operations: { isbn: { fields: { title: "title" } } } });
    expect(key).toBe("s3cret-key");
    expect(JSON.stringify(row)).not.toContain("s3cret-key");
  });

  it("keeps the stored key of an edited source when the key is left empty", async () => {
    const source: CustomSource = {
      id: "demo",
      name: "Demo",
      enabled: true,
      definition: DEMO_DEFINITION,
      daily_limit: 50,
      cache_days: 2,
      has_key: true,
    };
    renderForm(source);
    expect(screen.getByText(KEY_SAVED)).toBeInTheDocument();
    expect(screen.getByLabelText("Key")).toHaveValue("");
    fireEvent.click(next());
    await testIsbn();
    expect(custom.tryDefinition).toHaveBeenCalledWith(expect.anything(), "isbn", "9782205049657", "", "demo");
    fireEvent.click(next());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(admin.saveSource).toHaveBeenCalled());
    expect(vi.mocked(admin.saveSource).mock.calls[0]).toEqual([
      expect.objectContaining({ id: "demo", daily_limit: 50, cache_days: 2 }),
      undefined,
    ]);
  });

  it("re-reads the last answer when a field is placed, without a new request", async () => {
    renderForm();
    startFromTemplate();
    fireEvent.click(next());
    await testIsbn();

    const requests = vi.mocked(custom.tryDefinition).mock.calls.length;
    const reads = vi.mocked(readAnswer).mock.calls.length;
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "volumeInfo.title" } });

    expect(custom.tryDefinition).toHaveBeenCalledTimes(requests);
    expect(vi.mocked(readAnswer).mock.calls.length).toBeGreaterThan(reads);
    const last = vi.mocked(readAnswer).mock.lastCall!;
    expect(last[0]).toBe(BODY);
    expect(last[2].fields.title).toBe("volumeInfo.title");
  });

  it("says the source was saved without its key when a new one cannot store it", async () => {
    vi.mocked(admin.saveSource).mockRejectedValue(new SourceSavedWithoutKeyError(new Error("bad_source")));
    const onDone = renderForm();
    startFromTemplate();
    fireEvent.change(screen.getByLabelText("Key"), { target: { value: "s3cret-key" } });
    fireEvent.click(next());
    await testIsbn();
    fireEvent.click(next());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith("The source was saved, but its key was not. Edit it to type the key again.")
    );
  });

  it("blocks Next until the name and the answers are there", () => {
    renderForm();
    expect(next()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ma source" } });
    expect(next()).toBeDisabled();
    expect(screen.getByText("Choose at least one thing it answers.")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("A book by ISBN"));
    expect(screen.getByText("Write the address, starting with https://.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Address for an ISBN"), { target: { value: "https://x.example/isbn/{query}" } });
    expect(next()).toBeEnabled();
  });

  it("goes on without a result only when the link is used", async () => {
    vi.mocked(custom.tryDefinition).mockResolvedValue("[]");
    renderForm();
    startFromTemplate();
    fireEvent.click(next());
    await testIsbn();

    expect(screen.getByText("Nothing read.")).toBeInTheDocument();
    expect(next()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Continue without a result" }));
    expect(next()).toBeEnabled();
  });

  it("shows the main fields of an answer, and the others under Advanced", async () => {
    renderForm();
    startFromTemplate();
    fireEvent.click(next());
    await testIsbn();
    expect(screen.getByLabelText("Title").closest("details")).toBeNull();
    expect(screen.getByLabelText("Subtitle").closest("details")).not.toBeNull();
    // Not used for a book asked by its ISBN.
    expect(screen.queryByLabelText("Number of volumes")).toBeNull();

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "" } });
    expect(screen.getByLabelText("Title")).toHaveAttribute("aria-invalid", "true");
    expect(next()).toBeDisabled();
  });

  it("updates an added source from a template: its id, name, limits and key stay", async () => {
    const old = { ...DEMO_DEFINITION, headers: { "X-Old": "{key}" } };
    renderForm({ id: "demo", name: "Mine", enabled: true, definition: old, daily_limit: 50, cache_days: 2, has_key: true });
    fireEvent.change(screen.getByLabelText("Replace with"), { target: { value: "demo" } });
    fireEvent.click(next());
    await testIsbn();
    fireEvent.click(next());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(admin.saveSource).toHaveBeenCalled());
    const [row, key] = vi.mocked(admin.saveSource).mock.calls[0];
    expect(row).toMatchObject({ id: "demo", name: "Mine", daily_limit: 50, cache_days: 2, definition: { headers: DEMO_DEFINITION.headers } });
    expect(key).toBeUndefined();
  });
});
