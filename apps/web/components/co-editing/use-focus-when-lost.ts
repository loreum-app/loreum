import { useEffect, type RefObject } from "react";

/**
 * Focuses `target` as it appears, if the editor that had the focus is gone.
 * Whoever was typing would otherwise scroll the page with the next space, and
 * miss what is shown in the editor's place.
 */
export function useFocusWhenLost(
  target: RefObject<HTMLElement | null>,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled || document.activeElement !== document.body) return;
    target.current?.focus({ preventScroll: true });
    target.current?.scrollIntoView?.({ block: "center" });
  }, [target, enabled]);
}
