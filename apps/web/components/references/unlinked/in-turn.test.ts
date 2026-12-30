import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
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

const refused = () => new ApiError(429, {}, "Too quickly", 40);

it("sends a refused search again after the time the API gives, and the next one after it", async () => {
  vi.setSystemTime(Date.now() + 120_000);
  const from = Date.now();
  const started: [string, number][] = [];
  const { signal } = new AbortController();
  const answers = [() => Promise.reject(refused()), async () => "found"];

  const first = inTurn(signal, () => {
    started.push(["first", Date.now() - from]);
    return answers.shift()!();
  });
  void inTurn(signal, async () => {
    started.push(["second", Date.now() - from]);
  });
  await vi.runAllTimersAsync();

  expect(await first).toBe("found");
  expect(started).toEqual([
    ["first", 0],
    ["first", 40_000],
    ["second", 40_000],
  ]);
});

it("gives up after three refusals, and at once on another error", async () => {
  vi.setSystemTime(Date.now() + 240_000);
  const search = vi.fn(() => Promise.reject(refused()));
  const ended = atOnce(search).catch((err: Error) => err.message);
  await vi.runAllTimersAsync();
  expect(await ended).toBe("Too quickly");
  expect(search).toHaveBeenCalledTimes(3);

  const broken = vi.fn(() => Promise.reject(new ApiError(500, {}, "Broken")));
  await expect(atOnce(broken)).rejects.toThrow("Broken");
  expect(broken).toHaveBeenCalledTimes(1);
});

it("lets the next search go on when nobody waits for a refused one any more", async () => {
  vi.setSystemTime(Date.now() + 360_000);
  const from = Date.now();
  const left = new AbortController();
  let started: number | null = null;
  inTurn(left.signal, () => Promise.reject(refused())).catch(() => {});
  void inTurn(new AbortController().signal, async () => {
    started = Date.now() - from;
  });
  await vi.advanceTimersByTimeAsync(5_000);

  left.abort();
  await vi.advanceTimersByTimeAsync(0);

  expect(started).toBe(5_000);
});
