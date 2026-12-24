import type { Response } from "express";

/**
 * An AbortSignal that fires when the client goes away before the response
 * is sent, so work done only for that response can stop.
 */
export function untilClientLeaves(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
}
