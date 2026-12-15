import type { MinimalJob } from "bullmq";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LADDER_BACKOFF,
  LADDER_JOB_OPTIONS,
  ladderBackoff,
  nextTryAt,
} from "./retry-ladder";

const MINUTE = 60 * 1000;
const FIRST_TRY = new Date("2026-10-16T12:30:00Z").getTime();

/** A laddered job during its try `tryNumber`, which started `startedAt`. */
const tryOf = (tryNumber: number, startedAt: number) => ({
  attemptsMade: tryNumber - 1,
  processedOn: startedAt,
  opts: LADDER_JOB_OPTIONS,
});

describe("A job on the retry ladder is tried again for four hours before it is given up on", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts its tries 5 minutes, 20 minutes, 1 hour, 2 hours and 4 hours after the first, then stops", () => {
    // Each try starts when the one before it planned, so the plan for each comes from the previous start.
    const starts = [FIRST_TRY];
    for (let tryNumber = 1; ; tryNumber++) {
      const next = nextTryAt(tryOf(tryNumber, starts[tryNumber - 1]!));
      if (next === null) break;
      starts.push(next.getTime());
    }
    expect(starts.map((at) => new Date(at).toISOString())).toEqual([
      "2026-10-16T12:30:00.000Z",
      "2026-10-16T12:35:00.000Z",
      "2026-10-16T12:50:00.000Z",
      "2026-10-16T13:30:00.000Z",
      "2026-10-16T14:30:00.000Z",
      "2026-10-16T16:30:00.000Z",
    ]);
  });

  it("waits from when the failed try started, so a slow try does not push the next one later", () => {
    // The second try started 12:35 and failed at 12:37; the third is due at 12:50, 13 minutes on.
    vi.useFakeTimers({ now: FIRST_TRY + 7 * MINUTE });
    const job = {
      ...tryOf(2, FIRST_TRY + 5 * MINUTE),
      name: "send-email",
    } as unknown as MinimalJob;
    expect(
      ladderBackoff(
        2,
        LADDER_BACKOFF,
        new Error("SMTP server answered 421 (ECONNECTION)"),
        job,
      ),
    ).toBe(13 * MINUTE);
  });

  it("keeps a job it gave up on for 30 days, up to 10,000 per queue", () => {
    expect(LADDER_JOB_OPTIONS).toEqual({
      attempts: 6,
      backoff: { type: LADDER_BACKOFF },
      removeOnFail: { age: 30 * 24 * 60 * 60, count: 10_000 },
    });
  });

  it("plans no retry for a job queued without the ladder", () => {
    expect(
      nextTryAt({ attemptsMade: 0, processedOn: FIRST_TRY, opts: {} }),
    ).toBeNull();
  });
});
