import type { BackoffOptions, JobsOptions, MinimalJob } from "bullmq";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** The backoff type a job names to be retried on the ladder; the worker's `ladderBackoff` gives its delays. */
export const LADDER_BACKOFF = "ladder";

/**
 * When each try of a laddered job starts, measured from the first try's start: tried again 5 minutes, 20 minutes,
 * 1 hour, 2 hours and 4 hours after it, then given up on. A job given up on stays in BullMQ's failed set, which is
 * the dead-letter queue: it is logged and counted in loreum_queue_failed_jobs. Long enough to outlast an outage of an outside
 * service (the SMTP server, Cloudflare) of a few hours. Ported from perpetual-docketing.
 */
export const LADDER_TRY_STARTS_MS: readonly number[] = [
  0,
  5 * MINUTE,
  20 * MINUTE,
  HOUR,
  2 * HOUR,
  4 * HOUR,
];

/**
 * Which jobs given up on stay in a queue's failed set, the dead-letter queue:
 * those from the last 30 days, long enough to notice and look into them, up
 * to 10,000, so a burst of failures cannot grow Redis without limit.
 * QueueMetrics alerts well before the count is reached, so nothing is
 * dropped unseen.
 */
export const FAILED_JOB_RETENTION = {
  age: 30 * 24 * 60 * 60,
  count: 10_000,
} as const;

/** The options a laddered job is queued with: one attempt per rung. */
export const LADDER_JOB_OPTIONS = {
  attempts: LADDER_TRY_STARTS_MS.length,
  backoff: { type: LADDER_BACKOFF },
  removeOnFail: FAILED_JOB_RETENTION,
} satisfies JobsOptions;

/** What `nextTryAt` reads of a job while it runs. */
export type LadderJob = Pick<MinimalJob, "attemptsMade" | "processedOn"> & {
  opts: Pick<JobsOptions, "attempts" | "backoff">;
};

/**
 * When the queue will start this job's next try should the one under way fail, or null when it will not: the last
 * rung, or a job not on the ladder. Read while the try runs, when `attemptsMade` counts the tries before it and
 * `processedOn` is when it started.
 */
export function nextTryAt(job: LadderJob): Date | null {
  if (!onLadder(job.opts.backoff) || job.processedOn === undefined) return null;
  const tryNumber = job.attemptsMade + 1;
  if (tryNumber >= (job.opts.attempts ?? 1)) return null;
  const gap = gapAfterTry(tryNumber);
  return gap === null ? null : new Date(job.processedOn + gap);
}

/**
 * BullMQ's custom backoff, given to the worker whose jobs use the ladder. BullMQ calls it after try `tryNumber`
 * failed, with `processedOn` still that try's start, and waits the delay it returns. Each try is timed from the one
 * before, so the tries start on the ladder's times however long each took. A type other than the ladder is a
 * programming error: the built-in types never reach a custom strategy.
 */
export function ladderBackoff(
  tryNumber: number,
  type?: string,
  _err?: Error,
  job?: MinimalJob,
): number {
  if (type !== LADDER_BACKOFF)
    throw new Error(`no backoff strategy named ${String(type)}`);
  const gap = gapAfterTry(tryNumber);
  // -1 tells BullMQ not to retry: past the last rung, which `attempts` already prevents.
  if (gap === null) return -1;
  const startedAt = job?.processedOn ?? Date.now();
  return Math.max(0, startedAt + gap - Date.now());
}

/** The wait from try `tryNumber`'s start (1-based) to the next try's, or null after the last. */
function gapAfterTry(tryNumber: number): number | null {
  const start = LADDER_TRY_STARTS_MS[tryNumber - 1];
  const next = LADDER_TRY_STARTS_MS[tryNumber];
  return start === undefined || next === undefined ? null : next - start;
}

function onLadder(backoff: number | BackoffOptions | undefined): boolean {
  return typeof backoff === "object" && backoff.type === LADDER_BACKOFF;
}
