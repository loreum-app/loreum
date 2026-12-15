import type { ErrorEvent } from "@sentry/nextjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorReportingOptions, scrubEvent } from "./error-reporting";

describe("scrubEvent", () => {
  it("removes cookies, credentials, the referrer, query strings, and the visitor's address from a browser event", () => {
    const event: ErrorEvent = {
      type: undefined,
      request: {
        url: "https://loreum.app/authorize?code=abc123&state=xyz#frag",
        cookies: { auth_token: "eyJhbGciOi.secret.jwt" },
        headers: {
          "User-Agent": "Mozilla/5.0",
          Referer: "https://loreum.app/auth/callback?token=t-1",
          Cookie: "auth_token=eyJhbGciOi.secret.jwt",
        },
      },
      user: { ip_address: "198.51.100.7" },
      exception: {
        values: [{ type: "Error", value: "request failed: token=t-1" }],
      },
      breadcrumbs: [
        {
          category: "navigation",
          data: {
            from: "/auth/callback?token=t-1",
            to: "/projects/echo",
          },
        },
        {
          category: "fetch",
          data: { url: "/v1/oauth/token?code=abc123", method: "POST" },
        },
      ],
    };

    expect(scrubEvent(event)).toEqual({
      type: undefined,
      request: {
        url: "https://loreum.app/authorize",
        headers: { "User-Agent": "Mozilla/5.0" },
      },
      user: undefined,
      exception: {
        values: [{ type: "Error", value: "request failed: token=[redacted]" }],
      },
      breadcrumbs: [
        {
          category: "navigation",
          data: { from: "/auth/callback", to: "/projects/echo" },
        },
        { category: "fetch", data: { url: "/v1/oauth/token", method: "POST" } },
      ],
    });
  });
});

describe("errorReportingOptions", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is off without NEXT_PUBLIC_SENTRY_DSN", () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");

    expect(errorReportingOptions()).toBeNull();
  });

  it("names the web app's release and samples no traces", () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://key@glitchtip.example.test/4",
    );
    vi.stubEnv("NEXT_PUBLIC_SENTRY_ENVIRONMENT", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "0.12.0");

    const options = errorReportingOptions();

    expect(options).toMatchObject({
      dsn: "https://key@glitchtip.example.test/4",
      environment: "production",
      release: "loreum-web@0.12.0",
    });
    expect(options).not.toHaveProperty("tracesSampleRate");
  });
});
