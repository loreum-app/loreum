import { Injectable, Logger } from "@nestjs/common";
import { AppConfig } from "../config/app.config";
import { describeTracker } from "../common/utils/tracker";
import { SharedRedis } from "../redis/shared-redis";
import { OperatorAlerts } from "./operator-alerts";

export type AbuseKind =
  "throttled" | "image_bytes" | "export" | "socket_refused";

interface Rule {
  windowSeconds: number;
  threshold: number;
  what: string;
}

/**
 * Counts what each client (credential or IP) does in a window, shared across
 * API processes, and raises one alert when a client first crosses a limit in
 * a window. Recording never throws: a failure here must not fail a request.
 */
@Injectable()
export class AbuseMonitor {
  private readonly logger = new Logger("Abuse");

  constructor(
    private readonly redis: SharedRedis,
    private readonly config: AppConfig,
    private readonly alerts: OperatorAlerts,
  ) {}

  /** Counts `amount` of `kind` against `tracker`; alerts on the first crossing. */
  async record(kind: AbuseKind, tracker: string, amount = 1): Promise<void> {
    try {
      const rule = this.rule(kind);
      const bucket = Math.floor(Date.now() / (rule.windowSeconds * 1000));
      const key = `abuse:${kind}:${tracker}:${bucket}`;
      const results = await this.redis
        .multi()
        .incrby(key, amount)
        .expire(key, rule.windowSeconds * 2)
        .exec();
      const total = Number(results?.[0]?.[1] ?? 0);
      if (total >= rule.threshold && total - amount < rule.threshold) {
        this.alerts.raise(
          `${kind} by ${describeTracker(tracker)}`,
          `Possible abuse: ${describeTracker(tracker)} ${rule.what} ` +
            `(${total} against a limit of ${rule.threshold} per ${rule.windowSeconds / 60} min)`,
        );
      }
    } catch (error) {
      this.logger.warn(`Could not record ${kind}: ${(error as Error).message}`);
    }
  }

  private rule(kind: AbuseKind): Rule {
    const { abuse } = this.config.observability;
    switch (kind) {
      case "throttled":
        return {
          windowSeconds: 5 * 60,
          threshold: abuse.throttledPerFiveMinutes,
          what: "was refused by the rate limiter repeatedly",
        };
      case "image_bytes":
        return {
          windowSeconds: 60 * 60,
          threshold: abuse.imageBytesPerHour,
          what: "downloaded an unusual number of image bytes",
        };
      case "export":
        return {
          windowSeconds: 24 * 60 * 60,
          threshold: abuse.exportsPerDay,
          what: "requested many project exports",
        };
      case "socket_refused":
        return {
          windowSeconds: 5 * 60,
          threshold: abuse.socketRefusalsPerFiveMinutes,
          what: "was refused on the co-editing socket repeatedly",
        };
    }
  }
}
