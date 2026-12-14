import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppConfig } from "../config/app.config";
import {
  ALERT_KEY_WINDOW_MS,
  AlertMailTransport,
  MAX_ALERTS_PER_HOUR,
  OperatorAlerts,
  alertTransportOptions,
} from "./operator-alerts";

const EMAIL_ENV = {
  ALERT_EMAIL_TO: "ops@example.test",
  SMTP_HOST: "smtp.example.test",
  SMTP_PORT: "587",
  SMTP_USER: "alerts",
  SMTP_PASS: "smtp-password",
  SMTP_FROM: "Loreum <alerts@example.test>",
};

const FOOTER =
  "\n\nSent by the Loreum API. Alerts on the same subject are sent at most once an hour.";

describe("alertTransportOptions", () => {
  const email = (port: number, insecure = false) => ({
    to: "ops@example.test",
    from: "alerts@example.test",
    smtp: {
      host: "smtp.example.test",
      port,
      auth: { user: "alerts", pass: "smtp-password" },
      insecure,
    },
  });
  const timeouts = {
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
  };

  it("requires STARTTLS before logging in on a port other than 465", () => {
    expect(alertTransportOptions(email(587))).toEqual({
      host: "smtp.example.test",
      port: 587,
      secure: false,
      requireTLS: true,
      ...timeouts,
      auth: { user: "alerts", pass: "smtp-password" },
    });
  });

  it("uses TLS from the start on port 465", () => {
    expect(alertTransportOptions(email(465))).toMatchObject({
      secure: true,
      requireTLS: false,
    });
  });

  it("allows plaintext only when SMTP_INSECURE is set", () => {
    expect(alertTransportOptions(email(25, true))).toMatchObject({
      secure: false,
      requireTLS: false,
    });
  });
});

describe("OperatorAlerts", () => {
  let sent: Parameters<AlertMailTransport["sendMail"]>[0][];
  let transport: AlertMailTransport;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-13T10:00:00Z") });
    sent = [];
    transport = {
      sendMail: async (message) => {
        sent.push(message);
      },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const alertsWith = (env: Record<string, string>) =>
    new OperatorAlerts(new AppConfig(new ConfigService(env)), transport);

  it("emails an alert to the configured address", async () => {
    alertsWith(EMAIL_ENV).raise(
      "throttled by bearer:1a2b3c4",
      "Possible abuse: bearer:1a2b3c4 was refused by the rate limiter repeatedly (100 against a limit of 100 per 5 min)",
    );

    expect(sent).toEqual([
      {
        from: "Loreum <alerts@example.test>",
        to: "ops@example.test",
        subject: "Loreum alert: throttled by bearer:1a2b3c4",
        text:
          "Possible abuse: bearer:1a2b3c4 was refused by the rate limiter repeatedly (100 against a limit of 100 per 5 min)" +
          FOOTER,
      },
    ]);
  });

  it("sends one email per subject in an hour, then a summary of the repeats", async () => {
    const alerts = alertsWith(EMAIL_ENV);

    for (let i = 0; i < 5; i++) {
      alerts.raise("throttled by 203.0.113.9", "Possible abuse: 203.0.113.9");
    }
    await vi.advanceTimersByTimeAsync(ALERT_KEY_WINDOW_MS);

    expect(sent.map((m) => [m.subject, m.text])).toEqual([
      [
        "Loreum alert: throttled by 203.0.113.9",
        "Possible abuse: 203.0.113.9" + FOOTER,
      ],
      [
        "Loreum alert: alerts held back",
        "4 more alerts were held back in the last hour:\n- throttled by 203.0.113.9: 4" +
          FOOTER,
      ],
    ]);
  });

  it("stops at the hourly limit across subjects and summarizes the rest", async () => {
    const alerts = alertsWith(EMAIL_ENV);

    for (let i = 0; i < MAX_ALERTS_PER_HOUR + 2; i++) {
      alerts.raise(`throttled by 203.0.113.${i}`, `Client ${i}`);
    }
    await vi.advanceTimersByTimeAsync(60 * 60_000);

    expect(sent.map((m) => m.text)).toEqual([
      ...Array.from(
        { length: MAX_ALERTS_PER_HOUR },
        (_, i) => `Client ${i}${FOOTER}`,
      ),
      "2 more alerts were held back in the last hour:\n- throttled by 203.0.113.10: 1\n- throttled by 203.0.113.11: 1" +
        FOOTER,
    ]);
  });

  it("logs a failed send in the background", async () => {
    transport.sendMail = async () => {
      throw new Error("connect ECONNREFUSED smtp.example.test:587");
    };
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);

    alertsWith(EMAIL_ENV).raise(
      "redis unreachable",
      "Redis has been unreachable",
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(logged.mock.calls).toEqual([
      ["Alert email failed: connect ECONNREFUSED smtp.example.test:587"],
    ]);
  });

  it("returns before a mail server that never answers does", () => {
    transport.sendMail = () => new Promise(() => undefined);

    const returned = alertsWith(EMAIL_ENV).raise(
      "redis unreachable",
      "Redis has been unreachable",
    );

    expect(returned).toBeUndefined();
  });

  it("lets a forgotten subject alert again within the hour", async () => {
    const alerts = alertsWith(EMAIL_ENV);

    alerts.raise("redis unreachable", "Redis has been unreachable");
    alerts.forget("redis unreachable");
    alerts.raise("redis unreachable", "Redis has been unreachable");
    await vi.advanceTimersByTimeAsync(0);

    expect(sent.map((m) => m.subject)).toEqual([
      "Loreum alert: redis unreachable",
      "Loreum alert: redis unreachable",
    ]);
  });

  it("sends nothing by email without ALERT_EMAIL_TO, and still posts to the webhook", async () => {
    const webhook = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("ok", { status: 200 }));

    alertsWith({
      ALERT_WEBHOOK_URL: "https://alerts.example.test/hook",
    }).raise("redis unreachable", "Redis has been unreachable");
    await vi.advanceTimersByTimeAsync(0);

    expect(sent).toEqual([]);
    expect(webhook.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([
      [
        "https://alerts.example.test/hook",
        JSON.stringify({
          text: "Redis has been unreachable",
          content: "Redis has been unreachable",
        }),
      ],
    ]);
  });
});
