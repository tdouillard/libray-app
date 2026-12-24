import { useEffect } from "react";

/** Keeps the screen of the phone on while `active`: a locked phone pauses the page. Does nothing where unsupported. */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let over = false;
    const request = () => {
      // The browser drops the lock when the page is hidden: it is asked again when the user comes back.
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then(
        (granted) => {
          if (over) void granted.release();
          else lock = granted;
        },
        () => undefined // Refused (low battery): the scan goes on, the screen may turn off.
      );
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}
