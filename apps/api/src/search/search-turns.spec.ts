import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaService } from "../prisma/prisma.service";
import {
  SEARCH_BUSY,
  SEARCH_CANCELLED,
  SearchTurns,
  TOO_MANY_SEARCHES,
} from "./search-turns";

/** Turns with a pool of 10 connections, of which searches may hold 3. */
function setUp() {
  const turns = new SearchTurns({ connectionPoolSize: 10 } as PrismaService);
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  /** Asks for a search that runs until finish is called with its name. */
  const ask = (person: string, name: string, signal?: AbortSignal) =>
    turns
      .run(
        person,
        async () => {
          started.push(name);
          await new Promise<void>((resolve) => finish.set(name, resolve));
          return name;
        },
        signal,
      )
      .catch((error: Error) => error.message);
  const end = async (name: string) => {
    await vi.advanceTimersByTimeAsync(0);
    finish.get(name)!();
    await vi.advanceTimersByTimeAsync(0);
  };
  return { ask, end, started, turns };
}

describe("The turns of searches in one process", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("runs two searches of one person at a time, and three of everyone", async () => {
    const { ask, started } = setUp();

    for (const name of ["a1", "a2", "a3"]) void ask("ana", name);
    for (const name of ["b1", "b2"]) void ask("ben", name);
    await vi.advanceTimersByTimeAsync(0);

    expect(started).toEqual(["a1", "a2", "b1"]);
  });

  it("starts the search that waited longest and may start when one ends", async () => {
    const { ask, end, started } = setUp();
    for (const name of ["a1", "a2", "a3"]) void ask("ana", name);
    for (const name of ["b1", "b2"]) void ask("ben", name);

    // Ana still runs two, so it is Ben's turn.
    await end("b1");
    expect(started).toEqual(["a1", "a2", "b1", "b2"]);
    await end("a1");
    expect(started).toEqual(["a1", "a2", "b1", "b2", "a3"]);
  });

  it("gives the turn back when a search fails", async () => {
    const { turns } = setUp();
    for (let at = 0; at < 5; at += 1) {
      await expect(
        turns.run("ana", () => Promise.reject(new Error("no"))),
      ).rejects.toThrow("no");
    }

    expect(await turns.run("ana", () => Promise.resolve("found"))).toBe(
      "found",
    );
  });

  it("refuses a person's ninth search at once, and still takes another person's", async () => {
    const { ask, started } = setUp();
    for (let at = 1; at <= 8; at += 1) void ask("ana", `a${at}`);

    expect(await ask("ana", "a9")).toBe(TOO_MANY_SEARCHES);
    void ask("ben", "b1");
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(["a1", "a2", "b1"]);
  });

  it("gives the places of a person's cancelled searches to their next one", async () => {
    const { ask, end, started } = setUp();
    for (const name of ["a1", "a2"]) void ask("ana", name);
    const typing = new AbortController();
    const dropped = ["a3", "a4", "a5", "a6", "a7", "a8"].map((name) =>
      ask("ana", name, typing.signal),
    );

    typing.abort();
    void ask("ana", "a9");
    await end("a1");

    expect(await Promise.all(dropped)).toEqual(
      dropped.map(() => SEARCH_CANCELLED),
    );
    expect(started).toEqual(["a1", "a2", "a9"]);
  });

  it("says that search is busy after five seconds without a turn", async () => {
    const { ask, end, started } = setUp();
    for (const name of ["a1", "a2"]) void ask("ana", name);
    const third = ask("ana", "a3");

    await vi.advanceTimersByTimeAsync(5_000);

    expect(await third).toBe(SEARCH_BUSY);
    await end("a1");
    expect(started).toEqual(["a1", "a2"]);
  });
});
