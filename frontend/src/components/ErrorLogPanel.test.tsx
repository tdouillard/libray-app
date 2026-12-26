import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../i18n/I18nContext";
import type { ErrorLog } from "../services/errorLogAdmin";

const rest = vi.hoisted(() => vi.fn<(path: string, init?: { method?: string }) => Promise<unknown>>());
vi.mock("../services/hub", () => ({ rest }));

import { ErrorLogPanel } from "./ErrorLogPanel";

const log = (n: number, extra: Partial<ErrorLog> = {}): ErrorLog => ({
  id: `id-${n}`,
  user_id: "12345678-aaaa",
  source: "shelf-photo",
  name: "TypeError",
  message: `Type error ${n}`,
  stack: "at readPhoto",
  page: "/scan",
  context: { steps: [{ step: "photo.decode", at: 1 }, { step: "photo.draw", at: 2 }], engine: "tesseract" },
  app_version: "0.44.0",
  user_agent: "Old iPad",
  occurred_at: "2026-12-26T08:00:00Z",
  created_at: "2026-12-26T08:00:01+00:00",
  ...extra,
});
const show = () => render(<I18nProvider><ErrorLogPanel /></I18nProvider>);

beforeEach(() => rest.mockReset().mockResolvedValue([]));
afterEach(() => vi.restoreAllMocks());

describe("ErrorLogPanel", () => {
  it("shows each error with its steps, stack, browser and context", async () => {
    rest.mockResolvedValue([log(1)]);
    show();
    expect(await screen.findByText(/TypeError: Type error 1/)).toBeInTheDocument();
    expect(screen.getByText("photo.decode → photo.draw")).toBeInTheDocument();
    expect(screen.getByText("at readPhoto")).toBeInTheDocument();
    expect(screen.getByText("Old iPad")).toBeInTheDocument();
    expect(screen.getByText(/"engine": "tesseract"/)).toBeInTheDocument();
  });

  it("filters by source", async () => {
    show();
    expect(await screen.findByText("No error recorded.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "camera" } });
    await waitFor(() => expect(rest.mock.lastCall![0]).toContain("source=eq.camera"));
    expect(await screen.findByText("No error recorded.")).toBeInTheDocument();
  });

  it("adds the older errors under the ones shown", async () => {
    rest.mockResolvedValueOnce(Array.from({ length: 50 }, (_, n) => log(n))).mockResolvedValueOnce([log(99)]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Show older errors" }));
    expect(await screen.findByText(/Type error 99/)).toBeInTheDocument();
    expect(screen.getByText(/Type error 0/)).toBeInTheDocument();
    // The "+" of the time zone is encoded: it would be read as a space.
    expect(rest.mock.lastCall![0]).toContain("created_at.lt.%222026-12-26T08%3A00%3A01%2B00%3A00%22");
    expect(screen.queryByRole("button", { name: "Show older errors" })).toBeNull();
  });

  it("deletes one error, and all of them only once confirmed", async () => {
    rest.mockResolvedValueOnce([log(1), log(2)]);
    show();
    await screen.findByText(/Type error 1/);
    fireEvent.click(screen.getAllByText("Delete")[0]);
    await waitFor(() => expect(screen.queryByText(/Type error 1/)).toBeNull());
    expect(rest).toHaveBeenLastCalledWith("/error_logs?id=eq.id-1", { method: "DELETE" });

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete all errors" }));
    expect(screen.getByText(/Type error 2/)).toBeInTheDocument();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete all errors" }));
    expect(await screen.findByText("No error recorded.")).toBeInTheDocument();
  });

  it("says why the errors cannot be loaded", async () => {
    rest.mockRejectedValue(new Error("offline"));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("offline");
  });
});
