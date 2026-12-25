import { describe, expect, it } from "vitest";
import { SCAN_BUSY, ScanTurns } from "./scan-turns";

/** A scan that runs until it is told to end. */
function scan(turns: ScanTurns) {
  const state = { started: false, end: () => {}, fail: () => {} };
  const done = turns.run(
    () =>
      new Promise<void>((resolve, reject) => {
        state.started = true;
        state.end = resolve;
        state.fail = () => reject(new Error("The scan failed."));
      }),
  );
  return Object.assign(state, { done });
}
const settle = () => new Promise(setImmediate);

describe("Turns of scans", () => {
  it("runs two at a time and starts the next when one ends, also when it fails", async () => {
    const turns = new ScanTurns();
    const scans = Array.from({ length: 4 }, () => scan(turns));
    const started = () => scans.map((s) => s.started);
    await settle();
    expect(started()).toEqual([true, true, false, false]);

    scans[0]!.end();
    await scans[0]!.done;
    await settle();
    expect(started()).toEqual([true, true, true, false]);

    scans[1]!.fail();
    await expect(scans[1]!.done).rejects.toThrow("The scan failed.");
    await settle();
    expect(started()).toEqual([true, true, true, true]);
  });

  it("refuses a scan when too many wait already", async () => {
    const turns = new ScanTurns();
    for (let i = 0; i < 22; i++) scan(turns);

    await expect(turns.run(async () => {})).rejects.toThrow(SCAN_BUSY);
  });
});
