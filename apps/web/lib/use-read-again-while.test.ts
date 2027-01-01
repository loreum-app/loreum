import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useReadAgainWhile } from "./use-read-again-while";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("starts no read while the last one is on its way, and goes on after it", async () => {
  const ends: (() => void)[] = [];
  const read = vi.fn(() => new Promise<void>((resolve) => ends.push(resolve)));
  renderHook(() => useReadAgainWhile(true, read));

  await vi.advanceTimersByTimeAsync(6_000);
  expect(read).toHaveBeenCalledTimes(1);

  ends[0]!();
  await vi.advanceTimersByTimeAsync(1_500);
  expect(read).toHaveBeenCalledTimes(2);
});
