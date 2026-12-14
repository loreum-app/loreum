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

describe("AppConfig.mail", () => {
  it("logs instead of sending, and emails no alerts, when nothing is set", () => {
    expect(configWith({}).mail).toEqual({
      apiKey: null,
      from: "",
      baseUrl: "https://api.resend.com",
      alertTo: [],
    });
  });

  it("reads the Resend key, sender, and alert addresses", () => {
    expect(
      configWith({
        RESEND_API_KEY: "re_test",
        MAIL_FROM: "Loreum <alerts@example.test>",
        ALERT_EMAIL_TO: "ops@example.test, oncall@example.test",
      }).mail,
    ).toEqual({
      apiKey: "re_test",
      from: "Loreum <alerts@example.test>",
      baseUrl: "https://api.resend.com",
      alertTo: ["ops@example.test", "oncall@example.test"],
    });
  });

  it.each([
    [{ RESEND_API_KEY: "re_test", ALERT_EMAIL_TO: "ops@example.test" }],
    [{ RESEND_API_KEY: "re_test", MAIL_FROM: "alerts@example.test" }],
  ])("refuses %j, which could not send alerts", (env) => {
    expect(() => configWith(env).mail).toThrow(
      "MAIL_FROM and ALERT_EMAIL_TO must be set when RESEND_API_KEY is.",
    );
  });
});
