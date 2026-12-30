import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { atOnce, inTurn } from "./in-turn";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("starts at most two searches a second and eight in ten seconds, without those not wanted any more, and goes on after a failure", async () => {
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
  const others = ["b", "c", "d", "e", "f", "g", "h", "i"].map((name) =>
    search(name, wanted),
  );
  left.abort();
  await vi.runAllTimersAsync();

  expect(await first).toBe("No connection");
  expect((await Promise.all(others)).join("")).toBe("bcdefghi");
  expect(started).toEqual([
    ["failing", 0],
    ["b", 0],
    ["c", 1100],
    ["d", 1100],
    ["e", 2200],
    ["f", 2200],
    ["g", 3300],
    ["h", 3300],
    ["i", 10100],
  ]);
});

it("leaves time for the searches of single records, which the API counts too", async () => {
  // Long after the searches of the test above.
  vi.setSystemTime(Date.now() + 60_000);
  const from = Date.now();
  let started: number | null = null;
  for (let i = 0; i < 8; i++) void atOnce(async () => {});

  void inTurn(new AbortController().signal, async () => {
    started = Date.now() - from;
  });
  await vi.runAllTimersAsync();

  expect(started).toBe(10100);
});
