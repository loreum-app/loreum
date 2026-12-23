import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { ErrorEvent } from "@sentry/node";
import type { Request } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reportServerError } from "../common/filters/error-reporting.filter";
import { unsubscribeToken } from "../notifications/unsubscribe-token";
import {
  errorReportingSettings,
  redactSecrets,
  scrubBreadcrumb,
  scrubEvent,
  scrubSpan,
} from "./error-reporting";

// vi.mock is hoisted above the imports, so the filter sees this stand-in.
const captureException = vi.hoisted(() => vi.fn());
vi.mock("@sentry/node", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sentry/node")>()),
  captureException: (...args: unknown[]) => captureException(...args),
}));

describe("scrubEvent", () => {
  it("removes cookies, credentials, bodies, query strings, and the client's address from a request event", () => {
    const event: ErrorEvent = {
      type: undefined,
      request: {
        method: "POST",
        url: "https://api.loreum.app/v1/oauth/token?code=abc123&state=xyz",
        query_string: "code=abc123&state=xyz",
        cookies: { auth_token: "eyJhbGciOi.secret.jwt" },
        data: { client_secret: "s3cret", grant_type: "authorization_code" },
        headers: {
          Authorization: "Bearer lrm_live_0123456789",
          Cookie: "auth_token=eyJhbGciOi.secret.jwt; csrf_token=c1",
          "X-Csrf-Token": "c1",
          "X-Forwarded-For": "198.51.100.7",
          "Content-Type": "application/json",
          "User-Agent": "claude-desktop/1.0",
        },
      },
      user: {
        id: "user-1",
        ip_address: "198.51.100.7",
        email: "a@example.test",
      },
      exception: {
        values: [
          {
            type: "Error",
            value:
              'upstream refused Bearer lrm_live_0123456789 with {"refresh_token": "rt-42"}',
          },
        ],
      },
    };

    expect(scrubEvent(event)).toEqual({
      type: undefined,
      request: {
        method: "POST",
        url: "https://api.loreum.app/v1/oauth/token",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "claude-desktop/1.0",
        },
      },
      user: { id: "user-1" },
      exception: {
        values: [
          {
            type: "Error",
            value:
              'upstream refused Bearer [redacted] with {"refresh_token": [redacted]}',
          },
        ],
      },
    });
  });

  it("keeps only the origin of request breadcrumbs and redacts tokens in log breadcrumbs", () => {
    const event: ErrorEvent = {
      type: undefined,
      breadcrumbs: [
        {
          category: "http",
          data: {
            url: "https://example.test/hook?token=t-1",
            "http.query": "token=t-1",
            method: "POST",
            status_code: 500,
          },
        },
        {
          category: "console",
          message: "retrying with api_key=k-123 and password=hunter2",
        },
      ],
    };

    expect(scrubEvent(event).breadcrumbs).toEqual([
      {
        category: "http",
        data: {
          url: "https://example.test",
          method: "POST",
          status_code: 500,
        },
      },
      {
        category: "console",
        message: "retrying with api_key=[redacted] and password=[redacted]",
      },
    ]);
  });

  it("leaves a breadcrumb without data or message unchanged", () => {
    expect(scrubBreadcrumb({ category: "navigation" })).toEqual({
      category: "navigation",
    });
  });
});

const WEBHOOK = "https://discord.com/api/webhooks/1234567890/hook-secret-token";

describe("invite links", () => {
  it("keeps an invite token out of the request URL, transaction, message, and breadcrumbs", () => {
    const token = "lrmi_01UVPxUPmSiuARJdI9kV_vHdLfvW7ml35eogz0otLXI";
    const event: ErrorEvent = {
      type: undefined,
      transaction: `POST /v1/invites/${token}/accept`,
      request: {
        method: "POST",
        url: `https://api.loreum.app/v1/invites/${token}/accept`,
      },
      message: `accepting /v1/invites/${token}/accept failed`,
      breadcrumbs: [
        { category: "http", data: { url: `/v1/invites/${token}` } },
      ],
    };

    expect(scrubEvent(event)).toEqual({
      type: undefined,
      transaction: "POST /v1/invites/[redacted]/accept",
      request: {
        method: "POST",
        url: "https://api.loreum.app/v1/invites/[redacted]/accept",
      },
      message: "accepting /v1/invites/[redacted]/accept failed",
      breadcrumbs: [
        { category: "http", data: { url: "/v1/invites/[redacted]" } },
      ],
    });
  });

  it("redacts a Loreum credential quoted anywhere in a message", () => {
    expect(redactSecrets("link lrmi_abcDEF123_-x was refused")).toBe(
      "link [redacted] was refused",
    );
  });
});

