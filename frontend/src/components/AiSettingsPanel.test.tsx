import { fireEvent, render, screen } from "@testing-library/react";
import { AI_STORAGE_KEY, DEFAULT_AI_SETTINGS, updateAiSettings } from "../aiSettings";
import { I18nProvider } from "../i18n/I18nContext";
import { AiError, testOwnKey } from "../services/shelfAi";
import { AiSettingsPanel, maskKey } from "./AiSettingsPanel";

vi.mock("../services/shelfAi", async () => {
  const actual = await vi.importActual<typeof import("../services/shelfAi")>("../services/shelfAi");
  return { ...actual, testOwnKey: vi.fn() };
});

const KEY = "sk-ant-api03-abcd1234";
const stored = () => JSON.parse(window.localStorage.getItem(AI_STORAGE_KEY) ?? "null");
// `hidden`: while the consent dialog is open, Radix marks the page behind it as hidden.
const toggle = () => screen.getByRole("switch", { name: "Read with AI (Claude)", hidden: true });
const keyInput = () => document.querySelector<HTMLInputElement>('input[type="password"]');

const renderPanel = () =>
  render(
    <I18nProvider>
      <AiSettingsPanel />
    </I18nProvider>
  );

/* Turns the reader on the way a user does: the switch, the checkbox, "Turn on". */
function turnOnThroughConsent() {
  fireEvent.click(toggle());
  fireEvent.click(screen.getByRole("checkbox", { name: "I understand that my photos leave this device" }));
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
}

beforeEach(() => {
  window.localStorage.clear();
  updateAiSettings(DEFAULT_AI_SETTINGS);
  vi.mocked(testOwnKey).mockReset();
});

describe("AiSettingsPanel: the switch", () => {
  it("is off by default; turning it on asks for consent first", () => {
    renderPanel();
    expect(toggle().getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle());

    expect(screen.getByRole("dialog", { name: "Send your photo to Claude?" })).not.toBeNull();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("turns on after consent, and off again without a new dialog", () => {
    renderPanel();
    turnOnThroughConsent();

    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(stored()).toMatchObject({ enabled: true, consent: true });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(stored()).toMatchObject({ enabled: false, consent: true });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancelling the consent leaves it off", () => {
    renderPanel();
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(stored()).toMatchObject({ enabled: false, consent: false });
  });

  it("says that photos leave the device", () => {
    renderPanel();
    expect(screen.getByText("The photo is sent to Anthropic.")).not.toBeNull();
  });

  it("withdrawing switches everything off and removes the own key", () => {
    renderPanel();
    turnOnThroughConsent();
    fireEvent.click(screen.getByRole("radio", { name: /My own key/ }));
    fireEvent.change(keyInput()!, { target: { value: KEY } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    fireEvent.click(screen.getByRole("button", { name: "Withdraw consent" }));

    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(stored()).toMatchObject({ enabled: false, consent: false, source: "shared", ownKey: "" });
    expect(screen.queryByRole("button", { name: "Withdraw consent" })).toBeNull();
  });
});

describe("AiSettingsPanel: the key", () => {
  it("uses the shared key by default and shows no key field", () => {
    renderPanel();
    expect((screen.getByRole("radio", { name: /Shared key/ }) as HTMLInputElement).checked).toBe(true);
    expect(keyInput()).toBeNull();
  });

  it("asks for the own key in a password field that does not autofill", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("radio", { name: /My own key/ }));

    const input = keyInput()!;
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(stored().source).toBe("own");
  });

  it("saves the trimmed key, then shows only its end", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("radio", { name: /My own key/ }));
    fireEvent.change(keyInput()!, { target: { value: `  ${KEY}  ` } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(stored().ownKey).toBe(KEY);
    expect(screen.getByText("Saved key: sk-ant-…1234")).not.toBeNull();
    expect(keyInput()).toBeNull();
    expect(document.body.textContent).not.toContain("api03");
    expect(screen.getByRole("status").textContent).toBe("Key saved in this browser.");
  });

  it("replaces and deletes a saved key", () => {
    updateAiSettings({ source: "own", ownKey: KEY });
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(keyInput()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(stored().ownKey).toBe(KEY);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(stored().ownKey).toBe("");
    expect(keyInput()).not.toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Key deleted.");
  });

  it("tests the typed key without saving it, and shows OK", async () => {
    vi.mocked(testOwnKey).mockResolvedValue(undefined);
    updateAiSettings({ source: "own" });
    renderPanel();

    fireEvent.change(keyInput()!, { target: { value: KEY } });
    fireEvent.click(screen.getByRole("button", { name: "Test the key" }));

    expect(testOwnKey).toHaveBeenCalledWith(KEY);
    expect(await screen.findByText("The key works.")).not.toBeNull();
    expect(stored().ownKey).toBe("");
  });

  it("tests the saved key and shows the error text", async () => {
    vi.mocked(testOwnKey).mockRejectedValue(new AiError("bad_key"));
    updateAiSettings({ source: "own", ownKey: KEY });
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Test the key" }));

    expect(testOwnKey).toHaveBeenCalledWith(KEY);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Claude refused this key. Check it in AI settings, or create a new one.");
  });

  it("the test button is off with no key at all", () => {
    updateAiSettings({ source: "own" });
    renderPanel();
    expect((screen.getByRole("button", { name: "Test the key" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("links to the Claude key page in a new tab", () => {
    updateAiSettings({ source: "own" });
    renderPanel();
    const link = screen.getByRole("link", { name: "Create a key" });
    expect(link.getAttribute("href")).toBe("https://platform.claude.com/settings/keys");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText(/stored only in this browser/)).not.toBeNull();
  });

  it("chooses the model for the own key", () => {
    updateAiSettings({ source: "own", ownKey: KEY });
    renderPanel();

    expect((screen.getByRole("radio", { name: /Haiku/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Sonnet/ }));
    expect(stored().model).toBe("sonnet");
  });
});

describe("maskKey", () => {
  it("keeps the start of an Anthropic key and its last four characters", () => {
    expect(maskKey(KEY)).toBe("sk-ant-…1234");
    expect(maskKey("other-1234")).toBe("…1234");
  });
});
