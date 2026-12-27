import { act, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider, useToast, type ToastOptions } from "./Toast";

function Opener({ toast }: { toast: ToastOptions }) {
  const show = useToast();
  return <button onClick={() => show(toast)}>open</button>;
}
const open = (toast: ToastOptions) => {
  render(<ToastProvider><Opener toast={toast} /></ToastProvider>);
  fireEvent.click(screen.getByText("open"));
};

describe("Toast", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("shows a message, then takes it away", () => {
    open({ message: "Saved" });
    expect(screen.getByRole("status").textContent).toContain("Saved");
    act(() => void vi.advanceTimersByTime(4000));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("runs the action once and closes", () => {
    const undo = vi.fn();
    open({ message: "Removed", action: { label: "Undo", onClick: undo } });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("stays while the pointer is on it", () => {
    open({ message: "Removed", duration: 1000 });
    fireEvent.mouseEnter(screen.getByRole("status"));
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.getByRole("status")).not.toBeNull();
    fireEvent.mouseLeave(screen.getByRole("status"));
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("announces an error as an alert", () => {
    open({ message: "Failed", tone: "error" });
    expect(screen.getByRole("alert").textContent).toContain("Failed");
  });
});
