import { randomBytes, randomUUID } from "crypto";
import { INestApplication } from "@nestjs/common";
import nodemailer from "nodemailer";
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
import { createTestApp } from "../test/helpers";
import { AbuseMonitor } from "./abuse-monitor";

const ENV_KEYS = [
  "METRICS_TOKEN",
  "ALERT_WEBHOOK_URL",
  "ALERT_EMAIL_TO",
  "SMTP_HOST",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "MAIL_FROM",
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

    it("refuses repeated token guesses from one client", async () => {
      process.env.METRICS_TOKEN = "scrape-secret";
      const throttleSetting = process.env.THROTTLE_DISABLED;
      process.env.THROTTLE_DISABLED = "false";
      const client = `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
      try {
        const statuses: number[] = [];
        for (let i = 0; i < 12; i++) {
          const res = await request(app.getHttpServer())
            .get("/v1/metrics")
            .set("X-Forwarded-For", client)
            .set("Authorization", `Bearer guess-${i}`);
          statuses.push(res.status);
        }

        // Two a second and ten in ten seconds; a window boundary during the
        // loop can allow a few more, but never all twelve.
        expect(statuses.filter((s) => s !== 401 && s !== 429)).toEqual([]);
        expect(statuses.slice(0, 2)).toEqual([401, 401]);
        expect(statuses.at(-1)).toBe(429);
      } finally {
        process.env.THROTTLE_DISABLED = throttleSetting;
      }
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

    it("reports how many jobs each queue gave up on", async () => {
      process.env.METRICS_TOKEN = "scrape-secret";

      const res = await request(app.getHttpServer())
        .get("/v1/metrics")
        .set("Authorization", "Bearer scrape-secret")
        .expect(200);

      const failed = res.text
        .split("\n")
        .filter((line) => line.startsWith("loreum_queue_failed_jobs{"))
        .map((line) => line.replace(/ \d+$/, " <count>"));
      expect(failed).toEqual([
        'loreum_queue_failed_jobs{queue="notifications"} <count>',
        'loreum_queue_failed_jobs{queue="search-index"} <count>',
        'loreum_queue_failed_jobs{queue="maintenance"} <count>',
      ]);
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
    it("answers 429 at once and emails the alert through the queue, however slowly the mail service answers", async () => {
      const throttleSetting = process.env.THROTTLE_DISABLED;
      Object.assign(process.env, {
        THROTTLE_DISABLED: "false",
        ABUSE_THROTTLED_PER_5_MIN: "1",
        ALERT_EMAIL_TO: "ops@example.test",
        SMTP_HOST: "smtp.mx.cloudflare.net",
        SMTP_USER: "api_token",
        SMTP_PASSWORD: "cf-test-token",
        MAIL_FROM: "Loreum <alerts@example.test>",
      });
      // The SMTP server, answering after three seconds.
      const sentOverSmtp: unknown[] = [];
      vi.spyOn(nodemailer, "createTransport").mockReturnValue({
        sendMail: async (mail: unknown) => {
          sentOverSmtp.push(mail);
          await new Promise((resolve) => setTimeout(resolve, 3000));
          return { messageId: "<m1@example.test>", rejected: [] };
        },
      } as unknown as ReturnType<typeof nodemailer.createTransport>);
      const client = `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
      const timings: { status: number; ms: number }[] = [];

      try {
        for (let i = 0; i < 15; i++) {
          const started = Date.now();
          const res = await request(app.getHttpServer())
            .get("/v1/health")
            .set("X-Forwarded-For", client);
          timings.push({ status: res.status, ms: Date.now() - started });
        }
      } finally {
        process.env.THROTTLE_DISABLED = throttleSetting;
      }

      const refused = timings.filter((t) => t.status === 429);
      expect(refused.length).toBeGreaterThan(0);
      expect(refused.every((t) => t.ms < 1000)).toBe(true);
      await vi.waitFor(() => expect(sentOverSmtp).toHaveLength(1), {
        timeout: 10_000,
      });
      expect(sentOverSmtp).toEqual([
        {
          from: "Loreum <alerts@example.test>",
          to: ["ops@example.test"],
          subject: `Loreum alert: throttled by ${client}`,
          text:
            `Possible abuse: ${client} was refused by the rate limiter repeatedly (1 against a limit of 1 per 5 min)` +
            "\n\nSent by the Loreum API. Alerts on the same subject are sent at most once an hour.",
        },
      ]);
    });

    function stubWebhook() {
      return vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("ok", { status: 200 }));
    }

    it("posts one alert when a client first reaches the refusal limit, naming the client without revealing its credential", async () => {
      process.env.ABUSE_THROTTLED_PER_5_MIN = "3";
      process.env.ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
      const webhook = stubWebhook();
      const tracker = `bearer:${randomBytes(16).toString("hex")}`;
      const monitor = app.get(AbuseMonitor);

      for (let i = 0; i < 6; i++) await monitor.record("throttled", tracker);

      expect(webhook).toHaveBeenCalledTimes(1);
      const [url, init] = webhook.mock.calls[0] ?? [];
      expect(url).toBe("https://alerts.example.test/hook");
      const message = `Possible abuse: ${tracker.slice(0, 15)} was refused by the rate limiter repeatedly (3 against a limit of 3 per 5 min)`;
      expect(JSON.parse(String(init?.body))).toEqual({
        text: message,
        content: message,
      });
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
