import * as Sentry from "@sentry/nextjs";
import { errorReportingOptions } from "@/lib/error-reporting";

/** Starts error reporting on the server when NEXT_PUBLIC_SENTRY_DSN is set. */
export function register() {
  const options = errorReportingOptions();
  if (options && process.env.NEXT_RUNTIME === "nodejs") Sentry.init(options);
}

/**
 * Reports errors thrown while rendering pages and running route handlers
 * and server actions. Without a DSN the SDK is not started and this does
 * nothing.
 */
export const onRequestError = Sentry.captureRequestError;
