import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as Sentry from "@sentry/node";
import type {
  Breadcrumb,
  ErrorEvent,
  ExhaustiveDataCollection,
  NodeOptions,
} from "@sentry/node";

export interface ErrorReportingSettings {
  dsn: string;
  environment: string;
  release: string;
  tracesSampleRate: number;
}

// Loaded by instrument.ts before the rest of the app, so this file imports
// nothing that Sentry instruments (Nest, express, http).

/**
 * Error reporting settings from the environment, or null when SENTRY_DSN is
 * unset and reporting is off. Read before the Nest app exists (see
 * instrument.ts), so it takes the environment directly.
 */
export function errorReportingSettings(
  env: NodeJS.ProcessEnv,
): ErrorReportingSettings | null {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return null;
  const rate = env.SENTRY_TRACES_SAMPLE_RATE?.trim();
  const tracesSampleRate = rate ? Number(rate) : 0;
  if (!(tracesSampleRate >= 0 && tracesSampleRate <= 1)) {
    throw new Error(
      `SENTRY_TRACES_SAMPLE_RATE must be a number from 0 to 1, got "${rate}".`,
    );
  }
  return {
    dsn,
    environment:
      env.SENTRY_ENVIRONMENT?.trim() || env.NODE_ENV?.trim() || "development",
    release: `loreum-api@${apiVersion()}`,
    tracesSampleRate,
  };
}

/**
 * Starts the Sentry SDK, which sends to GlitchTip (it accepts Sentry's
 * protocol). Errors only unless SENTRY_TRACES_SAMPLE_RATE is above 0: the
 * SDK traces nothing when the rate is left out. Every event and breadcrumb
 * passes through the scrubbers below first.
 */
export function initErrorReporting(settings: ErrorReportingSettings): void {
  Sentry.init({
    dsn: settings.dsn,
    environment: settings.environment,
    release: settings.release,
    ...(settings.tracesSampleRate > 0 && {
      tracesSampleRate: settings.tracesSampleRate,
    }),
    dataCollection: DATA_COLLECTION,
    beforeSend: scrubEvent,
    beforeSendSpan: scrubSpan,
    beforeBreadcrumb: scrubBreadcrumb,
  });
}

/** Request headers an event may keep; every other header is dropped. */
const SAFE_HEADER_NAMES = [
  "accept",
  "content-length",
  "content-type",
  "host",
  "user-agent",
];
const SAFE_HEADERS = new Set(SAFE_HEADER_NAMES);

/**
 * What the SDK may collect, decided for every category (the type fails the
 * build when an SDK update adds one): no user details, cookies, bodies,
 * query strings, local variables, or job and query arguments, and only
 * SAFE_HEADERS. scrubEvent checks the same again before an event is sent.
 */
const DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: { allow: SAFE_HEADER_NAMES }, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 5,
} satisfies ExhaustiveDataCollection;

/** Keys whose values are credentials, in any of the forms below. */
const SECRET_KEYS =
  "access_token|refresh_token|id_token|auth_token|client_secret|api_?key|apikey|token|code|secret|password|session|authorization|cookie|key";

const SECRET_PATTERNS: [RegExp, string][] = [
  // Authorization header values, wherever they were copied.
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  // key=value (query strings, form bodies), key: value and key: "value"
  // (objects printed in messages, such as Prisma's), and "key": "value"
  // (JSON). The key and separator are kept.
  [
    new RegExp(
      `(["']?\\b(?:${SECRET_KEYS})\\b["']?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s&,;}"']+)`,
      "gi",
    ),
    "$1[redacted]",
  ],
];

/**
 * Secrets carried in a path: the token of an invite link (/invite/<token> on
 * the site, /v1/invites/<token> on the API) or of an email's unsubscribe
 * link (/unsubscribe/<token> on both), and any Loreum credential, all of
 * which start with "lrm" and an underscore (see oauth/tokens.ts). An
 * unsubscribe token has parts joined by dots, with its signature last. A
 * route's own placeholder, such as /invite/[token], is kept.
 */
