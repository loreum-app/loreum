import { ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  ThrottlerGuard,
  ThrottlerModuleOptions,
  ThrottlerStorage,
} from "@nestjs/throttler";
import { THROTTLER_OPTIONS } from "@nestjs/throttler/dist/throttler.constants";
import type {
  ThrottlerLimitDetail,
  ThrottlerRequest,
} from "@nestjs/throttler/dist/throttler.guard.interface";
import { Request, Response } from "express";
import { AbuseMonitor } from "../../observability/abuse-monitor";
import { MetricsService } from "../../observability/metrics.service";
import {
  ClientIdentity,
  INTERNAL_TRACKER,
} from "../../throttle/client-identity";
import { INTERNAL_TIER } from "../../throttle/throttle-tiers";
import { trackerOf } from "../utils/tracker";

/**
 * Global rate limiter. A verified credential (API key or OAuth token, see
 * ClientIdentity) gets its own bucket instead of the IP's: hosted assistants
 * such as claude.ai fan many users out of a small egress range, so per-IP
 * limits would throttle unrelated users together. Everything else, including
 * unverified tokens, counts against the IP. An internal caller with no
 * visitor (see ClientIdentity) gets INTERNAL_TIER in place of the route's
 * limits. Every refusal is counted for the abuse monitor.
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

  protected async handleRequest(
    requestProps: ThrottlerRequest,
  ): Promise<boolean> {
    const req = requestProps.context.switchToHttp().getRequest<Request>();
    const internal = INTERNAL_TIER[requestProps.throttler.name ?? ""];
    if (internal && (await this.identity.trackerOf(req)) === INTERNAL_TRACKER) {
      return super.handleRequest({
        ...requestProps,
        ...internal,
        blockDuration: internal.ttl,
      });
    }
    return super.handleRequest(requestProps);
  }

  protected async getTracker(req: Request): Promise<string> {
    return this.identity.trackerOf(req);
  }

  protected async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const req = context.switchToHttp().getRequest<Request>();
    const tracker = trackerOf(req);
    this.metrics.throttled.inc({
      route: (req.route as { path?: string } | undefined)?.path ?? "unmatched",
      client: tracker.startsWith("bearer:") ? "credential" : "ip",
    });
    await this.abuse.record("throttled", tracker);
    // The library only sets suffixed headers (Retry-After-short, ...), which
    // clients do not look for.
    const retryAfter = detail.timeToBlockExpire || detail.timeToExpire;
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader("Retry-After", String(Math.max(1, retryAfter)));
    return super.throwThrottlingException(context, detail);
  }
}
