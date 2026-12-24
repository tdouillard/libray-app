import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useWakeLock } from "./useWakeLock";

afterEach(() => {
  Reflect.deleteProperty(navigator, "wakeLock");
});

it("holds the screen on while active, and lets it go after", async () => {
  const release = vi.fn(async () => undefined);
  const request = vi.fn(async () => ({ release }));
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
  const { rerender } = renderHook(({ active }) => useWakeLock(active), { initialProps: { active: false } });
  expect(request).not.toHaveBeenCalled();
  rerender({ active: true });
  await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
  rerender({ active: false });
  await waitFor(() => expect(release).toHaveBeenCalled());
});

it("does nothing where the browser has no wake lock", () => {
  expect(() => renderHook(() => useWakeLock(true))).not.toThrow();
});
