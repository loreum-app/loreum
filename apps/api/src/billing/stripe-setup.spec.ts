import { beforeEach, describe, expect, it } from "vitest";
import Stripe from "stripe";
import {
  applyStripe,
  checkStripe,
  keyProblems,
  type StripeSetup,
  type WebhookSecretFile,
} from "./stripe-setup";
import { STRIPE_API_VERSION, WEBHOOK_EVENTS } from "./stripe-subscription";

const WEBHOOK_URL = "https://api.example.com/v1/billing/webhook";

/** A Stripe account in memory, with only what the setup reads and makes. */
class FakeStripe {
  account = {
    details_submitted: true,
    charges_enabled: true,
    payouts_enabled: true,
  };
  products = new Map<string, Record<string, unknown>>();
  prices = new Map<string, Record<string, unknown>>();
  endpoints: Record<string, unknown>[] = [];
  portals: Record<string, unknown>[] = [];
  tax: Record<string, unknown> = {
    status: "active",
    status_details: { active: {} },
  };
  registrations: unknown[] = [{ id: "taxreg_1" }];
  paymentMethods: Record<string, unknown>[] = [
    {
      id: "pmc_default",
      name: "Default",
      is_default: true,
      application: null,
      card: { display_preference: { value: "on" } },
      link: { display_preference: { value: "on" } },
      apple_pay: { display_preference: { value: "on" } },
      klarna: { display_preference: { value: "off" } },
    },
  ];
  writes: string[] = [];
  forbidden = new Set<string>();

  get client(): Stripe {
    const write = (name: string) => {
      this.allow(name);
      this.writes.push(name);
    };
    const get = (from: Map<string, Record<string, unknown>>, id: string) => {
      const found = from.get(id);
      if (found) return Promise.resolve(found);
      return Promise.reject(
        new Stripe.errors.StripeInvalidRequestError({
          code: "resource_missing",
        } as never),
      );
    };
    const fake = {
      accounts: { retrieveCurrent: async () => this.account },
      customers: { list: this.list("customers", () => []) },
      checkout: { sessions: { list: this.list("sessions", () => []) } },
      subscriptions: { list: this.list("subscriptions", () => []) },
      invoices: { list: this.list("invoices", () => []) },
      invoicePayments: { list: this.list("invoicePayments", () => []) },
      refunds: { list: this.list("refunds", () => []) },
      products: {
        retrieve: async (id: string) => get(this.products, id),
        create: async (params: Record<string, unknown>) => {
          write("products.create");
          const product = { active: true, ...params };
          this.products.set(params.id as string, product);
          return product;
        },
        update: async (id: string, params: Record<string, unknown>) => {
          write("products.update");
          Object.assign(this.products.get(id)!, params);
        },
      },
      prices: {
        retrieve: async (id: string) => get(this.prices, id),
        list: this.list("prices", (params) =>
          [...this.prices.values()].filter((price) =>
            (params?.lookup_keys as string[] | undefined)?.includes(
              price.lookup_key as string,
            ),
          ),
        ),
        create: async (params: Record<string, unknown>) => {
          write("prices.create");
          return this.addPrice(
            `price_new_${this.prices.size + 1}`,
            params as never,
          );
        },
      },
      tax: {
        settings: { retrieve: async () => this.tax },
        registrations: {
          list: this.list("registrations", () => this.registrations),
        },
      },
      paymentMethodConfigurations: {
        list: this.list("paymentMethods", () => this.paymentMethods),
      },
      webhookEndpoints: {
        list: this.list("endpoints", () => this.endpoints),
        create: async (params: Record<string, unknown>) => {
          write("webhookEndpoints.create");
          const endpoint = { id: "we_new", status: "enabled", ...params };
          this.endpoints.push(endpoint);
          return { ...endpoint, secret: "whsec_new" };
        },
        update: async (
          id: string,
          { disabled, ...params }: Record<string, unknown>,
        ) => {
          write("webhookEndpoints.update");
          Object.assign(
            this.endpoints.find((e) => e.id === id)!,
            params,
            {
              status: disabled ? "disabled" : "enabled",
            },
          );
        },
      },
      billingPortal: {
        configurations: {
          list: this.list("portals", (params) =>
            this.portals.filter(
              (portal) => !params?.is_default || portal.is_default,
            ),
          ),
          retrieve: async (id: string) =>
            get(new Map(this.portals.map((p) => [p.id as string, p])), id),
          create: async (params: Record<string, unknown>) => {
            write("portal.create");
            const portal = structuredClone({
              id: "bpc_new",
              active: true,
              is_default: false,
              ...params,
            });
            this.portals.push(portal);
            return portal;
          },
        },
      },
    };
    return fake as unknown as Stripe;
  }

