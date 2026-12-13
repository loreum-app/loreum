import { randomUUID } from "crypto";
import { INestApplication } from "@nestjs/common";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { trackerOf } from "../common/utils/tracker";
import { createTestApp } from "../test/helpers";
import { AbuseMonitor } from "./abuse-monitor";

const ENV_KEYS = [
  "METRICS_TOKEN",
  "ALERT_WEBHOOK_URL",
  "ABUSE_THROTTLED_PER_5_MIN",
  "ABUSE_IMAGE_GIB_PER_HOUR",
] as const;

describe("Observability (integration)", () => {
  let app: INestApplication;
  const savedEnv = Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]]),
  );

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  describe("GET /v1/metrics", () => {
    it("does not exist until a metrics token is configured", async () => {
      await request(app.getHttpServer()).get("/v1/metrics").expect(404);
    });

    it("refuses a missing or wrong token", async () => {
      process.env.METRICS_TOKEN = "scrape-secret";

      await request(app.getHttpServer()).get("/v1/metrics").expect(401);
      await request(app.getHttpServer())
        .get("/v1/metrics")
        .set("Authorization", "Bearer not-the-secret")
        .expect(401);
    });

    it("lists request counts by route pattern and status once a request has been served", async () => {
      process.env.METRICS_TOKEN = "scrape-secret";
      await request(app.getHttpServer()).get("/v1/health").expect(200);

      const res = await request(app.getHttpServer())
        .get("/v1/metrics")
        .set("Authorization", "Bearer scrape-secret")
        .expect(200);

      expect(res.headers["content-type"]).toMatch(/text\/plain/);
      expect(res.text).toMatch(
        /loreum_http_requests_total\{method="GET",route="\/v1\/health",status="200"\} [1-9]/,
      );
      expect(res.text).toContain("loreum_http_request_duration_seconds_bucket");
    });

    it("groups every unknown path under one label so scanners cannot create series", async () => {
      process.env.METRICS_TOKEN = "scrape-secret";
      await request(app.getHttpServer()).get(`/v1/${randomUUID()}`).expect(404);
      await request(app.getHttpServer()).get(`/v1/${randomUUID()}`).expect(404);

      const res = await request(app.getHttpServer())
        .get("/v1/metrics")
        .set("Authorization", "Bearer scrape-secret")
        .expect(200);

      const series = res.text
        .split("\n")
        .filter((line) => line.startsWith("loreum_http_requests_total{"));
      expect(series).toContain(
        'loreum_http_requests_total{method="GET",route="unmatched",status="404"} 2',
      );
      expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    });
  });

  describe("abuse alerts", () => {
    function stubWebhook() {
      return vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("ok", { status: 200 }));
    }

    it("posts one alert when a client first reaches the refusal limit, naming the client without revealing its credential", async () => {
      process.env.ABUSE_THROTTLED_PER_5_MIN = "3";
      process.env.ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
      const webhook = stubWebhook();
      const authorization = `Bearer lrm_${randomUUID()}`;
      const tracker = trackerOf({ headers: { authorization }, ip: "::1" });
      const monitor = app.get(AbuseMonitor);

      for (let i = 0; i < 6; i++) await monitor.record("throttled", tracker);

      expect(webhook).toHaveBeenCalledTimes(1);
      const [url, init] = webhook.mock.calls[0] ?? [];
      expect(url).toBe("https://alerts.example.test/hook");
      const { text, content } = JSON.parse(String(init?.body));
      expect(content).toBe(text);
      expect(text).toContain(tracker.slice(0, 15));
      expect(text).not.toContain(tracker);
      expect(text).toContain("rate limiter");
    });

    it("stays quiet while a client is under the limit", async () => {
      process.env.ABUSE_THROTTLED_PER_5_MIN = "3";
      process.env.ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
      const webhook = stubWebhook();

      const monitor = app.get(AbuseMonitor);
      await monitor.record("throttled", `203.0.113.${randomUUID()}`);
      await monitor.record("throttled", `203.0.113.${randomUUID()}`);

      expect(webhook).not.toHaveBeenCalled();
    });

    it("alerts on image bytes counted in one call that cross the hourly limit", async () => {
      process.env.ABUSE_IMAGE_GIB_PER_HOUR = "1";
      process.env.ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
      const webhook = stubWebhook();

      await app
        .get(AbuseMonitor)
        .record("image_bytes", `198.51.100.${randomUUID()}`, 2 * 1024 ** 3);

      expect(webhook).toHaveBeenCalledTimes(1);
      expect(String(webhook.mock.calls[0]?.[1]?.body)).toContain("image bytes");
    });

    it("does not fail the caller when the webhook is down", async () => {
      process.env.ABUSE_THROTTLED_PER_5_MIN = "1";
      process.env.ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
      vi.spyOn(globalThis, "fetch").mockRejectedValue(
        new Error("connect ECONNREFUSED"),
      );

      await expect(
        app.get(AbuseMonitor).record("throttled", `192.0.2.${randomUUID()}`),
      ).resolves.toBeUndefined();
    });
  });
});
