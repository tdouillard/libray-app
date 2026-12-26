import { useEffect } from "react";

let locks = 0;
let previous = "";

/** Keeps the page still behind an open dialog. Counted: a dialog opened from another one does not free the page. */
export function useScrollLock(): void {
  useEffect(() => {
    if (locks === 0) {
      previous = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    locks += 1;
    return () => {
      locks -= 1;
      if (locks === 0) document.body.style.overflow = previous;
    };
  }, []);
}
