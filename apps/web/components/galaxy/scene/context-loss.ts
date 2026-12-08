import { useEffect, useLayoutEffect, useRef } from "react";

/** How long a lost WebGL context has to come back before the scene gives up. */
export const RESTORE_TIMEOUT_MS = 5000;

/**
 * Keeps a canvas through a brief WebGL context loss and calls `onLost` if the
 * browser doesn't restore the context within RESTORE_TIMEOUT_MS. The latest
 * `onLost` is read when the time runs out, so a caller that passes a new
 * function on every render doesn't restart the listeners, which would drop a
 * pending report.
 */
export function useLostContextReport(
  canvas: HTMLCanvasElement,
  onLost: () => void,
): void {
  const latestOnLost = useRef(onLost);
  useLayoutEffect(() => {
    latestOnLost.current = onLost;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lost = (event: Event) => {
      // Without preventDefault the browser never restores the context.
      event.preventDefault();
      clearTimeout(timer);
      timer = setTimeout(() => latestOnLost.current(), RESTORE_TIMEOUT_MS);
    };
    const restored = () => clearTimeout(timer);
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    return () => {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      clearTimeout(timer);
    };
  }, [canvas]);
}
