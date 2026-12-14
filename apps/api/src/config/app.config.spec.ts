import { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";
import { AppConfig } from "./app.config";

const configWith = (env: Record<string, string>) =>
  new AppConfig(new ConfigService(env));

describe("AppConfig.trustedProxies", () => {
  it.each([
    [{}, ["loopback"]],
    [{ TRUST_PROXY: "" }, ["loopback"]],
    [
      { TRUST_PROXY: "loopback, Cloudflare, 10.0.0.0/8, 192.0.2.7" },
      ["loopback", "cloudflare", "10.0.0.0/8", "192.0.2.7"],
    ],
    [{ TRUST_PROXY: "2001:db8::/32" }, ["2001:db8::/32"]],
  ])("reads %j as %j", (env, expected) => {
    expect(configWith(env).trustedProxies).toEqual(expected);
  });

  it.each(["true", "1", "loopback, 10.0.0.0/33", "proxy.internal"])(
    "refuses %j, which would trust the wrong peers",
    (value) => {
      expect(() => configWith({ TRUST_PROXY: value }).trustedProxies).toThrow(
        "use loopback, cloudflare, IP addresses, or CIDR ranges",
      );
    },
  );
});

describe("AppConfig.observability", () => {
  it("has the metrics endpoint and webhook off, and default abuse limits", () => {
    expect(configWith({}).observability).toEqual({
      metricsToken: null,
      alertWebhookUrl: null,
      alertEmail: null,
      abuse: {
        throttledPerFiveMinutes: 100,
        imageBytesPerHour: 5 * 1024 ** 3,
        exportsPerDay: 50,
      },
    });
  });

  it("takes limits from the environment and ignores values that are not positive numbers", () => {
    const { abuse } = configWith({
      ABUSE_THROTTLED_PER_5_MIN: "20",
      ABUSE_IMAGE_GIB_PER_HOUR: "0",
      ABUSE_EXPORTS_PER_DAY: "many",
    }).observability;

    expect(abuse).toEqual({
      throttledPerFiveMinutes: 20,
      imageBytesPerHour: 5 * 1024 ** 3,
      exportsPerDay: 50,
    });
  });
});

describe("AppConfig.observability.alertEmail", () => {
  it("reads the SMTP settings when ALERT_EMAIL_TO is set", () => {
    const { alertEmail } = configWith({
      ALERT_EMAIL_TO: "ops@example.test",
      SMTP_HOST: "smtp.example.test",
      SMTP_PORT: "465",
      SMTP_USER: "alerts",
      SMTP_PASS: "smtp-password",
      SMTP_FROM: "alerts@example.test",
    }).observability;

    expect(alertEmail).toEqual({
      to: "ops@example.test",
      from: "alerts@example.test",
      smtp: {
        host: "smtp.example.test",
        port: 465,
        auth: { user: "alerts", pass: "smtp-password" },
        insecure: false,
      },
    });
  });

  it("uses port 587 and no login when they are not set", () => {
    const { alertEmail } = configWith({
      ALERT_EMAIL_TO: "ops@example.test",
      SMTP_HOST: "smtp.example.test",
      SMTP_FROM: "alerts@example.test",
    }).observability;

    expect(alertEmail?.smtp).toEqual({
      host: "smtp.example.test",
      port: 587,
      auth: null,
      insecure: false,
    });
  });

  it("refuses ALERT_EMAIL_TO without a server and sender", () => {
    expect(
      () => configWith({ ALERT_EMAIL_TO: "ops@example.test" }).observability,
    ).toThrow(
      "ALERT_EMAIL_TO is set, so SMTP_HOST and SMTP_FROM must be set too.",
    );
  });
});
