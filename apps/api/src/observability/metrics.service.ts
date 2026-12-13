import { Injectable } from "@nestjs/common";
import {
  Counter,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from "@prometheus-io/client";

/**
 * Prometheus metrics for this API process. Labels are limited to values with
 * a small fixed set (route patterns, status codes), so a client cannot grow
 * the series count. Which credential or IP is responsible appears in abuse
 * alerts and logs, never in a label.
 *
 * Counters are per process; with several API processes, scrape each one.
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly requests = new Counter({
    name: "loreum_http_requests_total",
    help: "HTTP requests by route pattern, method, and status code.",
    labelNames: ["method", "route", "status"],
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

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }
}
