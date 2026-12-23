import type { ErrorEvent } from "@sentry/nextjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  errorReportingOptions,
  redactSecrets,
  scrubBreadcrumb,
  scrubEvent,
  scrubSpan,
} from "./error-reporting";

describe("invite links", () => {
  it("keeps an invite token out of the page URL, transaction, and navigation breadcrumbs", () => {
    const token = "lrmi_01UVPxUPmSiuARJdI9kV_vHdLfvW7ml35eogz0otLXI";
    const event: ErrorEvent = {
      type: undefined,
      transaction: `/invite/${token}`,
      request: { url: `https://loreum.app/invite/${token}` },
      breadcrumbs: [
        {
          category: "navigation",
          data: { from: `/invite/${token}`, to: "/projects/saltmere" },
        },
      ],
    };

    expect(scrubEvent(event)).toEqual({
      type: undefined,
      transaction: "/invite/[redacted]",
      request: { url: "https://loreum.app/invite/[redacted]" },
      breadcrumbs: [
        {
          category: "navigation",
          data: { from: "/invite/[redacted]", to: "/projects/saltmere" },
        },
      ],
    });
  });
});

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

const SECRET_URL =
  "https://hooks.example.test/services/T0/B0/secret-path-token";

describe("outbound URLs and unquoted credentials", () => {
  it("keeps only the origin of a request to another site, whose path can be a secret", () => {
    expect(
      scrubBreadcrumb({
        category: "fetch",
        data: { url: SECRET_URL, method: "POST" },
      }),
    ).toEqual({
      category: "fetch",
      data: { url: "https://hooks.example.test", method: "POST" },
    });
  });

  it("cuts URLs in messages to their origin and redacts unquoted credential values", () => {
    expect(
      redactSecrets(`posting to ${SECRET_URL} failed: { password: "hunter2" }`),
    ).toBe(
      "posting to https://hooks.example.test failed: { password: [redacted] }",
    );
  });

  it("removes paths and queries from a traced span", () => {
    const span = {
      span_id: "s1",
      trace_id: "t1",
      name: `GET ${SECRET_URL}`,
      start_timestamp: 1,
      status: "ok",
      is_segment: false,
      attributes: { "url.full": SECRET_URL, "url.path": "/services/T0/B0/x" },
    } as Parameters<typeof scrubSpan>[0];

    expect(scrubSpan(span)).toMatchObject({
      name: "GET https://hooks.example.test",
      attributes: { "url.full": "https://hooks.example.test" },
    });
    expect(scrubSpan(span).attributes).not.toHaveProperty("url.path");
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
