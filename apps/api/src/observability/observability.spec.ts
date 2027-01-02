import { randomUUID } from "crypto";
import { INestApplication, Logger } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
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
import { PrismaService } from "../prisma/prisma.service";
import { createAuthenticatedUser, createTestApp } from "../test/helpers";
import { AbuseMonitor } from "./abuse-monitor";
import { METRICS_HOST, MetricsServer } from "./metrics-server";

const ENV_KEYS = [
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
  let prisma: PrismaService;
  let module: TestingModule;
  const savedEnv = Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]]),
  );

  const savedMetricsPort = process.env.METRICS_PORT;

  beforeAll(async () => {
    // Any free port; the tests ask the server which one it took.
    process.env.METRICS_PORT = "0";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
    if (savedMetricsPort === undefined) delete process.env.METRICS_PORT;
    else process.env.METRICS_PORT = savedMetricsPort;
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

  describe("metrics", () => {
    /** One scrape of the loopback metrics server. */
    async function scrape(): Promise<string> {
      const port = app.get(MetricsServer).listeningOn()?.port;
      const res = await fetch(`http://${METRICS_HOST}:${port}/metrics`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/text\/plain/);
      return res.text();
    }

    const linesOf = (text: string, metric: string) =>
      text.split("\n").filter((line) => line.startsWith(`${metric}{`));

    it("serves metrics on a loopback-only port and not on the public API port", async () => {
      await request(app.getHttpServer()).get("/v1/metrics").expect(404);
      await request(app.getHttpServer()).get("/metrics").expect(404);

      expect(app.get(MetricsServer).listeningOn()?.address).toBe("127.0.0.1");
      expect(await scrape()).toContain("process_cpu_user_seconds_total");
    });

    it("labels requests by route pattern and status class", async () => {
      await request(app.getHttpServer()).get("/v1/health").expect(200);

      const text = await scrape();

      expect(text).toMatch(
        /loreum_http_requests_total\{method="GET",route="\/v1\/health",status_class="2xx"\} [1-9]/,
      );
      expect(text).toContain("loreum_http_request_duration_seconds_bucket");
    });

    it("labels a request for one image by the route pattern, never its id", async () => {
      const imageId = randomUUID();
      await request(app.getHttpServer())
        .get(`/v1/images/${imageId}`)
        .expect(404);

      const text = await scrape();

      expect(linesOf(text, "loreum_http_requests_total")).toContainEqual(
        expect.stringMatching(
          /^loreum_http_requests_total\{method="GET",route="\/v1\/images\/:imageId",status_class="4xx"\} [1-9]/,
        ),
      );
      expect(text).not.toContain(imageId);
    });

    it("groups every unknown path under one label so scanners cannot create series", async () => {
      const before = linesOf(await scrape(), "loreum_http_requests_total");
      const unmatched = (lines: string[]) =>
        Number(
          lines
            .find((line) =>
              line.startsWith(
                'loreum_http_requests_total{method="GET",route="unmatched",status_class="4xx"}',
              ),
            )
            ?.split(" ")[1] ?? 0,
        );

      await request(app.getHttpServer()).get(`/v1/${randomUUID()}`).expect(404);
      await request(app.getHttpServer()).get(`/v1/${randomUUID()}`).expect(404);

      const text = await scrape();
      expect(unmatched(linesOf(text, "loreum_http_requests_total"))).toBe(
        unmatched(before) + 2,
      );
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    });

    it("reports each queue's backlog and the jobs it gave up on", async () => {
      const text = await scrape();
      const withCounts = (metric: string) =>
        linesOf(text, metric).map((line) => line.replace(/ \d+$/, " <count>"));

      expect(withCounts("loreum_queue_failed_jobs")).toEqual([
        'loreum_queue_failed_jobs{queue="notifications"} <count>',
        'loreum_queue_failed_jobs{queue="search-index"} <count>',
        'loreum_queue_failed_jobs{queue="maintenance"} <count>',
        'loreum_queue_failed_jobs{queue="imports"} <count>',
        'loreum_queue_failed_jobs{queue="import-saves"} <count>',
        'loreum_queue_failed_jobs{queue="world-restore"} <count>',
      ]);
      expect(withCounts("loreum_queue_jobs")).toEqual(
        [
          "notifications",
          "search-index",
          "maintenance",
          "imports",
          "import-saves",
          "world-restore",
        ].flatMap((queue) =>
          ["waiting", "active", "delayed"].map(
            (state) =>
              `loreum_queue_jobs{queue="${queue}",state="${state}"} <count>`,
          ),
        ),
      );
    });

    it("reports the database pool and each readiness check", async () => {
      const text = await scrape();

      expect(linesOf(text, "loreum_readiness_check")).toEqual([
        'loreum_readiness_check{check="postgres"} 1',
        'loreum_readiness_check{check="redis"} 1',
        'loreum_readiness_check{check="queue_workers"} 1',
      ]);
      expect(
        linesOf(text, "loreum_db_pool_connections").map((line) =>
          line.replace(/ \d+$/, " <count>"),
        ),
      ).toEqual([
        'loreum_db_pool_connections{state="in_use"} <count>',
        'loreum_db_pool_connections{state="idle"} <count>',
      ]);
      expect(text).toMatch(/^loreum_db_pool_waiting_queries \d+$/m);
      expect(text).toMatch(/^loreum_db_connection_errors_total \d+$/m);
    });
  });

  describe("refused requests", () => {
    it("logs 401 and 403 answers with the route and the person, and nothing the request held", async () => {
      const lines: string[] = [];
      const spy = vi
        .spyOn(Logger.prototype, "log")
        .mockImplementation((message) => {
          lines.push(String(message));
        });
      try {
        const { user, cookie } = await createAuthenticatedUser(prisma, module, {
          email: `refused-${randomUUID()}@example.com`,
          name: "Refused Person",
        });
        await request(app.getHttpServer())
          .get("/v1/projects/hidden-world/tags?q=private-words")
          .set("Authorization", "Bearer lrm_made-up")
          .expect(401);
        await request(app.getHttpServer())
          .get("/v1/admin/metrics?q=private-words")
          .set("Cookie", cookie)
          .expect(403);

        const refusals = lines.filter((line) => line.startsWith("refused "));
        expect(refusals).toEqual([
          expect.stringMatching(
            /^refused GET \/v1\/projects\/:projectSlug\/tags -> 401 user=- client=\S+ ip=\S+$/,
          ),
          expect.stringMatching(
            new RegExp(
              `^refused GET /v1/admin/metrics -> 403 user=${user.id} client=\\S+ ip=\\S+$`,
            ),
          ),
        ]);
      } finally {
        spy.mockRestore();
      }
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

    it("posts one alert when a client first reaches the refusal limit, naming the client", async () => {
      process.env.ABUSE_THROTTLED_PER_5_MIN = "3";
      process.env.ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
      const webhook = stubWebhook();
      const tracker = `user:${randomUUID()}`;
      const monitor = app.get(AbuseMonitor);

      for (let i = 0; i < 6; i++) await monitor.record("throttled", tracker);

      expect(webhook).toHaveBeenCalledTimes(1);
      const [url, init] = webhook.mock.calls[0] ?? [];
      expect(url).toBe("https://alerts.example.test/hook");
      const message = `Possible abuse: ${tracker} was refused by the rate limiter repeatedly (3 against a limit of 3 per 5 min)`;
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
