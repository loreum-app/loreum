import https from "node:https";

/**
 * Blocks every request to Stripe and records it, so a test that forgets to
 * stub a Stripe call fails instead of sending it. The Stripe SDK sends
 * through node's https.request, whichever client or method makes the call.
 */

// Vitest may evaluate this module again for each test file while node:https
// stays the same, so the record is kept on the process.
const stateKey = Symbol.for("loreum.stripeNetworkGuard");
const processState = globalThis as { [stateKey]?: Error[] };

/** Wraps https.request once per process; later calls do nothing. */
export function installStripeNetworkGuard(): void {
  if (processState[stateKey]) return;
  const blocked: Error[] = (processState[stateKey] = []);
  const send = https.request;
  // The guard takes every overload of request and passes the arguments on
  // unchanged.
  https.request = function guardedRequest(...args: unknown[]) {
    const { host, method, path } = targetOf(args);
    if (host === "stripe.com" || host.endsWith(".stripe.com")) {
      const error = new Error(
        `A test sent ${method} ${path} to ${host}. Stub the Stripe call.`,
      );
      blocked.push(error);
      throw error;
    }
    return Reflect.apply(send, https, args);
  } as typeof send;
}

/** The requests blocked since the last call, which it clears. */
export function takeBlockedStripeRequests(): Error[] {
  return processState[stateKey]?.splice(0) ?? [];
}

function targetOf(args: unknown[]): {
  host: string;
  method: string;
  path: string;
} {
  const [first, second] = args;
  const url =
    typeof first === "string" || first instanceof URL ? new URL(first) : null;
  const options = (url ? second : first) as https.RequestOptions | undefined;
  return {
    host: String(options?.hostname ?? options?.host ?? url?.hostname ?? ""),
    method: options?.method ?? "GET",
    path: String(options?.path ?? url?.pathname ?? "/"),
  };
}
