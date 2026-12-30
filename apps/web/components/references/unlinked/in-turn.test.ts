import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inTurn } from "./in-turn";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("starts at most two searches a second, leaves out those not wanted any more, and goes on after a failure", async () => {
  const from = Date.now();
  const started: [string, number][] = [];
  const search = (name: string, signal: AbortSignal) =>
    inTurn(signal, async () => {
      started.push([name, Date.now() - from]);
      if (name === "failing") throw new Error("No connection");
      return name;
    });
  const wanted = new AbortController().signal;
  const left = new AbortController();

  const first = search("failing", wanted).catch((err: Error) => err.message);
  void search("left", left.signal);
  const last = search("last", wanted);
  left.abort();
  await vi.runAllTimersAsync();

  expect(await first).toBe("No connection");
  expect(await last).toBe("last");
  expect(started).toEqual([
    ["failing", 0],
    ["last", 600],
  ]);
});
