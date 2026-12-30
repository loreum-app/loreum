import { ApiError } from "./api";

/** Statuses that only a proxy sends, when the API gave it no usable answer. */
const PROXY_STATUSES = new Set([502, 504, 520, 521, 522, 523, 524]);

/**
 * Whether the API itself refused. It always answers in JSON; a proxy sends a
 * page of its own, such as a 503 while a release is switched.
 */
export function refusedByApi(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    !PROXY_STATUSES.has(error.status) &&
    typeof error.body === "object" &&
    error.body !== null
  );
}

/**
 * What to tell the user about an undo that didn't succeed. Cloudflare ends a
 * request after 100 seconds, and the browser then sees a failed connection,
 * while the API goes on with the undo. `refusal` comes before the API's reason
 * where the page doesn't say otherwise what was refused.
 */
export function undoFailureText(error: unknown, refusal = ""): string {
  if (refusedByApi(error)) return `${refusal}${error.message}`;
  return "No answer came back, so the change may or may not be undone. A very large undo can take a few minutes and goes on without this page. Wait a little, then reload to check.";
}
