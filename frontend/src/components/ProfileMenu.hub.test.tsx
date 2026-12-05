import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ProfileMenu } from "./ProfileMenu";
import { I18nProvider } from "../i18n/I18nContext";

const auth = {
  user: { id: "u1", email: "me@example.com", user_metadata: {} } as Record<string, unknown>,
  displayName: "me",
  initials: "ME",
  isAdmin: false,
  signOut: vi.fn(),
  saveLanguage: vi.fn(),
  avatarUrl: vi.fn().mockResolvedValue(""),
};
vi.mock("../auth/AuthContext", () => ({ useAuth: () => auth }));

describe("ProfileMenu hub link", () => {
  it("is the first menu item and goes to the hub in the same tab", () => {
    render(
      <MemoryRouter>
        <I18nProvider>
          <ProfileMenu />
        </I18nProvider>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "Profile menu" }));

    const items = screen.getAllByRole("menuitem");
    expect(items[0].textContent).toContain("← Hub");
    expect(items[0].getAttribute("href")).toBe("https://hub.tdouillard.fr/");
    expect(items[0].getAttribute("target")).toBeNull();
  });
});
