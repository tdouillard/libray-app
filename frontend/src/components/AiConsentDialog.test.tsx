import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n/I18nContext";
import { AiConsentDialog } from "./AiConsentDialog";

const renderDialog = (open: boolean, onAccept = vi.fn(), onCancel = vi.fn()) => {
  const ui = (isOpen: boolean) => (
    <I18nProvider>
      <AiConsentDialog open={isOpen} onAccept={onAccept} onCancel={onCancel} />
    </I18nProvider>
  );
  const view = render(ui(open));
  return { onAccept, onCancel, rerender: (isOpen: boolean) => view.rerender(ui(isOpen)) };
};

afterEach(() => {
  window.localStorage.clear();
});

describe("AiConsentDialog", () => {
  it("shows nothing while closed", () => {
    renderDialog(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("explains what leaves the device, with the privacy policy in a new tab", () => {
    renderDialog(true);

    expect(screen.getByRole("dialog", { name: "Send your photo to Claude?" })).not.toBeNull();
    expect(screen.getByText(/will leave this device/)).not.toBeNull();
    expect(screen.getByText(/Location data is removed/)).not.toBeNull();

    const link = screen.getByRole("link", { name: "Anthropic privacy policy" });
    expect(link.getAttribute("href")).toBe("https://www.anthropic.com/legal/privacy");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("keeps 'Turn on' disabled until the checkbox is ticked", () => {
    const { onAccept } = renderDialog(true);
    const turnOn = screen.getByRole("button", { name: "Turn on" }) as HTMLButtonElement;

    expect(turnOn.disabled).toBe(true);
    fireEvent.click(turnOn);
    expect(onAccept).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox", { name: "I understand that my photos leave this device" }));
    expect(turnOn.disabled).toBe(false);
    fireEvent.click(turnOn);
    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it("cancels with the Cancel button and with Escape", () => {
    const { onCancel, onAccept } = renderDialog(true);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onAccept).not.toHaveBeenCalled();
  });

  it("starts unticked each time it is opened", () => {
    const { rerender } = renderDialog(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true);

    rerender(false);
    rerender(true);

    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("button", { name: "Turn on" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