const PATH_SECRET_PATTERNS: [RegExp, string][] = [
  [/(\/(?:invites?|unsubscribe)\/)(?!\[|%5B)[^/?#\s"'<>]+/gi, "$1[redacted]"],
  [/lrm[a-z]?_[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g, "[redacted]"],
];

/** A path or URL with the secrets it carries in its path replaced. */
export function redactPath(url: string): string {
  return PATH_SECRET_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    url,
  );
}

/** A copy of plain data with redactPath applied to every string in it. */
function redactPathsIn<T>(data: T): T {
  if (typeof data === "string") return redactPath(data) as T;
  if (Array.isArray(data)) return data.map(redactPathsIn) as T;
  if (data === null || typeof data !== "object") return data;
  return Object.fromEntries(
    Object.entries(data).map(([name, value]) => [name, redactPathsIn(value)]),
  ) as T;
}

/** An absolute URL, which may carry a secret in its path or query. */
const ABSOLUTE_URL = /\bhttps?:\/\/[^\s"'<>()]+/gi;

/**
 * `text` with credentials and tokens replaced by [redacted], and every
 * absolute URL cut to its origin: a webhook URL, such as Discord's, carries
 * its secret in the path.
 */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    redactPath(text.replace(ABSOLUTE_URL, originOf)),
  );
}

/** A URL's origin, or the URL without query and fragment if it has none. */
function originOf(url: string): string {
  try {
    const { origin } = new URL(url);
    if (origin !== "null") return origin;
  } catch {
    // A relative URL: our own path.
  }
  return withoutQuery(url);
}

/** A URL without its query string and fragment, which can carry tokens. */
function withoutQuery(url: string): string {
  return url.replace(/[?#].*$/, "");
}

/** Span attributes that hold a URL's path or query; they are dropped. */
const URL_PART_ATTRIBUTES = [
  "url.path",
  "url.query",
  "url.fragment",
  "http.target",
  "http.query",
  "http.fragment",
];

type StreamedSpan = Parameters<NonNullable<NodeOptions["beforeSendSpan"]>>[0];

/**
 * Span attributes without path and query attributes, and with URLs in the
 * others cut to their origin. A value is a primitive or `{ value, unit }`.
 */
function scrubAttributes<T extends object>(attributes: T): T {
  return Object.fromEntries(
    Object.entries(attributes as Record<string, unknown>)
      .filter(([name]) => !URL_PART_ATTRIBUTES.includes(name))
      .map(([name, value]) => {
        if (typeof value === "string") return [name, redactSecrets(value)];
        if (
          value !== null &&
          typeof value === "object" &&
          typeof (value as { value?: unknown }).value === "string"
        ) {
          const attribute = value as { value: string };
          return [
            name,
            { ...attribute, value: redactSecrets(attribute.value) },
          ];
        }
        return [name, value];
      }),
  ) as T;
}

/**
 * For traces (off unless SENTRY_TRACES_SAMPLE_RATE is above 0), which this
 * SDK sends as streamed spans and so never passes to beforeSendTransaction:
 * cuts URLs in a span's name and attributes to their origin and drops path
 * and query attributes, so an outbound request to a secret URL leaves only
 * its host.
 */
export function scrubSpan(span: StreamedSpan): StreamedSpan {
  return {
    ...span,
    name: redactSecrets(span.name),
    attributes: scrubAttributes(span.attributes),
  };
}

/**
 * Removes what an error event must not carry to the error tracker: cookies,
 * request bodies, query strings, every header outside SAFE_HEADERS (so
 * Authorization and Cookie never leave), the client's IP, credentials quoted
 * in exception messages or breadcrumbs, and the path of any outbound URL.
 * Changes and returns `event`.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    const request = event.request;
    delete request.cookies;
    delete request.data;
    delete request.query_string;
    if (request.url) request.url = redactPath(withoutQuery(request.url));
    if (request.headers) {
      request.headers = Object.fromEntries(
        Object.entries(request.headers).filter(([name]) =>
          SAFE_HEADERS.has(name.toLowerCase()),
        ),
      );
    }
  }
  if (event.user) {
    event.user = event.user.id ? { id: event.user.id } : undefined;
  }
  if (event.transaction) event.transaction = redactPath(event.transaction);
  if (event.message) event.message = redactSecrets(event.message);
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = redactSecrets(exception.value);
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = redactPathsIn(event.breadcrumbs.map(scrubBreadcrumb));
  }
  // The SDK puts the page's path in a context (nextjs.request_path) and, for
  // an error without a script address, in a stack frame's file name.
  for (const part of ["exception", "contexts", "tags", "extra"] as const) {
    if (event[part])
      Object.assign(event, { [part]: redactPathsIn(event[part]) });
  }
  return event;
}

/**
 * Cuts a request breadcrumb's URL to its origin (an outbound URL's path can
 * be its secret, as with webhooks) and redacts messages.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const scrubbed = { ...breadcrumb };
  if (scrubbed.message) scrubbed.message = redactSecrets(scrubbed.message);
  if (scrubbed.data) {
    const data = { ...scrubbed.data };
    if (typeof data.url === "string") data.url = redactPath(originOf(data.url));
    delete data["http.query"];
    delete data["http.fragment"];
    scrubbed.data = data;
  }
  return scrubbed;
}

/**
 * The API's version from its package.json, found by walking up from this
 * file: src/observability in development, dist/src/observability once built.
 */
function apiVersion(): string {
  let dir = __dirname;
  for (;;) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      if (pkg.name === "api" && typeof pkg.version === "string") {
        return pkg.version;
      }
    } catch {
      // No package.json here; keep walking up.
    }
    const parent = dirname(dir);
    if (parent === dir) return "unknown";
    dir = parent;
  }
}
