/** The request header the root layout reads the page's nonce from. */
export const NONCE_HEADER = "x-nonce";

/**
 * Cloudflare Web Analytics, which Cloudflare adds to pages on their way to the
 * visitor, without the nonce. The whole host is allowed because the script's
 * path ends in its version. It reports to this site's own /cdn-cgi/rum.
 */
const VISIT_COUNTER_ORIGIN = "https://static.cloudflareinsights.com";

/**
 * What Stripe's payment form needs, on the checkout page only: the hosts that
 * Stripe's security guide lists for Stripe.js, Checkout, and Link
 * (https://docs.stripe.com/security/guide#content-security-policy). The form
 * and a bank's confirmation (hooks.stripe.com) are frames, and card numbers
 * stay inside them. The guide's Google Maps hosts are only for sites with a
 * Maps key of their own.
 */
const PAYMENT = {
  script: [
    "https://js.stripe.com",
    "https://*.js.stripe.com",
    "https://checkout.stripe.com",
  ],
  frame: [
    "https://js.stripe.com",
    "https://*.js.stripe.com",
    "https://hooks.stripe.com",
    "https://checkout.stripe.com",
    "https://link.com",
    "https://*.link.com",
  ],
  connect: [
    "https://api.stripe.com",
    "https://checkout.stripe.com",
    "https://link.com",
    "https://*.link.com",
  ],
};

/**
 * What a page may load and where it may send data. Scripts run only from this
 * site's own files, from the visit counter's host, or with the response's
 * nonce, so text that someone wrote into a world can't run as one.
 */
export function contentSecurityPolicy({
  nonce,
  apiOrigin,
  errorReportingDsn,
  development,
  payment = false,
}: {
  nonce: string;
  apiOrigin: string;
  errorReportingDsn?: string;
  /** React's development build needs eval, and its server a socket. */
  development: boolean;
  /** The page shows Stripe's payment form. */
  payment?: boolean;
}): string {
  const connect = [
    "'self'",
    apiOrigin,
    // Co-editing.
    apiOrigin.replace(/^http/, "ws"),
  ];
  if (errorReportingDsn) connect.push(new URL(errorReportingDsn).origin);
  if (development) connect.push("ws:");
  if (payment) connect.push(...PAYMENT.connect);

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      VISIT_COUNTER_ORIGIN,
      ...(payment ? PAYMENT.script : []),
      ...(development ? ["'unsafe-eval'"] : []),
    ],
    // Inline styles place and colour things all over the app, and the text
    // editor adds its own style element.
    "style-src": ["'self'", "'unsafe-inline'"],
    // Uploads come from the API. Records, texts, and connected apps can give
    // an image on any other site.
    "img-src": ["'self'", "data:", "blob:", "https:", apiOrigin],
    "font-src": ["'self'", "data:"],
    "connect-src": connect,
    // Places the worlds' relationship map.
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "frame-src": payment ? PAYMENT.frame : ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}
