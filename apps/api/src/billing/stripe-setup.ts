import Stripe from "stripe";
import {
  isMissing,
  priceFaults,
  SOLD_PRICES,
  type SoldPrice,
} from "./stripe-prices";
import { STRIPE_API_VERSION, WEBHOOK_EVENTS } from "./stripe-subscription";

/** What the Stripe account must match (see scripts/stripe-setup.ts). */
export interface StripeSetup {
  livemode: boolean;
  /** Where Stripe sends events; null on a server Stripe can't reach. */
  webhookUrl: string | null;
  /** Configured price ids by the name of their variable. */
  prices: Partial<Record<string, string>>;
  portalConfiguration: string | null;
}

/** Keeps the signing secret Stripe gives once, when it makes the endpoint. */
export interface WebhookSecretFile {
  /** Makes the empty file, before the endpoint exists; throws if it can't. */
  open(): Promise<void>;
  save(secret: string): Promise<void>;
  /** Removes the empty file when Stripe made no endpoint. */
  discard(): Promise<void>;
}

export interface StripeSetupResult {
  /** Variables to set, apart from secrets. */
  env: Record<string, string>;
  /** What was made or changed. */
  changes: string[];
}

const PRODUCTS: Record<SoldPrice["product"], { id: string; name: string }> = {
  pro: { id: "loreum_pro", name: "Loreum Pro" },
  storage: { id: "loreum_storage", name: "Extra storage" },
  team: { id: "loreum_team", name: "Loreum Team" },
};

/** Stripe's codes for software as a service, for personal and business use. */
const PERSONAL_SAAS = "txcd_10103000";
const SAAS_TAX_CODES: unknown[] = [PERSONAL_SAAS, "txcd_10103001"];

/**
 * What customers may pay with. Other methods, such as bank debits, can fail
 * days after Loreum has given the plan. The wallets pay with a card.
 */
const PAYMENT_METHODS = [
  "card",
  "link",
  "apple_pay",
  "google_pay",
  "cartes_bancaires",
];

const PORTAL_METADATA = { loreum: "portal" };

const PORTAL_FEATURES: Stripe.BillingPortal.ConfigurationCreateParams.Features =
  {
    customer_update: {
      enabled: true,
      allowed_updates: ["address", "email", "name", "tax_id"],
    },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: "at_period_end" },
    // Owners change plans, seats, and storage on Loreum's account page.
    subscription_update: { enabled: false },
  };

/** What is wrong in the Stripe account, in plain sentences. Changes nothing. */
export async function checkStripe(
  stripe: Stripe,
  setup: StripeSetup,
): Promise<string[]> {
  return [
    ...(await readable("the account", () => accountProblems(stripe))),
    ...(await readable("products and prices", () =>
      productProblems(stripe, setup),
    )),
    ...(await readable("tax settings", () => taxProblems(stripe))),
    ...(await readable("webhook endpoints", () =>
      webhookProblems(stripe, setup),
    )),
    ...(await readable("the customer portal", () =>
      portalProblems(stripe, setup),
    )),
    ...(await readable("payment methods", () =>
      paymentMethodProblems(stripe, setup),
    )),
  ];
}

/**
 * What the API's own key can't read but must. Write access can't be tried
 * without changing something, so it isn't covered.
 */
export async function keyProblems(stripe: Stripe): Promise<string[]> {
  const reads: [string, () => Promise<unknown>][] = [
    ["Customers", () => stripe.customers.list({ limit: 1 })],
    ["Checkout Sessions", () => stripe.checkout.sessions.list({ limit: 1 })],
    ["Subscriptions", () => stripe.subscriptions.list({ limit: 1 })],
    ["Invoices", () => stripe.invoices.list({ limit: 1 })],
    ["Invoice Payments", () => stripe.invoicePayments.list({ limit: 1 })],
    ["Refunds", () => stripe.refunds.list({ limit: 1 })],
    ["Prices", () => stripe.prices.list({ limit: 1 })],
    [
      "Customer portal",
      () => stripe.billingPortal.configurations.list({ limit: 1 }),
    ],
  ];
  const problems: string[] = [];
  for (const [name, read] of reads) {
    try {
      await read();
    } catch (error) {
      if (!isForbidden(error)) throw error;
      problems.push(`STRIPE_SECRET_KEY has no access to ${name}.`);
    }
  }
  return problems;
}

/**
 * Makes what is missing and returns the settings that name it. Safe to run
 * again: whatever already fits is kept, and nothing is deleted or archived.
 */
export async function applyStripe(
  stripe: Stripe,
  setup: StripeSetup,
  secretFile: WebhookSecretFile | null,
): Promise<StripeSetupResult> {
  const result: StripeSetupResult = { env: {}, changes: [] };
  await applyPrices(stripe, setup, result);
  await applyPortal(stripe, setup, result);
  await applyWebhook(stripe, setup, secretFile, result);
  return result;
}

