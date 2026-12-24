import type { ErrorEvent } from "@sentry/nextjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unsubscribeToken } from "../../api/src/notifications/unsubscribe-token";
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

describe("unsubscribe links", () => {
  // Made by the API's own function, so a change of the token's form that the
  // redaction doesn't cover fails here.
  const token = unsubscribeToken(
    "test-secret",
    "cmb1k2x3y0000abcd1234efgh",
    "cmb9z8y7x0001wxyz9876stuv",
  );

  it("keeps the whole token out of every part of an event", () => {
    const event: ErrorEvent = {
      type: undefined,
      transaction: `/unsubscribe/${token}`,
      request: { url: `https://loreum.app/unsubscribe/${token}` },
      message: `/v1/unsubscribe/${token}/details failed`,
      exception: {
        values: [
          {
            type: "Error",
            value: `${token} was refused`,
            stacktrace: {
              frames: [
                { filename: `https://loreum.app/unsubscribe/${token}` },
                { filename: "app:///app/unsubscribe/[token]/page.js" },
              ],
            },
          },
        ],
      },
      contexts: {
        nextjs: {
          request_path: `/unsubscribe/${token}`,
          router_path: "/unsubscribe/[token]",
        },
      },
      breadcrumbs: [
        {
          category: "navigation",
          data: { from: `/unsubscribe/${token}`, to: "/account" },
        },
        { category: "console", data: { arguments: ["opened", token] } },
      ],
    };

    expect(scrubEvent(event)).toEqual({
      type: undefined,
      transaction: "/unsubscribe/[redacted]",
      request: { url: "https://loreum.app/unsubscribe/[redacted]" },
      message: "/v1/unsubscribe/[redacted]/details failed",
      exception: {
        values: [
          {
            type: "Error",
            value: "[redacted] was refused",
            stacktrace: {
              frames: [
                { filename: "https://loreum.app/unsubscribe/[redacted]" },
                { filename: "app:///app/unsubscribe/[token]/page.js" },
              ],
            },
          },
        ],
      },
      contexts: {
        nextjs: {
          request_path: "/unsubscribe/[redacted]",
          router_path: "/unsubscribe/[token]",
        },
      },
      breadcrumbs: [
        {
          category: "navigation",
          data: { from: "/unsubscribe/[redacted]", to: "/account" },
        },
        { category: "console", data: { arguments: ["opened", "[redacted]"] } },
      ],
    });
  });

  it("redacts the whole token quoted on its own or inside an encoded URL", () => {
    expect(redactSecrets(`The token ${token}. It was refused.`)).toBe(
      "The token [redacted]. It was refused.",
    );
    expect(redactSecrets(`next=%2Funsubscribe%2F${token}`)).toBe(
      "next=%2Funsubscribe%2F[redacted]",
    );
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
