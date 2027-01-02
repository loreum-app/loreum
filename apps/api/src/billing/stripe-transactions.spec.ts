import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaService } from "../prisma/prisma.service";
import { StripeTransactions } from "./stripe-transactions";

/** Transactions that end when the test says so; `started` lists the begun. */
function heldTransactions() {
  const started: string[] = [];
  const release = new Map<string, () => void>();
  const transactions = new StripeTransactions({
    $transaction: (work: () => Promise<unknown>) => work(),
  } as unknown as PrismaService);
  const start = (name: string, account: string, fromStripe: boolean) =>
    transactions.run(
      account,
      async () => {
        started.push(name);
        await new Promise<void>((resolve) => release.set(name, resolve));
        return name;
      },
      { fromStripe },
    );
  /** For an event from Stripe. */
  const run = (name: string, account = name) => start(name, account, true);
  /** For a request from a person. */
  const ask = (name: string) => start(name, name, false);
  return { started, release, run, ask };
}

describe("StripeTransactions", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs three at a time and starts the next in line when one ends", async () => {
    const { started, release, run } = heldTransactions();
    const first = run("a");
    void run("b");
    void run("c");
    const fourth = run("d");
    await vi.waitFor(() => expect(started).toEqual(["a", "b", "c"]));

    release.get("a")!();
    await first;
    await vi.waitFor(() => expect(started).toEqual(["a", "b", "c", "d"]));
    release.get("d")!();

    expect(await fourth).toBe("d");
  });

  it("runs one at a time for an account, and others overtake those waiting", async () => {
    const { started, release, run } = heldTransactions();
    void run("dana 1", "dana");
    const second = run("dana 2", "dana");
    void run("dana 3", "dana");
    void run("ravi", "ravi");
    void run("mira", "mira");
    await vi.waitFor(() => expect(started).toEqual(["dana 1", "ravi", "mira"]));

    release.get("dana 1")!();
    await vi.waitFor(() =>
      expect(started).toEqual(["dana 1", "ravi", "mira", "dana 2"]),
    );
    release.get("dana 2")!();

    expect(await second).toBe("dana 2");
  });

  it("keeps a place for Stripe's events while people's requests wait", async () => {
    const { started, release, run, ask } = heldTransactions();
    void ask("a");
    void ask("b");
    void ask("c");
    void run("event");
    await vi.waitFor(() => expect(started).toEqual(["a", "b", "event"]));

    release.get("event")!();
    void run("next event");
    await vi.waitFor(() =>
      expect(started).toEqual(["a", "b", "event", "next event"]),
    );
    release.get("a")!();

    await vi.waitFor(() =>
      expect(started).toEqual(["a", "b", "event", "next event", "c"]),
    );
  });

  it("refuses one that waited too long, and keeps serving the others", async () => {
    vi.useFakeTimers();
    const { started, release, run } = heldTransactions();
    for (const name of ["a", "b", "c"]) void run(name);
    const refused = expect(run("late")).rejects.toThrow(
      "Billing is busy just now. Try again in a moment.",
    );
    await vi.advanceTimersByTimeAsync(15_000);
    await refused;

    release.get("a")!();
    void run("next");
    await vi.advanceTimersByTimeAsync(0);

    expect(started).toEqual(["a", "b", "c", "next"]);
  });
});