async function accountProblems(stripe: Stripe): Promise<string[]> {
  const account = await stripe.accounts.retrieveCurrent();
  const problems: string[] = [];
  if (!account.details_submitted) {
    problems.push("The Stripe account isn't activated.");
  }
  if (!account.charges_enabled) {
    problems.push("The Stripe account can't take real payments yet.");
  }
  if (!account.payouts_enabled) {
    problems.push("The Stripe account can't pay out to a bank account yet.");
  }
  return problems;
}

async function productProblems(
  stripe: Stripe,
  setup: StripeSetup,
): Promise<string[]> {
  const problems: string[] = [];
  const variables = new Map<string, string>();
  const products = new Set<string>();
  for (const sold of SOLD_PRICES) {
    const id = setup.prices[sold.env];
    if (!id) {
      problems.push(
        sold.product === "team"
          ? `${sold.env} isn't set, so Team isn't for sale.`
          : `${sold.env} isn't set.`,
      );
      continue;
    }
    const same = variables.get(id);
    if (same) problems.push(`${sold.env} is the same price as ${same}.`);
    variables.set(id, sold.env);
    const price = await findPrice(stripe, id);
    if (!price) {
      problems.push(
        `${sold.env} names a price that isn't in this Stripe account's ${setup.livemode ? "live" : "test"} mode.`,
      );
      continue;
    }
    for (const fault of priceFaults(price, sold, setup.livemode)) {
      problems.push(`${sold.env} ${fault}.`);
    }
    products.add(idOfProduct(price));
  }
  for (const id of products) {
    const product = await stripe.products.retrieve(id);
    if (!product.active) {
      problems.push(`The product "${product.name}" is archived.`);
    }
    if (!SAAS_TAX_CODES.includes(taxCode(product))) {
      problems.push(
        `The product "${product.name}" doesn't have the tax code for software as a service.`,
      );
    }
  }
  return problems;
}

async function taxProblems(stripe: Stripe): Promise<string[]> {
  const problems: string[] = [];
  const settings = await stripe.tax.settings.retrieve();
  if (settings.status !== "active") {
    const missing = settings.status_details.pending?.missing_fields ?? [];
    problems.push(
      `Stripe Tax isn't ready${missing.length > 0 ? `; it still needs ${missing.join(", ")}` : ""}. Checkout fails until it is.`,
    );
  }
  const registrations = await stripe.tax.registrations.list({
    status: "active",
    limit: 1,
  });
  if (registrations.data.length === 0) {
    problems.push(
      "Stripe Tax has no active registration, so no customer is charged tax.",
    );
  }
  return problems;
}

async function webhookProblems(
  stripe: Stripe,
  setup: StripeSetup,
): Promise<string[]> {
  if (!setup.webhookUrl) {
    return [
      "PUBLIC_API_URL isn't a public https address, so Stripe can't send events to this server.",
    ];
  }
  const endpoints = await endpointsAt(stripe, setup.webhookUrl);
  const problems: string[] = [];
  if (endpoints.length === 0) {
    problems.push(`No webhook endpoint sends events to ${setup.webhookUrl}.`);
  }
  if (endpoints.length > 1) {
    problems.push(
      `${endpoints.length} webhook endpoints send events to ${setup.webhookUrl}. Delete all but the one whose secret the API has.`,
    );
  }
  for (const endpoint of endpoints) {
    if (endpoint.status !== "enabled") {
      problems.push(`The webhook endpoint ${endpoint.id} is turned off.`);
    }
    if (endpoint.api_version !== STRIPE_API_VERSION) {
      problems.push(wrongVersion(endpoint));
    }
    const missing = missingEvents(endpoint);
    if (missing.length > 0) {
      problems.push(
        `The webhook endpoint ${endpoint.id} doesn't send ${missing.join(", ")}.`,
      );
    }
  }
  return problems;
}

async function portalProblems(
  stripe: Stripe,
  setup: StripeSetup,
): Promise<string[]> {
  const portal = await portalInUse(stripe, setup);
  if (!portal) {
    return [
      setup.portalConfiguration
        ? "STRIPE_PORTAL_CONFIGURATION names a customer portal that isn't in this Stripe account."
        : "The customer portal isn't set up.",
    ];
  }
  return portalFaults(portal).map((fault) => `The customer portal ${fault}.`);
}

/**
 * Checkout limits the methods itself, for its subscription's invoices too;
 * the portal offers what these settings turn on.
 */
