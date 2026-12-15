import { Injectable } from "@nestjs/common";
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from "@prometheus-io/client";

/**
 * Prometheus metrics for this API process, served by MetricsServer. Labels
 * are limited to values with a small fixed set (route patterns, status
 * classes), so a client cannot grow the series count. Which credential or IP
 * is responsible appears in abuse alerts and logs, never in a label.
 *
 * Counters are per process; with several API processes, scrape each one.
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly requests = new Counter({
    name: "loreum_http_requests_total",
    help: "HTTP requests by route pattern, method, and status class (2xx, 4xx, 5xx).",
    labelNames: ["method", "route", "status_class"],
    registers: [this.registry],
  });

  readonly duration = new Histogram({
    name: "loreum_http_request_duration_seconds",
    help: "Time from request start to response end.",
    labelNames: ["method", "route"],
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [this.registry],
  });

  readonly throttled = new Counter({
    name: "loreum_http_throttled_total",
    help: "Requests refused by the rate limiter.",
    labelNames: ["route", "client"],
    registers: [this.registry],
  });

  readonly imageBytes = new Counter({
    name: "loreum_image_bytes_served_total",
    help: "Image bytes sent to clients.",
    registers: [this.registry],
  });

  readonly exports = new Counter({
    name: "loreum_project_exports_total",
    help: "Project exports served.",
    registers: [this.registry],
  });

  readonly redisUp = new Gauge({
    name: "loreum_redis_up",
    help: "1 while this process is connected to Redis, 0 otherwise.",
    registers: [this.registry],
  });

  readonly rateLimitStorageFailures = new Counter({
    name: "loreum_rate_limit_storage_failures_total",
    help: "Rate limit checks that could not reach Redis and allowed the request.",
    registers: [this.registry],
  });

  readonly emailFailures = new Counter({
    name: "loreum_outbound_email_failures_total",
    help: "Email sends that failed; a queued email is tried again on the retry ladder.",
    labelNames: ["kind"],
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }
}
