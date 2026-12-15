import { ArgumentsHost, Catch, HttpException } from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import * as Sentry from "@sentry/node";
import type { Request } from "express";

/**
 * Reports an exception that became a 5xx response, or one that is not an
 * HTTP error at all, to the error tracker (see observability/
 * error-reporting.ts). Expected client errors (4xx HttpExceptions) are not
 * reported. Without SENTRY_DSN the SDK is not started and this does nothing.
 */
export function reportServerError(exception: unknown, req?: Request): void {
  if (exception instanceof HttpException && exception.getStatus() < 500) {
    return;
  }
  Sentry.captureException(exception, {
    tags: req
      ? {
          method: req.method,
          // The route pattern, never the URL, which can hold ids or tokens.
          route:
            (req.route as { path?: string } | undefined)?.path ?? "unmatched",
        }
      : undefined,
  });
}

/**
 * Catches every exception no narrower filter took, reports server errors,
 * and answers as Nest does by default.
 */
@Catch()
export class ErrorReportingFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    reportServerError(
      exception,
      host.getType() === "http"
        ? host.switchToHttp().getRequest<Request>()
        : undefined,
    );
    super.catch(exception, host);
  }
}
