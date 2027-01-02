import { Injectable, Logger, NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import type { AuthUser } from "../auth/types/jwt.types";
import { trackerOf } from "../common/utils/tracker";
import { MetricsService } from "./metrics.service";

const SLOW_REQUEST_MS = 3000;

/**
 * Counts and times every API request. Failed (5xx) and slow requests also get
 * a log line, and so do requests whose credentials or rights were refused (401
 * and 403), with the route's pattern and never its values. Rate-limited
 * requests are only counted: a client that sends too many would otherwise
 * flood the log, and the abuse monitor reports it instead.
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
            `client=${trackerOf(req)} ip=${req.ip}`,
        );
      } else if (wasRefused(req, res)) {
        const user = req.user as AuthUser | undefined;
        this.logger.log(
          `refused ${req.method} ${route} -> ${res.statusCode} ` +
            `user=${user?.id ?? "-"} client=${trackerOf(req)} ip=${req.ip}`,
        );
      }
    });
    next();
  }
}

/**
 * Whether a request's credentials or rights were refused. Leaves out a
 * visitor without credentials, whose every page asks who is signed in, and
 * the MCP endpoint, which writes its own line (McpAccessLogMiddleware).
 */
function wasRefused(req: Request, res: Response): boolean {
  if (res.statusCode === 403) return !isMcp(req);
  return (
    res.statusCode === 401 &&
    !isMcp(req) &&
    Boolean(req.headers.authorization || req.cookies?.["auth_token"])
  );
}

function isMcp(req: Request): boolean {
  return /^\/v1\/mcp(\/|\?|$)/.test(req.originalUrl);
}
