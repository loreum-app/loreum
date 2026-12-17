import { Injectable, Logger, NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { describeTracker, trackerOf } from "../common/utils/tracker";
import { MetricsService } from "./metrics.service";

const SLOW_REQUEST_MS = 3000;

/**
 * Counts and times every API request. Failed (5xx) and slow requests also get
 * a log line. Refused requests are only counted: a client that is being
 * rate limited would otherwise flood the log, and the abuse monitor reports
 * it instead.
 */
@Injectable()
export class RequestMetricsMiddleware implements NestMiddleware {
  private readonly logger = new Logger("Request");

  constructor(private readonly metrics: MetricsService) {}

  use(req: Request, res: Response, next: NextFunction) {
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      // The route pattern, not the URL: unmatched paths (scanners) share one
      // label so they cannot create series.
      const route =
        (req.route as { path?: string } | undefined)?.path ?? "unmatched";
      this.metrics.requests.inc({
        method: req.method,
        route,
        status_class: `${Math.floor(res.statusCode / 100)}xx`,
      });
      this.metrics.duration.observe({ method: req.method, route }, seconds);

      const ms = Math.round(seconds * 1000);
      if (res.statusCode >= 500 || ms >= SLOW_REQUEST_MS) {
        this.logger.warn(
          `${req.method} ${route} -> ${res.statusCode} ${ms}ms ` +
            `client=${describeTracker(trackerOf(req))} ip=${req.ip}`,
        );
      }
    });
    next();
  }
}
