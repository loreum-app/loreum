import type {
  Breadcrumb,
  ErrorEvent,
  ExhaustiveDataCollection,
} from "@sentry/nextjs";

/**
 * Sentry SDK options for the web app's server and browser, or null while
 * NEXT_PUBLIC_SENTRY_DSN is unset and error reporting is off. Events go to
 * GlitchTip, which accepts Sentry's protocol. NEXT_PUBLIC_ values are fixed
 * when the app is built, so the DSN must be set for `next build`.
 */
export function errorReportingOptions() {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();
  if (!dsn) return null;
  return {
    dsn,
    environment:
      process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT?.trim() ||
      process.env.NODE_ENV,
    release: `loreum-web@${process.env.NEXT_PUBLIC_APP_VERSION ?? "unknown"}`,
    // Errors only: with no traces sample rate the SDK traces nothing.
    dataCollection: DATA_COLLECTION,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  };
}

/** Request headers an event may keep; every other header is dropped. */
const SAFE_HEADER_NAMES = ["accept", "content-type", "host", "user-agent"];
const SAFE_HEADERS = new Set(SAFE_HEADER_NAMES);

/**
 * What the SDK may collect, decided for every category (the type fails the
 * build when an SDK update adds one): no user details, cookies, bodies,
 * query strings, or local variables, and only SAFE_HEADERS. scrubEvent
 * checks the same again before an event is sent.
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
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  [
    /\b(access_token|refresh_token|id_token|token|code|secret|client_secret|password|api_key|apikey|key|session|auth_token)=([^&\s"']+)/gi,
    "$1=[redacted]",
  ],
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

/**
 * A URL without its query string and fragment, which can carry tokens
 * (sign-in callbacks, OAuth consent).
 */
function withoutQuery(url: string): string {
  return url.replace(/[?#].*$/, "");
}

/**
 * Removes what an error event must not carry: cookies, request bodies,
 * query strings, every header outside SAFE_HEADERS (so Cookie, Authorization,
 * and Referer never leave), the visitor's IP, and credentials quoted in
 * messages or breadcrumbs. Changes and returns `event`.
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

/**
 * Strips query strings from fetch, XHR, and navigation breadcrumbs, and
 * redacts messages.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const scrubbed = { ...breadcrumb };
  if (scrubbed.message) scrubbed.message = redactSecrets(scrubbed.message);
  if (scrubbed.data) {
    const data = { ...scrubbed.data };
    for (const field of ["url", "from", "to"]) {
      if (typeof data[field] === "string")
        data[field] = withoutQuery(data[field]);
    }
    delete data["http.query"];
    delete data["http.fragment"];
    scrubbed.data = data;
  }
  return scrubbed;
}
