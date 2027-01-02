import {
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  ThrottlerGuard,
  ThrottlerModuleOptions,
  ThrottlerStorage,
} from "@nestjs/throttler";
import { THROTTLER_OPTIONS } from "@nestjs/throttler/dist/throttler.constants";
import type { ThrottlerLimitDetail } from "@nestjs/throttler/dist/throttler.guard.interface";
import { Request, Response } from "express";
import { AbuseMonitor } from "../../observability/abuse-monitor";
import { MetricsService } from "../../observability/metrics.service";
import { ClientIdentity } from "../../throttle/client-identity";
import { ipTracker, trackerOf } from "../utils/tracker";

/**
 * Global rate limiter. A request signed in with an API key or OAuth token
 * counts against the person it acts as instead of the IP (see
 * ClientIdentity): hosted assistants such as claude.ai fan many users out of
 * a small egress range, so per-IP limits would throttle unrelated users
 * together. Everything else, including unverified tokens, counts against the
 * IP. Every refusal is counted for the
 * abuse monitor.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  constructor(
    @Inject(THROTTLER_OPTIONS) options: ThrottlerModuleOptions,
    @Inject(ThrottlerStorage) storageService: ThrottlerStorage,
    reflector: Reflector,
    private readonly abuse: AbuseMonitor,
    private readonly metrics: MetricsService,
    private readonly identity: ClientIdentity,
  ) {
    super(options, storageService, reflector);
  }

  /** Integration tests fire hundreds of requests per second from one IP. */
  protected async shouldSkip(): Promise<boolean> {
    return process.env.THROTTLE_DISABLED === "true";
  }

  // The library passes the context as well, though its type leaves it out.
  protected async getTracker(
    req: Request,
    context?: ExecutionContext,
  ): Promise<string> {
    return context ? this.identity.trackerOf(req, context) : ipTracker(req);
  }

  protected async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const req = context.switchToHttp().getRequest<Request>();
    const tracker = trackerOf(req);
    this.metrics.throttled.inc({
      route: (req.route as { path?: string } | undefined)?.path ?? "unmatched",
      client: tracker.startsWith("user:") ? "credential" : "ip",
    });
    await this.abuse.record("throttled", tracker);
    // The library only sets suffixed headers (Retry-After-short, ...), which
    // clients do not look for.
    const retryAfter = detail.timeToBlockExpire || detail.timeToExpire;
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader("Retry-After", String(Math.max(1, retryAfter)));
    // The library's exception has only statusCode and message; the `error`
    // code lets a client tell this limit from a route's own 429s, such as
    // an export's.
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: "rate_limited",
        message: await this.getErrorMessage(context, detail),
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
