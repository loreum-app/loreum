import { ConfigService } from "@nestjs/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  it("has the metrics server and webhook off, and default abuse limits", () => {
    expect(configWith({}).observability).toEqual({
      metricsPort: null,
      alertWebhookUrl: null,
      abuse: {
        throttledPerFiveMinutes: 100,
        imageBytesPerHour: 5 * 1024 ** 3,
        exportsPerDay: 50,
        socketRefusalsPerFiveMinutes: 50,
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
      socketRefusalsPerFiveMinutes: 50,
    });
  });

  it("reads the metrics port", () => {
    expect(configWith({ METRICS_PORT: "9464" }).observability.metricsPort).toBe(
      9464,
    );
  });

  it.each(["metrics", "70000", "-1"])(
    "refuses METRICS_PORT=%s, which is not a port",
    (value) => {
      expect(() => configWith({ METRICS_PORT: value }).observability).toThrow(
        `METRICS_PORT must be a port number, got "${value}".`,
      );
    },
  );
});

describe("AppConfig.mail", () => {
  it("logs instead of sending, and emails no alerts, when nothing is set", () => {
    // The test setup turns user email on; the default is off.
    expect(configWith({ USER_EMAIL_ENABLED: "" }).mail).toEqual({
      smtp: null,
      from: "",
      alertTo: [],
      userEmailEnabled: false,
    });
  });

  it("reads Cloudflare's SMTP settings, the sender, and the alert addresses, with port 465 by default", () => {
    expect(
      configWith({
        SMTP_HOST: "smtp.mx.cloudflare.net",
        SMTP_USER: "api_token",
        SMTP_PASSWORD: "cf-token",
        MAIL_FROM: "Loreum <alerts@example.test>",
        ALERT_EMAIL_TO: "ops@example.test, oncall@example.test",
        USER_EMAIL_ENABLED: "",
      }).mail,
    ).toEqual({
      smtp: {
        host: "smtp.mx.cloudflare.net",
        port: 465,
        auth: { user: "api_token", pass: "cf-token" },
      },
      from: "Loreum <alerts@example.test>",
      alertTo: ["ops@example.test", "oncall@example.test"],
      userEmailEnabled: false,
    });
  });

  it("turns on mail to users with USER_EMAIL_ENABLED and a server", () => {
    expect(
      configWith({
        SMTP_HOST: "smtp.mx.cloudflare.net",
        MAIL_FROM: "Loreum <hello@example.test>",
        USER_EMAIL_ENABLED: "true",
        NODE_ENV: "production",
      }).mail.userEmailEnabled,
    ).toBe(true);
  });

  it("allows USER_EMAIL_ENABLED without a server outside production, where codes are logged", () => {
    expect(
      configWith({ USER_EMAIL_ENABLED: "true", NODE_ENV: "development" }).mail
        .userEmailEnabled,
    ).toBe(true);
  });

  it.each([
    [
      { USER_EMAIL_ENABLED: "true", NODE_ENV: "production" },
      "SMTP_HOST must be set when USER_EMAIL_ENABLED is true.",
    ],
    [
      { USER_EMAIL_ENABLED: "yes" },
      'USER_EMAIL_ENABLED must be "true" or "false", got "yes".',
    ],
  ])("refuses %j", (env, message) => {
    expect(() => configWith(env).mail).toThrow(message);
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

  it("accepts a server and sender without ALERT_EMAIL_TO, since admins can receive alerts instead", () => {
    expect(
      configWith({ ...server, MAIL_FROM: "alerts@example.test" }).mail.alertTo,
    ).toEqual([]);
  });

  it.each([
    [
      { ...server, ALERT_EMAIL_TO: "ops@example.test" },
      "MAIL_FROM must be set when SMTP_HOST is.",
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

describe("AppConfig optional sign-in providers", () => {
  // The test setup configures every provider in process.env, which
  // ConfigService reads too.
  beforeEach(() => {
    for (const provider of ["DISCORD", "LINKEDIN"]) {
      for (const name of ["CLIENT_ID", "CLIENT_SECRET", "CALLBACK_URL"]) {
        vi.stubEnv(`${provider}_${name}`, undefined);
      }
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("leaves Discord and LinkedIn off when their variables are unset", () => {
    const config = configWith({});
    expect(config.discord).toBeNull();
    expect(config.linkedin).toBeNull();
  });

  it("reads a provider's client when all three variables are set", () => {
    expect(
      configWith({
        LINKEDIN_CLIENT_ID: "client",
        LINKEDIN_CLIENT_SECRET: "secret",
        LINKEDIN_CALLBACK_URL:
          "https://api.loreum.app/v1/auth/linkedin/callback",
      }).linkedin,
    ).toEqual({
      clientId: "client",
      clientSecret: "secret",
      callbackUrl: "https://api.loreum.app/v1/auth/linkedin/callback",
    });
  });

  it("refuses a client ID without its secret and callback URL", () => {
    expect(() => configWith({ DISCORD_CLIENT_ID: "client" }).discord).toThrow(
      "DISCORD_CLIENT_SECRET and DISCORD_CALLBACK_URL must be set when DISCORD_CLIENT_ID is.",
    );
  });

  it("refuses a secret without a client ID", () => {
    expect(
      () => configWith({ LINKEDIN_CLIENT_SECRET: "secret" }).linkedin,
    ).toThrow(
      "LINKEDIN_CLIENT_ID must be set when LINKEDIN_CLIENT_SECRET or LINKEDIN_CALLBACK_URL is.",
    );
  });
});

describe("AppConfig.deploymentSlot", () => {
  it("is null when the API is not deployed in slots", () => {
    expect(configWith({}).deploymentSlot).toBeNull();
  });

  it("reads the slot and the live-slot file", () => {
    expect(
      configWith({
        LOREUM_SLOT: "green",
        LOREUM_LIVE_SLOT_FILE: "/opt/loreum-shared/live-slot",
      }).deploymentSlot,
    ).toEqual({ slot: "green", liveSlotFile: "/opt/loreum-shared/live-slot" });
  });

  it.each([
    [{ LOREUM_SLOT: "green" }],
    [{ LOREUM_LIVE_SLOT_FILE: "/opt/loreum-shared/live-slot" }],
  ])("refuses %j, which sets only one of the pair", (env) => {
    expect(() => configWith(env).deploymentSlot).toThrow(
      "LOREUM_SLOT and LOREUM_LIVE_SLOT_FILE must be set together.",
    );
  });

  it("refuses a slot name with characters other than lowercase letters, digits, and hyphens", () => {
    expect(
      () =>
        configWith({
          LOREUM_SLOT: "Green Slot",
          LOREUM_LIVE_SLOT_FILE: "/opt/loreum-shared/live-slot",
        }).deploymentSlot,
    ).toThrow(
      "LOREUM_SLOT may hold only lowercase letters, digits, and hyphens.",
    );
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
      publishableKey: null,
      webhookSecret: "whsec_abc",
      proMonthlyPrice: "price_month",
      proYearlyPrice: "price_year",
      storageAddonMonthlyPrice: "price_addon",
      storageAddonYearlyPrice: "price_addon_year",
      team: null,
      livemode: false,
      portalConfiguration: null,
    });
    expect(
      configWith({ ...stripeEnv, STRIPE_SECRET_KEY: "rk_live_abc" }).stripe
        ?.livemode,
    ).toBe(true);
  });

  it("takes a publishable key of the secret key's mode only", () => {
    const withKeys = (secret: string, publishable: string) =>
      configWith({
        ...stripeEnv,
        STRIPE_SECRET_KEY: secret,
        STRIPE_PUBLISHABLE_KEY: publishable,
      }).stripe;

    expect(withKeys("sk_test_a", "pk_test_a")?.publishableKey).toBe(
      "pk_test_a",
    );
    expect(withKeys("rk_live_a", "pk_live_a")?.publishableKey).toBe(
      "pk_live_a",
    );
    expect(() => withKeys("rk_live_a", "pk_test_a")).toThrow(
      "STRIPE_PUBLISHABLE_KEY must start with pk_live_, as STRIPE_SECRET_KEY is a live-mode key.",
    );
    expect(() => withKeys("sk_test_a", "pk_live_a")).toThrow(
      "STRIPE_PUBLISHABLE_KEY must start with pk_test_, as STRIPE_SECRET_KEY is a test-mode key.",
    );
    // A secret key in the wrong setting would be sent to every browser.
    expect(() => withKeys("sk_test_a", "sk_test_a")).toThrow(
      "STRIPE_PUBLISHABLE_KEY must start with pk_test_",
    );
  });

  it("refuses to start billing with a test-mode key, whatever NODE_ENV is", () => {
    vi.stubEnv("BILLING_ALLOW_STRIPE_TEST_MODE", "");
    for (const NODE_ENV of ["production", "development", ""]) {
      expect(
        () =>
          configWith({ ...stripeEnv, BILLING_ENABLED: "true", NODE_ENV })
            .stripe,
      ).toThrow("BILLING_ENABLED=true needs a live STRIPE_SECRET_KEY");
    }
    vi.unstubAllEnvs();
  });

  it("starts billing with a live key, or with a test key where test mode is allowed", () => {
    expect(
      configWith({
        ...stripeEnv,
        BILLING_ENABLED: "true",
        STRIPE_SECRET_KEY: "rk_live_abc",
      }).stripe?.livemode,
    ).toBe(true);
    expect(
      configWith({
        ...stripeEnv,
        BILLING_ENABLED: "true",
        BILLING_ALLOW_STRIPE_TEST_MODE: "true",
      }).stripe?.livemode,
    ).toBe(false);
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

  it("sells Team only when both of its prices are set", () => {
    const teamEnv = {
      STRIPE_PRICE_TEAM_MONTHLY: "price_team_month",
      STRIPE_PRICE_TEAM_YEARLY: "price_team_year",
    };
    expect(configWith({ ...stripeEnv, ...teamEnv }).stripe?.team).toEqual({
      monthlyPrice: "price_team_month",
      yearlyPrice: "price_team_year",
    });
    expect(
      () =>
        configWith({ ...stripeEnv, STRIPE_PRICE_TEAM_YEARLY: "price_year" })
          .stripe,
    ).toThrow(
      "The Team prices must be set together; missing STRIPE_PRICE_TEAM_MONTHLY.",
    );
    expect(
      () =>
        configWith({
          ...stripeEnv,
          ...teamEnv,
          STRIPE_PRICE_TEAM_MONTHLY: "12",
        }).stripe,
    ).toThrow("STRIPE_PRICE_TEAM_MONTHLY must start with price_.");
  });

  it("refuses a price given as a product id", () => {
    expect(
      () =>
        configWith({ ...stripeEnv, STRIPE_PRICE_PRO_MONTHLY: "prod_123" })
          .stripe,
    ).toThrow("STRIPE_PRICE_PRO_MONTHLY must start with price_.");
  });
});

describe("AppConfig.jwt", () => {
  afterEach(() => vi.unstubAllEnvs());

  const secretIn = (env: Record<string, string>) =>
    new AppConfig(new ConfigService(env)).jwt.secret;
  const strong = "v4Jt9xQmZ2sLr8Wd6KfYp3Hb7NcTg5Ra";

  it.each([
    ["missing", {}],
    ["empty", { JWT_SECRET: "" }],
    ["shorter than 32 characters", { JWT_SECRET: strong.slice(1) }],
    [
      "the example from .env.example",
      { JWT_SECRET: "change-me-to-a-random-secret-at-least-32-chars" },
    ],
    ["one character repeated", { JWT_SECRET: "x".repeat(64) }],
  ])("refuses a secret in production that is %s", (_case, env) => {
    // ConfigService falls back to the environment of the test run.
    vi.stubEnv("JWT_SECRET", undefined);
    expect(() => secretIn({ NODE_ENV: "production", ...env })).toThrow(
      /JWT_SECRET/,
    );
  });

  it("never repeats the refused secret in its message", () => {
    const secret = strong.slice(1);

    expect(() =>
      secretIn({ NODE_ENV: "production", JWT_SECRET: secret }),
    ).not.toThrow(secret);
  });

  it("takes a long random secret in production, and any secret elsewhere", () => {
    expect(secretIn({ NODE_ENV: "production", JWT_SECRET: strong })).toBe(
      strong,
    );
    expect(secretIn({ JWT_SECRET: "dev" })).toBe("dev");
  });
});

describe("AppConfig.api", () => {
  const api = (env: Record<string, string>) =>
    new AppConfig(new ConfigService(env)).api;

  it("listens on this machine only, unless API_HOST names another address", () => {
    expect(api({}).host).toBe("127.0.0.1");
    expect(api({ API_HOST: "" }).host).toBe("127.0.0.1");
    expect(api({ API_HOST: "0.0.0.0" }).host).toBe("0.0.0.0");
  });

  it("refuses an address that is not an IP address", () => {
    expect(() => api({ API_HOST: "http://localhost" })).toThrow(/API_HOST/);
  });
});
