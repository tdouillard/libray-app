import { render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n/I18nContext";
import { SpineImage } from "./SpineImage";

describe("SpineImage", () => {
  it("shows the picture up to 80 CSS px high, keeping its aspect, so that it stays sharp on a phone", () => {
    render(
      <I18nProvider>
        <SpineImage src="data:image/jpeg;base64,AA" />
      </I18nProvider>
    );
    const img = screen.getByRole("button", { name: "Enlarge the photo of the spine" }).querySelector("img");
    expect(img).toHaveClass("h-auto", "max-h-20", "max-w-full", "object-contain");
    expect(img).not.toHaveClass("max-h-14");
  });
});