  addPrice(
    id: string,
    params: {
      product: string;
      unit_amount: number;
      recurring: { interval: string };
      [name: string]: unknown;
    },
  ) {
    const price = {
      id,
      livemode: false,
      active: true,
      currency: "usd",
      billing_scheme: "per_unit",
      transform_quantity: null,
      tax_behavior: "exclusive",
      ...params,
      recurring: {
        interval_count: 1,
        usage_type: "licensed",
        ...params.recurring,
      },
    };
    this.prices.set(id, price);
    return price;
  }

  private allow(name: string) {
    if (this.forbidden.has(name)) {
      throw new Stripe.errors.StripePermissionError({
        message: "The key rk_test_secret has no access",
      } as never);
    }
  }

  /** A Stripe list: awaited it is one page, and looped over it is all. */
  private list(
    name: string,
    items: (params?: Record<string, unknown>) => unknown[],
  ) {
    return (params?: Record<string, unknown>) => {
      const page = async () => {
        this.allow(name);
        return { data: items(params) };
      };
      return {
        then: (resolve: never, reject: never) => page().then(resolve, reject),
        async *[Symbol.asyncIterator]() {
          yield* (await page()).data;
        },
      };
    };
  }
}

let fake: FakeStripe;
let saved: string[];
const secretFile: WebhookSecretFile = {
  open: async () => void saved.push("opened"),
  save: async (secret) => void saved.push(secret),
  discard: async () => void saved.push("discarded"),
};
const empty: StripeSetup = {
  livemode: false,
  webhookUrl: WEBHOOK_URL,
  prices: {},
  portalConfiguration: null,
};

beforeEach(() => {
  fake = new FakeStripe();
  saved = [];
});

/** The setup whose settings are the ones applyStripe printed. */
async function applied(): Promise<StripeSetup> {
  const { env } = await applyStripe(fake.client, empty, secretFile);
  return {
    ...empty,
    prices: env,
    portalConfiguration: env.STRIPE_PORTAL_CONFIGURATION ?? null,
  };
}

