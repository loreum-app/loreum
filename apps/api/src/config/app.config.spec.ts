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
    expect(configWith({}).mail).toEqual({ smtp: null, from: "", alertTo: [] });
  });

  it("reads Cloudflare's SMTP settings, the sender, and the alert addresses, with port 465 by default", () => {
    expect(
      configWith({
        SMTP_HOST: "smtp.mx.cloudflare.net",
        SMTP_USER: "api_token",
        SMTP_PASSWORD: "cf-token",
        MAIL_FROM: "Loreum <alerts@example.test>",
        ALERT_EMAIL_TO: "ops@example.test, oncall@example.test",
      }).mail,
    ).toEqual({
      smtp: {
        host: "smtp.mx.cloudflare.net",
        port: 465,
        auth: { user: "api_token", pass: "cf-token" },
      },
      from: "Loreum <alerts@example.test>",
      alertTo: ["ops@example.test", "oncall@example.test"],
    });
  });

  it("reads a server that takes no login on another port", () => {
    expect(
      configWith({
        SMTP_HOST: "relay.internal",
        SMTP_PORT: "587",
        MAIL_FROM: "alerts@example.test",
        ALERT_EMAIL_TO: "ops@example.test",
      }).mail.smtp,
    ).toEqual({ host: "relay.internal", port: 587, auth: null });
  });

  const server = {
    SMTP_HOST: "smtp.mx.cloudflare.net",
    SMTP_USER: "api_token",
    SMTP_PASSWORD: "cf-token",
  };
  const addresses = {
    MAIL_FROM: "alerts@example.test",
    ALERT_EMAIL_TO: "ops@example.test",
  };

  it.each([
    [
      { ...server, ALERT_EMAIL_TO: "ops@example.test" },
      "MAIL_FROM and ALERT_EMAIL_TO must be set when SMTP_HOST is.",
    ],
    [
      { ...server, MAIL_FROM: "alerts@example.test" },
      "MAIL_FROM and ALERT_EMAIL_TO must be set when SMTP_HOST is.",
    ],
    [
      { SMTP_PASSWORD: "cf-token", ...addresses },
      "SMTP_HOST must be set when SMTP_PORT, SMTP_USER, or SMTP_PASSWORD is.",
    ],
    [
      { ...server, SMTP_PASSWORD: "", ...addresses },
      "SMTP_USER and SMTP_PASSWORD must be set together.",
    ],
    [
      { ...server, SMTP_PORT: "smtps", ...addresses },
      'SMTP_PORT must be a port number, got "smtps".',
    ],
    [
      { ...server, SMTP_PORT: "70000", ...addresses },
      'SMTP_PORT must be a port number, got "70000".',
    ],
  ])("refuses %j, which could not send alerts", (env, error) => {
    expect(() => configWith(env).mail).toThrow(error);
  });
});

describe("AppConfig.stripe", () => {
  const stripeEnv = {
    STRIPE_SECRET_KEY: "sk_test_abc",
    STRIPE_WEBHOOK_SECRET: "whsec_abc",
    STRIPE_PRICE_PRO_MONTHLY: "price_month",
    STRIPE_PRICE_PRO_YEARLY: "price_year",
    STRIPE_PRICE_STORAGE_ADDON: "price_addon",
    STRIPE_PRICE_STORAGE_ADDON_YEARLY: "price_addon_year",
  };

  it("is off when no Stripe setting is given and billing is off", () => {
    expect(configWith({}).stripe).toBeNull();
  });

  it("reads every setting and tells test keys from live ones", () => {
    expect(configWith(stripeEnv).stripe).toEqual({
      secretKey: "sk_test_abc",
      webhookSecret: "whsec_abc",
      proMonthlyPrice: "price_month",
      proYearlyPrice: "price_year",
      storageAddonMonthlyPrice: "price_addon",
      storageAddonYearlyPrice: "price_addon_year",
      livemode: false,
    });
    expect(
      configWith({ ...stripeEnv, STRIPE_SECRET_KEY: "rk_live_abc" }).stripe
        ?.livemode,
    ).toBe(true);
  });

  it("refuses to enable billing without Stripe", () => {
    expect(() => configWith({ BILLING_ENABLED: "true" }).stripe).toThrow(
      "BILLING_ENABLED=true needs the Stripe settings: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_PRO_MONTHLY, STRIPE_PRICE_PRO_YEARLY, STRIPE_PRICE_STORAGE_ADDON, STRIPE_PRICE_STORAGE_ADDON_YEARLY.",
    );
  });

  it("names the settings missing from a partial setup", () => {
    const { STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_PRO_YEARLY, ...partial } =
      stripeEnv;
    void STRIPE_WEBHOOK_SECRET;
    void STRIPE_PRICE_PRO_YEARLY;
    expect(() => configWith(partial).stripe).toThrow(
      "Stripe settings must be set together; missing STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_PRO_YEARLY.",
    );
  });

  it("refuses a price given as a product id", () => {
    expect(
      () =>
        configWith({ ...stripeEnv, STRIPE_PRICE_PRO_MONTHLY: "prod_123" })
          .stripe,
    ).toThrow("STRIPE_PRICE_PRO_MONTHLY must start with price_.");
  });
});