async function paymentMethodProblems(
  stripe: Stripe,
  setup: StripeSetup,
): Promise<string[]> {
  const named = (await portalInUse(stripe, setup))?.features
    .payment_method_update.payment_method_configuration;
  const problems: string[] = [];
  for await (const methods of stripe.paymentMethodConfigurations.list({
    limit: 100,
  })) {
    const inUse =
      methods.id === named || (methods.is_default && !methods.application);
    if (!inUse) continue;
    const extra = Object.entries(methods)
      .filter(
        ([name, method]) => !PAYMENT_METHODS.includes(name) && isOn(method),
      )
      .map(([name]) => name);
    if (extra.length > 0) {
      problems.push(
        `The payment method settings "${methods.name}" offer ${extra.join(", ")}. Turn off all but cards and Link.`,
      );
    }
  }
  return problems;
}

/** Whether a field of a payment method configuration is a method that is on. */
function isOn(field: unknown): boolean {
  return (
    typeof field === "object" &&
    field !== null &&
    "display_preference" in field &&
    (field as { display_preference?: { value?: string } }).display_preference
      ?.value === "on"
  );
}

async function applyPrices(
  stripe: Stripe,
  setup: StripeSetup,
  result: StripeSetupResult,
): Promise<void> {
  const fits = (price: Stripe.Price, sold: SoldPrice) =>
    priceFaults(price, sold, setup.livemode).length === 0;
  const found = new Map<SoldPrice, Stripe.Price>();
  const taken = new Set<string>();
  for (const sold of SOLD_PRICES) {
    const id = setup.prices[sold.env];
    const configured = id ? await findPrice(stripe, id) : null;
    const byKey = await stripe.prices.list({
      lookup_keys: [lookupKey(sold)],
      active: true,
    });
    const price = [configured, ...byKey.data].find(
      (candidate): candidate is Stripe.Price =>
        candidate !== null && !taken.has(candidate.id) && fits(candidate, sold),
    );
    if (price) {
      found.set(sold, price);
      taken.add(price.id);
    }
  }
  const products = new Map<SoldPrice["product"], string>();
  for (const [sold, price] of found) {
    products.set(sold.product, idOfProduct(price));
  }
  for (const sold of SOLD_PRICES) {
    let productId = products.get(sold.product);
    if (!productId) {
      productId = await ensureProduct(stripe, sold.product, result);
      products.set(sold.product, productId);
    }
    let price = found.get(sold);
    if (!price) {
      price = await stripe.prices.create({
        product: productId,
        currency: "usd",
        unit_amount: sold.amount,
        recurring: { interval: sold.interval },
        tax_behavior: "exclusive",
        lookup_key: lookupKey(sold),
        // An earlier price with this key no longer fits.
        transfer_lookup_key: true,
      });
      result.changes.push(
        `Made the ${sold.interval}ly price of ${PRODUCTS[sold.product].name}.`,
      );
    }
    result.env[sold.env] = price.id;
  }
  for (const id of new Set(products.values())) {
    const product = await stripe.products.retrieve(id);
    if (taxCode(product) === null) {
      await stripe.products.update(id, { tax_code: PERSONAL_SAAS });
      result.changes.push(`Set the tax code of ${product.name}.`);
    }
  }
}

