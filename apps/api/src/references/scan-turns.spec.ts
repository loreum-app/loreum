import { describe, expect, it } from "vitest";
import { SCAN_BUSY, ScanTurns, Slices, type ScanRequest } from "./scan-turns";

/** Scans that run until they are told to end, by the name of each. */
function scansIn(turns: ScanTurns) {
  const started: string[] = [];
  const settle = () => new Promise(setImmediate);
  return {
    started,
    settle,
    begin(name: string, request: Partial<ScanRequest> = {}) {
      const state = { end: () => {}, fail: () => {} };
      const done = turns.run(
        { person: name, world: name, wholeWorld: true, ...request },
        () =>
          new Promise<void>((resolve, reject) => {
            started.push(name);
            state.end = resolve;
            state.fail = () => reject(new Error("The scan failed."));
          }),
      );
      done.catch(() => {});
      return Object.assign(state, { done });
    },
  };
}

describe("Turns of scans", () => {
  it("runs two at a time and starts the next when one ends, also when it fails", async () => {
    const { begin, started, settle } = scansIn(new ScanTurns());
    const a = begin("a");
    const b = begin("b");
    begin("c");
    begin("d");
    await settle();
    expect(started).toEqual(["a", "b"]);

    a.end();
    await settle();
    expect(started).toEqual(["a", "b", "c"]);

    b.fail();
    await expect(b.done).rejects.toThrow("The scan failed.");
    await settle();
    expect(started).toEqual(["a", "b", "c", "d"]);
  });

  it("starts another person's scan before a person's second, and reads a world whole once at a time", async () => {
    const { begin, started, settle } = scansIn(new ScanTurns());
    const first = begin("first", { person: "mira" });
    begin("second", { person: "mira" });
    begin("same world", { world: "first" });
    begin("other person");
    await settle();
    expect(started).toEqual(["first", "other person"]);

    first.end();
    await settle();
    expect(started).toEqual(["first", "other person", "second"]);
  });

  it("runs scans of a few records while whole worlds are read", async () => {
    const { begin, started, settle } = scansIn(new ScanTurns());
    begin("a");
    begin("b");
    begin("c");
    begin("record", { person: "a", world: "a", wholeWorld: false });
    await settle();
    expect(started).toEqual(["a", "b", "record"]);
  });

  it("refuses a scan when too many wait, sooner for one person", async () => {
    const { begin } = scansIn(new ScanTurns());
    for (let i = 0; i < 6; i++) begin(`mira ${i}`, { person: "mira" });
    await expect(begin("mira 6", { person: "mira" }).done).rejects.toThrow(
      SCAN_BUSY,
    );
    for (let i = 0; i < 16; i++) begin(`other ${i}`);
    await expect(begin("last").done).rejects.toThrow(SCAN_BUSY);
  });

  it("doesn't start a scan that can't wait while another reads the same world", async () => {
    const turns = new ScanTurns();
    const { begin } = scansIn(turns);
    const now = (world: string) =>
      turns.runNow({ person: "mira", world, wholeWorld: true }, async () => 7);
    const a = begin("a");

    expect(await now("a")).toBeNull();
    expect(await now("b")).toBe(7);
    a.end();
    await a.done;
    expect(await now("a")).toBe(7);
  });

  it("gives up the turn of a scan whose client left while it waited", async () => {
    const { begin, started, settle } = scansIn(new ScanTurns());
    const a = begin("a");
    begin("b");
    const client = new AbortController();
    const left = begin("left", { signal: client.signal });
    begin("next");

    client.abort();
    await expect(left.done).rejects.toThrow("The request was closed.");
    a.end();
    await settle();
    expect(started).toEqual(["a", "b", "next"]);
  });

  it("lets other work run during a long one, and ends it when its client left", async () => {
    const client = new AbortController();
    let steps = 0;
    function* endless(): Generator<void, void> {
      for (;;) {
        steps++;
        yield;
      }
    }
    setTimeout(() => client.abort(), 40);

    await expect(new Slices(client.signal).run(endless())).rejects.toThrow(
      "The request was closed.",
    );
    expect(steps).toBeGreaterThan(1);
  });
});
