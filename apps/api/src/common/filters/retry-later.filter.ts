import { ArgumentsHost, Catch, ExceptionFilter } from "@nestjs/common";
import type { Response } from "express";
import { RetryLaterException } from "../../images/svg-render";

/** Sends a RetryLaterException as 503 with a Retry-After header. */
@Catch(RetryLaterException)
export class RetryLaterFilter implements ExceptionFilter {
  catch(exception: RetryLaterException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    res
      .status(exception.getStatus())
      .setHeader("Retry-After", String(exception.retryAfterSeconds))
      .json(exception.getResponse());
  }
}
