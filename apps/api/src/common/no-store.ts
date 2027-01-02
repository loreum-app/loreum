import type { NextFunction, Request, Response } from "express";

/**
 * Tells browsers and proxies not to keep an answer, which may hold what only
 * its reader may see. A route whose answers may be kept, such as an image,
 * sets its own Cache-Control, which replaces this one.
 */
export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "private, no-store");
  next();
}