describe("Stripe setup", () => {
  it("makes everything in an empty account, after which the check finds nothing", async () => {
    const setup = await applied();

    expect(
      [...fake.prices.values()].map((price) => [
        price.product,
        (price.recurring as { interval: string }).interval,
        price.unit_amount,
      ]),
    ).toEqual([
      ["loreum_pro", "month", 800],
      ["loreum_pro", "year", 8000],
      ["loreum_storage", "month", 200],
      ["loreum_storage", "year", 2000],
      ["loreum_team", "month", 1200],
      ["loreum_team", "year", 12000],
    ]);
    expect(saved).toEqual(["opened", "whsec_new"]);
    expect(await checkStripe(fake.client, setup)).toEqual([]);
  });

  it("makes nothing twice, even when the printed settings weren't saved", async () => {
    await applied();
    fake.writes = [];

    const again = await applyStripe(fake.client, empty, null);

    expect(fake.writes).toEqual([]);
    expect(again.changes).toEqual([]);
    expect(again.env.STRIPE_PRICE_PRO_MONTHLY).toBe("price_new_1");
  });

  it("finds prices made earlier by their lookup keys", async () => {
    fake.products.set("prod_pro", {
      id: "prod_pro",
      name: "Loreum Pro",
      active: true,
      tax_code: "txcd_10103000",
    });
    fake.addPrice("price_earlier", {
      product: "prod_pro",
      unit_amount: 800,
      recurring: { interval: "month" },
      lookup_key: "pro_monthly",
    });

    const { env } = await applyStripe(fake.client, empty, secretFile);

    expect(env.STRIPE_PRICE_PRO_MONTHLY).toBe("price_earlier");
  });

  it("keeps the configured prices and adds the missing ones to their product", async () => {
    fake.products.set("prod_pro", {
      id: "prod_pro",
      name: "Loreum Pro",
      active: true,
      tax_code: "txcd_10103001",
    });
    fake.addPrice("price_by_hand", {
      product: "prod_pro",
      unit_amount: 800,
      recurring: { interval: "month" },
    });

    const { env } = await applyStripe(
      fake.client,
      { ...empty, prices: { STRIPE_PRICE_PRO_MONTHLY: "price_by_hand" } },
      secretFile,
    );

    expect(env.STRIPE_PRICE_PRO_MONTHLY).toBe("price_by_hand");
    expect(fake.prices.get(env.STRIPE_PRICE_PRO_YEARLY!)!.product).toBe(
      "prod_pro",
    );
    expect(fake.products.has("loreum_pro")).toBe(false);
  });

  it("names the payment methods to turn off in the settings the portal and the account use", async () => {
    const setup = await applied();
    const on = { display_preference: { value: "on" } };
    Object.assign(fake.paymentMethods[0]!, { klarna: on, pix: on });
    fake.paymentMethods.push(
      { id: "pmc_portal", name: "Portal", is_default: false, blik: on },
      { id: "pmc_unused", name: "Unused", is_default: false, blik: on },
    );
    (
      fake.portals[0]!.features as { payment_method_update: object }
    ).payment_method_update = {
      enabled: true,
      payment_method_configuration: "pmc_portal",
    };

    expect(await checkStripe(fake.client, setup)).toEqual([
      'The payment method settings "Default" offer klarna, pix. Turn off all but cards and Link.',
      'The payment method settings "Portal" offer blik. Turn off all but cards and Link.',
    ]);
  });

  it("names every problem without changing anything", async () => {
    const setup = await applied();
    fake.writes = [];
    fake.account.charges_enabled = false;
    fake.prices.get("price_new_1")!.unit_amount = 900;
    fake.prices.delete("price_new_2");
    fake.products.get("loreum_storage")!.tax_code = null;
    fake.tax = {
      status: "pending",
      status_details: { pending: { missing_fields: ["head_office"] } },
    };
    fake.registrations = [];
    Object.assign(fake.endpoints[0]!, {
      status: "disabled",
      api_version: "2025-01-01.old",
      enabled_events: WEBHOOK_EVENTS.slice(1),
    });
    (
      fake.portals[0]!.features as {
        subscription_update: { enabled: boolean };
      }
    ).subscription_update = { enabled: true };

    expect(await checkStripe(fake.client, setup)).toEqual([
      "The Stripe account can't take real payments yet.",
      "STRIPE_PRICE_PRO_MONTHLY charges $9.00, not $8.00.",
      "STRIPE_PRICE_PRO_YEARLY names a price that isn't in this Stripe account's test mode.",
      'The product "Extra storage" doesn\'t have the tax code for software as a service.',
      "Stripe Tax isn't ready; it still needs head_office. Checkout fails until it is.",
      "Stripe Tax has no active registration, so no customer is charged tax.",
      "The webhook endpoint we_new is turned off.",
      `The webhook endpoint we_new uses API version 2025-01-01.old, not ${STRIPE_API_VERSION}. Stripe can't change that, so delete it and make it again.`,
      `The webhook endpoint we_new doesn't send ${WEBHOOK_EVENTS[0]}.`,
      "The customer portal lets customers change plans or quantities, which Loreum does.",
    ]);
    expect(fake.writes).toEqual([]);
  });

  it("adds missing events to the webhook endpoint and turns it on, keeping its secret", async () => {
    await applied();
    Object.assign(fake.endpoints[0]!, {
      status: "disabled",
      enabled_events: ["invoice.paid"],
    });

    const { changes } = await applyStripe(fake.client, empty, null);

    expect(changes).toEqual(["Updated the webhook endpoint."]);
    expect(fake.endpoints).toMatchObject([
      { id: "we_new", status: "enabled", enabled_events: WEBHOOK_EVENTS },
    ]);
  });

  it("makes no webhook endpoint without a place for its secret", async () => {
    await expect(applyStripe(fake.client, empty, null)).rejects.toThrow(
      "--webhook-secret-file",
    );
    expect(fake.endpoints).toEqual([]);
  });

  it("removes the empty secret file when Stripe refuses the webhook endpoint", async () => {
    fake.forbidden.add("webhookEndpoints.create");

    await expect(applyStripe(fake.client, empty, secretFile)).rejects.toThrow();

    expect(saved).toEqual(["opened", "discarded"]);
  });

  it("checks the rest when the key can't read one part", async () => {
    const setup = await applied();
    fake.forbidden.add("endpoints");
    fake.registrations = [];

    expect(await checkStripe(fake.client, setup)).toEqual([
      "Stripe Tax has no active registration, so no customer is charged tax.",
      "The key can't read webhook endpoints, so that wasn't checked.",
    ]);
  });

  it("names what the API's key has no access to", async () => {
    fake.forbidden.add("invoices");

    expect(await keyProblems(fake.client)).toEqual([
      "STRIPE_SECRET_KEY has no access to Invoices.",
    ]);
  });
});
