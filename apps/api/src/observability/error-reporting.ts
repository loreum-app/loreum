import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as Sentry from "@sentry/node";
import type {
  Breadcrumb,
  ErrorEvent,
  ExhaustiveDataCollection,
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

const SECRET_PATTERNS: [RegExp, string][] = [
  // Authorization header values, wherever they were copied.
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  // key=value pairs in query strings, form bodies, and messages.
  [
    /\b(access_token|refresh_token|id_token|token|code|secret|client_secret|password|api_key|apikey|key|session|auth_token)=([^&\s"']+)/gi,
    "$1=[redacted]",
  ],
  // "token": "..." in JSON quoted in an error message.
  [
    /"(access_token|refresh_token|token|secret|client_secret|password|api_key|apiKey)"\s*:\s*"[^"]*"/gi,
    '"$1":"[redacted]"',
  ],
];

/** `text` with credentials and tokens replaced by [redacted]. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}

/** A URL without its query string and fragment, which can carry tokens. */
function withoutQuery(url: string): string {
  return url.replace(/[?#].*$/, "");
}

/**
 * Removes what an error event must not carry to the error tracker: cookies,
 * request bodies, query strings, every header outside SAFE_HEADERS (so
 * Authorization and Cookie never leave), the client's IP, and credentials
 * quoted in exception messages or breadcrumbs. Changes and returns `event`.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    const request = event.request;
    delete request.cookies;
    delete request.data;
    delete request.query_string;
    if (request.url) request.url = withoutQuery(request.url);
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
  if (event.message) event.message = redactSecrets(event.message);
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = redactSecrets(exception.value);
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  }
  return event;
}

/** Strips query strings from request breadcrumbs and redacts messages. */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const scrubbed = { ...breadcrumb };
  if (scrubbed.message) scrubbed.message = redactSecrets(scrubbed.message);
  if (scrubbed.data) {
    const data = { ...scrubbed.data };
    if (typeof data.url === "string") data.url = withoutQuery(data.url);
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
