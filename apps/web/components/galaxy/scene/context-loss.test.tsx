import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTORE_TIMEOUT_MS, useLostContextReport } from "./context-loss";

function Watcher({
  canvas,
  onLost,
}: {
  canvas: HTMLCanvasElement;
  onLost: () => void;
}) {
  useLostContextReport(canvas, onLost);
  return null;
}

function loseContext(canvas: HTMLCanvasElement) {
  act(() => {
    canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  });
}

let canvas: HTMLCanvasElement;

beforeEach(() => {
  vi.useFakeTimers();
  canvas = document.createElement("canvas");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useLostContextReport", () => {
  it("reports a context that isn't restored in time", () => {
    const onLost = vi.fn();
    render(<Watcher canvas={canvas} onLost={onLost} />);

    loseContext(canvas);
    act(() => vi.advanceTimersByTime(RESTORE_TIMEOUT_MS));

    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when the browser restores the context in time", () => {
    const onLost = vi.fn();
    render(<Watcher canvas={canvas} onLost={onLost} />);

    loseContext(canvas);
    act(() => {
      vi.advanceTimersByTime(RESTORE_TIMEOUT_MS - 1);
      canvas.dispatchEvent(new Event("webglcontextrestored"));
      vi.advanceTimersByTime(RESTORE_TIMEOUT_MS);
    });

    expect(onLost).not.toHaveBeenCalled();
  });

  it("still reports the loss, to the newest callback, when the page re-renders with a new callback during the wait", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Watcher canvas={canvas} onLost={first} />);

    loseContext(canvas);
    act(() => vi.advanceTimersByTime(RESTORE_TIMEOUT_MS / 2));
    rerender(<Watcher canvas={canvas} onLost={second} />);
    act(() => vi.advanceTimersByTime(RESTORE_TIMEOUT_MS / 2));

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("keeps the browser able to restore the context", () => {
    render(<Watcher canvas={canvas} onLost={vi.fn()} />);
    const event = new Event("webglcontextlost", { cancelable: true });

    act(() => {
      canvas.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
  });
});
