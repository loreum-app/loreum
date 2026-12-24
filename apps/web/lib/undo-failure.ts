import { ApiError } from "./api";

/** Answers of a proxy that stopped waiting for the API. */
const GATEWAY_STATUSES = new Set([502, 504, 524]);

/**
 * What to tell the user about an undo that didn't succeed. Cloudflare ends a
 * request after 100 seconds, and the browser then sees a failed connection,
 * while the API goes on with the undo.
 */
export function undoFailureText(error: unknown): string {
  if (error instanceof ApiError && !GATEWAY_STATUSES.has(error.status)) {
    return error.message;
  }
  return "No answer came back, so the change may or may not be undone. A very large undo can take a few minutes and goes on without this page. Wait a little, then reload to check.";
}
