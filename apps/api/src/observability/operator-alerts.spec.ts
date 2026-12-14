import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { EventEmitter2 } from "@nestjs/event-emitter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppConfig } from "../config/app.config";
import type {
  OutboundMail,
  OutgoingMessage,
  SendOutcome,
} from "../mail/outbound-mail";
import {
  ALERT_KEY_WINDOW_MS,
  MAX_ALERTS_PER_HOUR,
  OperatorAlerts,
} from "./operator-alerts";

const EMAIL_ENV = { ALERT_EMAIL_TO: "ops@example.test" };

const FOOTER =
  "\n\nSent by the Loreum API. Alerts on the same subject are sent at most once an hour.";

const alertEmail = (subject: string, text: string): OutgoingMessage => ({
  kind: "OPS_ALERT",
  periodKey: null,
  to: ["ops@example.test"],
  subject: `Loreum alert: ${subject}`,
  text: text + FOOTER,
});

describe("OperatorAlerts", () => {
  let queued: OutgoingMessage[];
  let sentDirectly: OutgoingMessage[];
  let directOutcome: SendOutcome;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-13T10:00:00Z") });
    queued = [];
    sentDirectly = [];
    directOutcome = { status: "SENT", providerMessageId: "email-1" };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const alertsWith = (env: Record<string, string>) => {
    const events = {
      emit: (event: string, message: OutgoingMessage) => {
        if (event === "email.send") queued.push(message);
        return true;
      },
    };
    const mail = {
      send: async (message: OutgoingMessage) => {
        sentDirectly.push(message);
        return directOutcome;
      },
    };
    return new OperatorAlerts(
      new AppConfig(new ConfigService(env)),
      events as unknown as EventEmitter2,
      mail as unknown as OutboundMail,
    );
  };

  it("queues an alert email to the configured address", () => {
    alertsWith(EMAIL_ENV).raise(
      "throttled by bearer:1a2b3c4",
      "Possible abuse: bearer:1a2b3c4 was refused by the rate limiter repeatedly (100 against a limit of 100 per 5 min)",
    );

    expect(queued).toEqual([
      alertEmail(
        "throttled by bearer:1a2b3c4",
        "Possible abuse: bearer:1a2b3c4 was refused by the rate limiter repeatedly (100 against a limit of 100 per 5 min)",
      ),
    ]);
    expect(sentDirectly).toEqual([]);
  });

  it("queues one email per subject in an hour, then a summary of the repeats", async () => {
    const alerts = alertsWith(EMAIL_ENV);

    for (let i = 0; i < 5; i++) {
      alerts.raise("throttled by 203.0.113.9", "Possible abuse: 203.0.113.9");
    }
    await vi.advanceTimersByTimeAsync(ALERT_KEY_WINDOW_MS);

    expect(queued).toEqual([
      alertEmail("throttled by 203.0.113.9", "Possible abuse: 203.0.113.9"),
      alertEmail(
        "alerts held back",
        "4 more alerts were held back in the last hour:\n- throttled by 203.0.113.9: 4",
      ),
    ]);
  });

  it("stops at the hourly limit across subjects and summarizes the rest", async () => {
    const alerts = alertsWith(EMAIL_ENV);

    for (let i = 0; i < MAX_ALERTS_PER_HOUR + 2; i++) {
      alerts.raise(`throttled by 203.0.113.${i}`, `Client ${i}`);
    }
    await vi.advanceTimersByTimeAsync(60 * 60_000);

    expect(queued.map((m) => m.text)).toEqual([
      ...Array.from(
        { length: MAX_ALERTS_PER_HOUR },
        (_, i) => `Client ${i}${FOOTER}`,
      ),
      "2 more alerts were held back in the last hour:\n- throttled by 203.0.113.10: 1\n- throttled by 203.0.113.11: 1" +
        FOOTER,
    ]);
  });

  it("sends a direct alert from this process instead of the queue", async () => {
    alertsWith(EMAIL_ENV).raise(
      "redis unreachable",
      "Redis has been unreachable",
      { direct: true },
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(sentDirectly).toEqual([
      alertEmail("redis unreachable", "Redis has been unreachable"),
    ]);
    expect(queued).toEqual([]);
  });

  it("logs a direct alert that could not be sent", async () => {
    directOutcome = {
      status: "FAILED",
      error: "Resend could not be reached (TimeoutError)",
    };
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);

    alertsWith(EMAIL_ENV).raise("redis unreachable", "Redis is down", {
      direct: true,
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(logged.mock.calls).toEqual([
      ["Alert email failed: Resend could not be reached (TimeoutError)"],
    ]);
  });

  it("logs instead of throwing when the mail settings are inconsistent", () => {
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);

    expect(() =>
      alertsWith({ RESEND_API_KEY: "re_test" }).raise(
        "throttled by 203.0.113.9",
        "Possible abuse: 203.0.113.9",
      ),
    ).not.toThrow();
    expect(logged.mock.calls).toEqual([
      [
        "Could not send an alert: MAIL_FROM and ALERT_EMAIL_TO must be set when RESEND_API_KEY is.",
      ],
    ]);
  });

  it("lets a forgotten subject alert again within the hour", () => {
    const alerts = alertsWith(EMAIL_ENV);

    alerts.raise("redis unreachable", "Redis has been unreachable");
    alerts.forget("redis unreachable");
    alerts.raise("redis unreachable", "Redis has been unreachable");

    expect(queued.map((m) => m.subject)).toEqual([
      "Loreum alert: redis unreachable",
      "Loreum alert: redis unreachable",
    ]);
  });

  it("emails nothing without ALERT_EMAIL_TO, and still posts to the webhook", async () => {
    const webhook = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("ok", { status: 200 }));

    alertsWith({
      ALERT_WEBHOOK_URL: "https://alerts.example.test/hook",
    }).raise("redis unreachable", "Redis has been unreachable");
    await vi.advanceTimersByTimeAsync(0);

    expect(queued).toEqual([]);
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
