import { render, screen } from "@testing-library/react";
import { ErrorBoundary } from "./ErrorBoundary";
import { logError } from "../services/errorLogs";

vi.mock("../services/errorLogs", () => ({ logError: vi.fn() }));

const Broken = () => {
  throw new Error("cannot render");
};

describe("ErrorBoundary", () => {
  it("shows a message and a Reload button instead of a white page, and records the error", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>
    );
    expect(screen.getByRole("alert").textContent).toContain("Something went wrong");
    expect(screen.getByRole("button", { name: "Reload" })).not.toBeNull();
    expect(logError).toHaveBeenCalledWith("window", expect.objectContaining({ message: "cannot render" }));
    vi.restoreAllMocks();
  });
});
