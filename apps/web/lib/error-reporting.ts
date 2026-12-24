import type {
  Breadcrumb,
  ErrorEvent,
  ExhaustiveDataCollection,
  init,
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
    beforeSendSpan: scrubSpan,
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

/** Keys whose values are credentials, in any of the forms below. */
const SECRET_KEYS =
  "access_token|refresh_token|id_token|auth_token|client_secret|api_?key|apikey|token|code|secret|password|session|authorization|cookie|key";

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  // key=value, key: value, key: "value", and "key": "value"; the key and
  // separator are kept.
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
 * absolute URL cut to its origin: a webhook URL carries its secret in the
 * path.
 */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    redactPath(text.replace(ABSOLUTE_URL, originOf)),
  );
}

/**
 * An absolute URL's origin, or a relative URL (a path in this app) without
 * its query string and fragment.
 */
function originOf(url: string): string {
  try {
    const { origin } = new URL(url);
    if (origin !== "null") return origin;
  } catch {
    // A relative URL.
  }
  return withoutQuery(url);
}

/**
 * A URL without its query string and fragment, which can carry tokens
 * (sign-in callbacks, OAuth consent).
 */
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

type StreamedSpan = Parameters<
  NonNullable<NonNullable<Parameters<typeof init>[0]>["beforeSendSpan"]>
>[0];

/**
 * For traces, which are off: cuts URLs in a span's name and attributes to
 * their origin and drops path and query attributes. A value is a primitive
 * or `{ value, unit }`.
 */
export function scrubSpan(span: StreamedSpan): StreamedSpan {
  const attributes = Object.fromEntries(
    Object.entries(span.attributes)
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
  ) as StreamedSpan["attributes"];
  return { ...span, name: redactSecrets(span.name), attributes };
}

/**
 * Removes what an error event must not carry: cookies, request bodies,
 * query strings, every header outside SAFE_HEADERS (so Cookie, Authorization,
 * and Referer never leave), the visitor's IP, credentials quoted in messages
 * or breadcrumbs, and the path of any URL on another site. Changes and
 * returns `event`.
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
 * Cuts the URLs of fetch, XHR, and navigation breadcrumbs to their origin
 * (another site's path can be its secret) or, for this app's paths, drops
 * the query; redacts messages.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const scrubbed = { ...breadcrumb };
  if (scrubbed.message) scrubbed.message = redactSecrets(scrubbed.message);
  if (scrubbed.data) {
    const data = { ...scrubbed.data };
    for (const field of ["url", "from", "to"]) {
      if (typeof data[field] === "string") {
        data[field] = redactPath(originOf(data[field]));
      }
    }
    delete data["http.query"];
    delete data["http.fragment"];
    scrubbed.data = data;
  }
  return scrubbed;
}
