import { describe, expect, it, vi } from "vitest";
import Stripe from "stripe";
import type { AppConfig, StripeSettings } from "../config/app.config";
import type { OperatorAlerts } from "../observability/operator-alerts";
import { StripePrices } from "./stripe-prices";

const settings: StripeSettings = {
  secretKey: "rk_live_x",
  publishableKey: null,
  webhookSecret: "whsec_x",
  proMonthlyPrice: "price_pro_month",
  proYearlyPrice: "price_pro_year",
  storageAddonMonthlyPrice: "price_storage_month",
  storageAddonYearlyPrice: "price_storage_year",
  team: { monthlyPrice: "price_team_month", yearlyPrice: "price_team_year" },
  livemode: true,
  portalConfiguration: null,
};

function price(
  unit_amount: number,
  interval: "month" | "year",
  other: Partial<Stripe.Price> = {},
): Stripe.Price {
  return {
    object: "price",
    active: true,
    livemode: true,
    currency: "usd",
    unit_amount,
    billing_scheme: "per_unit",
    transform_quantity: null,
    tax_behavior: "exclusive",
    recurring: { interval, interval_count: 1, usage_type: "licensed" },
    ...other,
  } as Stripe.Price;
}

/** The prices as the pricing page shows them. */
const RIGHT: Record<string, Stripe.Price> = {
  price_pro_month: price(800, "month"),
  price_pro_year: price(8_000, "year"),
  price_storage_month: price(200, "month"),
  price_storage_year: price(2_000, "year"),
  price_team_month: price(1_200, "month"),
  price_team_year: price(12_000, "year"),
};

function pricesOf(
  inStripe: Record<string, Stripe.Price>,
  configured: StripeSettings = settings,
) {
  const raise = vi.fn();
  const stripe = {
    prices: {
      retrieve: async (id: string) => {
        const found = inStripe[id];
        if (found) return found;
        throw new Stripe.errors.StripeInvalidRequestError({
          type: "invalid_request_error",
          code: "resource_missing",
          message: `No such price: ${id}`,
        });
      },
    },
  } as unknown as Stripe;
  return {
    raise,
    stripe,
    prices: new StripePrices(
      { stripe: configured } as AppConfig,
      { raise } as unknown as OperatorAlerts,
      stripe,
    ),
  };
}

describe("StripePrices", () => {
  it("lets billing start when every price is what the site shows", async () => {
    await expect(
      pricesOf(RIGHT).prices.assertReadyToStart(),
    ).resolves.toBeUndefined();
  });

  it.each([
    [
      "another amount",
      price(900, "month"),
      "STRIPE_PRICE_PRO_MONTHLY charges $9.00, not $8.00.",
    ],
    [
      "another currency",
      price(800, "month", { currency: "eur" }),
      "STRIPE_PRICE_PRO_MONTHLY is in EUR, not USD.",
    ],
    [
      "another billing period",
      price(800, "year"),
      "STRIPE_PRICE_PRO_MONTHLY isn't billed every month.",
    ],
    [
      "tax included",
      price(800, "month", { tax_behavior: "inclusive" }),
      "STRIPE_PRICE_PRO_MONTHLY doesn't have its tax behavior set to exclusive.",
    ],
    [
      "test mode",
      price(800, "month", { livemode: false }),
      "STRIPE_PRICE_PRO_MONTHLY is a test-mode price, and the key is a live one.",
    ],
    [
      "no longer active",
      price(800, "month", { active: false }),
      "STRIPE_PRICE_PRO_MONTHLY is archived.",
    ],
  ])(
    "doesn't let billing start with a price that has %s",
    async (_name, wrong, problem) => {
      const { prices } = pricesOf({ ...RIGHT, price_pro_month: wrong });

      await expect(prices.assertReadyToStart()).rejects.toThrow(
        `Billing can't start. ${problem}`,
      );
    },
  );

  it("doesn't let billing start with a price from another account or used twice", async () => {
    const { prices } = pricesOf(RIGHT, {
      ...settings,
      proYearlyPrice: "price_elsewhere",
      team: {
        monthlyPrice: "price_team_month",
        yearlyPrice: "price_team_month",
      },
    });

    await expect(prices.assertReadyToStart()).rejects.toThrow(
      "Billing can't start. STRIPE_PRICE_PRO_YEARLY names a price that isn't in this Stripe account's live mode. STRIPE_PRICE_TEAM_YEARLY is the same price as STRIPE_PRICE_TEAM_MONTHLY. STRIPE_PRICE_TEAM_YEARLY charges $12.00, not $120.00. STRIPE_PRICE_TEAM_YEARLY isn't billed every year.",
    );
  });

  it("doesn't let billing start when Stripe can't be asked", async () => {
    const { prices, stripe } = pricesOf(RIGHT);
    vi.spyOn(stripe.prices, "retrieve").mockRejectedValue(
      new Stripe.errors.StripeConnectionError({
        type: "api_error",
        message: "no answer",
      }),
    );

    await expect(prices.assertReadyToStart()).rejects.toThrow(
      "Billing can't start, because the prices couldn't be read from Stripe",
    );
  });

  it("alerts the operators to a wrong price once billing has started, without stopping", async () => {
    const { prices, raise } = pricesOf({
      ...RIGHT,
      price_team_month: price(1_500, "month"),
    });

    await prices.alertIfWrong();

    expect(raise).toHaveBeenCalledExactlyOnceWith(
      "Stripe prices are wrong",
      "Loreum is selling plans at prices that don't match the site. STRIPE_PRICE_TEAM_MONTHLY charges $15.00, not $12.00.",
    );
  });
});
