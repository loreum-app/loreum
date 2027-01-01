import { HttpException } from "@nestjs/common";
import type { Response } from "express";

/** Thrown to end work nobody waits for; the answer reaches no one. */
export const clientGone = () =>
  new HttpException("The request was closed.", 499);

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