async function ensureProduct(
  stripe: Stripe,
  key: SoldPrice["product"],
  result: StripeSetupResult,
): Promise<string> {
  const { id, name } = PRODUCTS[key];
  try {
    return (await stripe.products.retrieve(id)).id;
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  const product = await stripe.products.create({
    id,
    name,
    tax_code: PERSONAL_SAAS,
  });
  result.changes.push(`Made the product ${name}.`);
  return product.id;
}

async function applyPortal(
  stripe: Stripe,
  setup: StripeSetup,
  result: StripeSetupResult,
): Promise<void> {
  const inUse = await portalInUse(stripe, setup);
  if (inUse && portalFaults(inUse).length === 0) {
    if (setup.portalConfiguration) {
      result.env.STRIPE_PORTAL_CONFIGURATION = inUse.id;
    }
    return;
  }
  let portal: Stripe.BillingPortal.Configuration | undefined;
  for await (const candidate of stripe.billingPortal.configurations.list({
    active: true,
    limit: 100,
  })) {
    if (
      candidate.metadata?.loreum === PORTAL_METADATA.loreum &&
      portalFaults(candidate).length === 0
    ) {
      portal = candidate;
      break;
    }
  }
  if (!portal) {
    portal = await stripe.billingPortal.configurations.create({
      name: "Loreum",
      metadata: PORTAL_METADATA,
      features: PORTAL_FEATURES,
    });
    result.changes.push("Made the customer portal settings.");
  }
  result.env.STRIPE_PORTAL_CONFIGURATION = portal.id;
}

async function applyWebhook(
  stripe: Stripe,
  setup: StripeSetup,
  secretFile: WebhookSecretFile | null,
  result: StripeSetupResult,
): Promise<void> {
  if (!setup.webhookUrl) return;
  const endpoints = await endpointsAt(stripe, setup.webhookUrl);
  // Two endpoints, or one on another version, need a person to choose which
  // to delete; checkStripe says so.
  if (endpoints.length > 1) return;
  const [endpoint] = endpoints;
  if (endpoint) {
    if (endpoint.status !== "enabled" || missingEvents(endpoint).length > 0) {
      await stripe.webhookEndpoints.update(endpoint.id, {
        disabled: false,
        enabled_events: [...WEBHOOK_EVENTS],
      });
      result.changes.push("Updated the webhook endpoint.");
    }
    return;
  }
  if (!secretFile) {
    throw new Error(
      "The webhook endpoint is missing. Name a file for its signing secret with --webhook-secret-file.",
    );
  }
  await secretFile.open();
  let created: Stripe.WebhookEndpoint;
  try {
    created = await stripe.webhookEndpoints.create({
      url: setup.webhookUrl,
      api_version: STRIPE_API_VERSION,
      enabled_events: [...WEBHOOK_EVENTS],
      description: "Loreum billing",
    });
  } catch (error) {
    await secretFile.discard();
    throw error;
  }
  if (!created.secret) {
    throw new Error(
      `Stripe made the webhook endpoint ${created.id} without its signing secret. Copy the secret from the Stripe dashboard.`,
    );
  }
  await secretFile.save(created.secret);
  result.changes.push("Made the webhook endpoint.");
}

/** Runs one part of the check; a key that can't read it is a problem itself. */
async function readable(
  what: string,
  check: () => Promise<string[]>,
): Promise<string[]> {
  try {
    return await check();
  } catch (error) {
    if (!isForbidden(error)) throw error;
    return [`The key can't read ${what}, so that wasn't checked.`];
  }
}

function isForbidden(error: unknown): boolean {
  return error instanceof Stripe.errors.StripePermissionError;
}

async function findPrice(
  stripe: Stripe,
  id: string,
): Promise<Stripe.Price | null> {
  try {
    return await stripe.prices.retrieve(id);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

function lookupKey(sold: SoldPrice): string {
  return `${sold.product}_${sold.interval}ly`;
}

function idOfProduct(price: Stripe.Price): string {
  return typeof price.product === "string" ? price.product : price.product.id;
}

function taxCode(product: Stripe.Product): string | null {
  return typeof product.tax_code === "string"
    ? product.tax_code
    : (product.tax_code?.id ?? null);
}

async function endpointsAt(
  stripe: Stripe,
  url: string,
): Promise<Stripe.WebhookEndpoint[]> {
  const endpoints: Stripe.WebhookEndpoint[] = [];
  for await (const endpoint of stripe.webhookEndpoints.list({ limit: 100 })) {
    if (endpoint.url === url) endpoints.push(endpoint);
  }
  return endpoints;
}

function missingEvents(endpoint: Stripe.WebhookEndpoint): string[] {
  const sent = endpoint.enabled_events;
  return sent.includes("*")
    ? []
    : WEBHOOK_EVENTS.filter((event) => !sent.includes(event));
}

function wrongVersion(endpoint: Stripe.WebhookEndpoint): string {
  return `The webhook endpoint ${endpoint.id} uses API version ${endpoint.api_version ?? "of the account"}, not ${STRIPE_API_VERSION}. Stripe can't change that, so delete it and make it again.`;
}

async function portalInUse(
  stripe: Stripe,
  setup: StripeSetup,
): Promise<Stripe.BillingPortal.Configuration | null> {
  if (setup.portalConfiguration) {
    try {
      return await stripe.billingPortal.configurations.retrieve(
        setup.portalConfiguration,
      );
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
  const defaults = await stripe.billingPortal.configurations.list({
    is_default: true,
    limit: 1,
  });
  return defaults.data[0] ?? null;
}

function portalFaults(portal: Stripe.BillingPortal.Configuration): string[] {
  const { features } = portal;
  const faults: string[] = [];
  if (!portal.active) faults.push("is turned off");
  if (!features.payment_method_update.enabled) {
    faults.push("doesn't let customers change their card");
  }
  if (!features.invoice_history.enabled) {
    faults.push("doesn't show invoices");
  }
  if (!features.subscription_cancel.enabled) {
    faults.push("doesn't let customers cancel");
  } else if (features.subscription_cancel.mode !== "at_period_end") {
    faults.push("cancels at once instead of at the end of the period");
  }
  if (features.subscription_update.enabled) {
    faults.push("lets customers change plans or quantities, which Loreum does");
  }
  return faults;
}