describe("unsubscribe links", () => {
  const token = unsubscribeToken(
    "test-secret",
    "cmb1k2x3y0000abcd1234efgh",
    "cmb9z8y7x0001wxyz9876stuv",
  );

  it("keeps the whole token out of every part of an event", () => {
    const event: ErrorEvent = {
      type: undefined,
      transaction: `POST /v1/unsubscribe/${token}`,
      request: {
        method: "POST",
        url: `https://api.loreum.app/v1/unsubscribe/${token}`,
      },
      message: `GET /v1/unsubscribe/${token}/details failed`,
      exception: {
        values: [{ type: "Error", value: `${token} was refused` }],
      },
      contexts: { job: { link: `/unsubscribe/${token}` } },
      breadcrumbs: [
        { category: "http", data: { url: `/v1/unsubscribe/${token}` } },
        { category: "console", data: { arguments: ["opened", token] } },
      ],
    };

    expect(scrubEvent(event)).toEqual({
      type: undefined,
      transaction: "POST /v1/unsubscribe/[redacted]",
      request: {
        method: "POST",
        url: "https://api.loreum.app/v1/unsubscribe/[redacted]",
      },
      message: "GET /v1/unsubscribe/[redacted]/details failed",
      exception: {
        values: [{ type: "Error", value: "[redacted] was refused" }],
      },
      contexts: { job: { link: "/unsubscribe/[redacted]" } },
      breadcrumbs: [
        { category: "http", data: { url: "/v1/unsubscribe/[redacted]" } },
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

describe("outbound URLs", () => {
  it("keeps only the origin of a request breadcrumb, whose path can be a secret", () => {
    expect(
      scrubBreadcrumb({
        category: "http",
        data: { url: WEBHOOK, method: "POST", status_code: 404 },
      }),
    ).toEqual({
      category: "http",
      data: { url: "https://discord.com", method: "POST", status_code: 404 },
    });
  });

  it("keeps only the origin of a URL quoted in an exception message", () => {
    const event: ErrorEvent = {
      type: undefined,
      exception: {
        values: [{ type: "TypeError", value: `fetch failed for ${WEBHOOK}` }],
      },
    };

    expect(scrubEvent(event).exception?.values?.[0]?.value).toBe(
      "fetch failed for https://discord.com",
    );
  });

  it("removes paths and queries from a traced span's name and attributes", () => {
    const span = {
      span_id: "s1",
      trace_id: "t1",
      name: `POST ${WEBHOOK}`,
      start_timestamp: 1,
      status: "error",
      is_segment: false,
      attributes: {
        "url.full": `${WEBHOOK}?wait=true`,
        "url.path": "/api/webhooks/1234567890/hook-secret-token",
        "url.query": "wait=true",
        "http.target": "/api/webhooks/1234567890/hook-secret-token",
        "http.request.method": "POST",
        "server.address": { value: WEBHOOK },
      },
    } as Parameters<typeof scrubSpan>[0];

    expect(scrubSpan(span)).toEqual({
      span_id: "s1",
      trace_id: "t1",
      name: "POST https://discord.com",
      start_timestamp: 1,
      status: "error",
      is_segment: false,
      attributes: {
        "url.full": "https://discord.com",
        "http.request.method": "POST",
        "server.address": { value: "https://discord.com" },
      },
    });
  });
});

describe("redactSecrets", () => {
  it("redacts values of credential keys written without quotes", () => {
    expect(
      redactSecrets(
        'data: { email: "ada@example.test", password: "hunter2", token: abc123 }',
      ),
    ).toBe(
      'data: { email: "ada@example.test", password: [redacted], token: [redacted] }',
    );
  });

  it("leaves text without credentials unchanged", () => {
    expect(
      redactSecrets("Unique constraint failed on the fields: (`slug`)"),
    ).toBe("Unique constraint failed on the fields: (`slug`)");
  });
});

describe("reportServerError", () => {
  beforeEach(() => {
    captureException.mockClear();
  });

  const req = {
    method: "GET",
    originalUrl: "/v1/images/0f8c?token=t",
    route: { path: "/v1/images/:imageId" },
  } as unknown as Request;

  it("does not report expected client errors", () => {
    reportServerError(new NotFoundException(), req);
    reportServerError(new BadRequestException(["name must be a string"]), req);

    expect(captureException).not.toHaveBeenCalled();
  });

  it("reports a server error tagged with the route pattern, not the URL", () => {
    const error = new ServiceUnavailableException();

    reportServerError(error, req);

    expect(captureException.mock.calls).toEqual([
      [error, { tags: { method: "GET", route: "/v1/images/:imageId" } }],
    ]);
  });

  it("reports an exception that is not an HTTP error", () => {
    const error = new TypeError("Cannot read properties of undefined");

    reportServerError(error);

    expect(captureException.mock.calls).toEqual([[error, { tags: undefined }]]);
  });
});

describe("errorReportingSettings", () => {
  it("is off without SENTRY_DSN", () => {
    expect(errorReportingSettings({})).toBeNull();
  });

  it("names the API's release and samples no traces unless told to", () => {
    expect(
      errorReportingSettings({
        SENTRY_DSN: "https://key@glitchtip.example.test/3",
        NODE_ENV: "production",
      }),
    ).toEqual({
      dsn: "https://key@glitchtip.example.test/3",
      environment: "production",
      release: expect.stringMatching(/^loreum-api@\d+\.\d+\.\d+$/),
      tracesSampleRate: 0,
    });
  });

  it("refuses a trace sample rate outside 0 to 1", () => {
    expect(() =>
      errorReportingSettings({
        SENTRY_DSN: "https://key@glitchtip.example.test/3",
        SENTRY_TRACES_SAMPLE_RATE: "5",
      }),
    ).toThrow(
      'SENTRY_TRACES_SAMPLE_RATE must be a number from 0 to 1, got "5".',
    );
  });
});
