import { Inject, Injectable, Logger } from "@nestjs/common";
import Stripe from "stripe";
import { AppConfig, type StripeSettings } from "../config/app.config";
import { OperatorAlerts } from "../observability/operator-alerts";
import { type BillingInterval, STRIPE_CLIENT } from "./stripe-subscription";

/** A price Loreum sells, as the pricing page shows it and Stripe must charge it. */
export interface SoldPrice {
  /** The environment variable that holds the price's id. */
  env: string;
  product: "pro" | "storage" | "team";
  interval: BillingInterval;
  /** In US cents, before tax, for one plan, storage block, or seat. */
  amount: number;
  id: (settings: StripeSettings) => string | null;
}

/** Keep these in step with the web app's lib/plans.ts. */
export const SOLD_PRICES: SoldPrice[] = [
  {
    env: "STRIPE_PRICE_PRO_MONTHLY",
    product: "pro",
    interval: "month",
    amount: 800,
    id: (settings) => settings.proMonthlyPrice,
  },
  {
    env: "STRIPE_PRICE_PRO_YEARLY",
    product: "pro",
    interval: "year",
    amount: 8_000,
    id: (settings) => settings.proYearlyPrice,
  },
  {
    env: "STRIPE_PRICE_STORAGE_ADDON",
    product: "storage",
    interval: "month",
    amount: 200,
    id: (settings) => settings.storageAddonMonthlyPrice,
  },
  {
    env: "STRIPE_PRICE_STORAGE_ADDON_YEARLY",
    product: "storage",
    interval: "year",
    amount: 2_000,
    id: (settings) => settings.storageAddonYearlyPrice,
  },
  {
    env: "STRIPE_PRICE_TEAM_MONTHLY",
    product: "team",
    interval: "month",
    amount: 1_200,
    id: (settings) => settings.team?.monthlyPrice ?? null,
  },
  {
    env: "STRIPE_PRICE_TEAM_YEARLY",
    product: "team",
    interval: "year",
    amount: 12_000,
    id: (settings) => settings.team?.yearlyPrice ?? null,
  },
];

/** What is wrong with a price in Stripe, in words that follow its name. */
export function priceFaults(
  price: Stripe.Price,
  sold: Pick<SoldPrice, "amount" | "interval">,
  livemode: boolean,
): string[] {
  const faults: string[] = [];
  if (price.livemode !== livemode) {
    faults.push(
      `is a ${price.livemode ? "live" : "test"}-mode price, and the key is a ${livemode ? "live" : "test"} one`,
    );
  }
  if (!price.active) faults.push("is archived");
  if (price.currency !== "usd") {
    faults.push(`is in ${price.currency.toUpperCase()}, not USD`);
  }
  if (price.unit_amount !== sold.amount) {
    faults.push(
      `charges ${price.unit_amount === null ? "no fixed amount" : dollars(price.unit_amount)}, not ${dollars(sold.amount)}`,
    );
  }
  const every = price.recurring;
  if (every?.interval !== sold.interval || every.interval_count !== 1) {
    faults.push(`isn't billed every ${sold.interval}`);
  }
  if (
    price.billing_scheme !== "per_unit" ||
    price.transform_quantity !== null ||
    (every && every.usage_type !== "licensed")
  ) {
    faults.push("isn't a plain price per unit");
  }
  if (price.tax_behavior !== "exclusive") {
    faults.push("doesn't have its tax behavior set to exclusive");
  }
  return faults;
}

/** Cents as "$8.00". */
export function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** What is wrong with the configured prices; empty when nothing is. */
export async function priceProblems(
  stripe: Stripe,
  settings: StripeSettings,
): Promise<string[]> {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const sold of SOLD_PRICES) {
    const id = sold.id(settings);
    if (id === null) continue;
    const other = seen.get(id);
    if (other) problems.push(`${sold.env} is the same price as ${other}.`);
    seen.set(id, sold.env);
    let price: Stripe.Price;
    try {
      price = await stripe.prices.retrieve(id);
    } catch (error) {
      if (!isMissing(error)) throw error;
      problems.push(
        `${sold.env} names a price that isn't in this Stripe account's ${settings.livemode ? "live" : "test"} mode.`,
      );
      continue;
    }
    for (const fault of priceFaults(price, sold, settings.livemode)) {
      problems.push(`${sold.env} ${fault}.`);
    }
  }
  return problems;
}

/** Whether Stripe answered that the object doesn't exist. */
export function isMissing(error: unknown): boolean {
  return (
    error instanceof Stripe.errors.StripeError &&
    error.code === "resource_missing"
  );
}

/**
 * Compares the configured prices with what the site says they cost, when the
 * API starts with billing on.
 *
 * Before billing starts for the first time, a wrong price or an unreachable
 * Stripe stops the API: that start can't be taken back. On later starts the
 * comparison runs in the background and alerts the operators, so accounts
 * that pay aren't cut off by an outage at Stripe.
 */
@Injectable()
export class StripePrices {
  private readonly logger = new Logger(StripePrices.name);

  constructor(
    private config: AppConfig,
    private alerts: OperatorAlerts,
    @Inject(STRIPE_CLIENT) private stripe: Stripe | null,
  ) {}

  async assertReadyToStart(): Promise<void> {
    let problems: string[];
    try {
      problems = await this.problems();
    } catch (error) {
      throw new Error(
        `Billing can't start, because the prices couldn't be read from Stripe (${describe(error)}). The key needs read access to Prices.`,
      );
    }
    if (problems.length > 0) {
      throw new Error(`Billing can't start. ${problems.join(" ")}`);
    }
  }

  /** Never throws. */
  async alertIfWrong(): Promise<void> {
    try {
      const problems = await this.problems();
      if (problems.length > 0) {
        this.alerts.raise(
          "Stripe prices are wrong",
          `Loreum is selling plans at prices that don't match the site. ${problems.join(" ")}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Couldn't compare the prices with Stripe: ${describe(error)}`,
      );
    }
  }

  private async problems(): Promise<string[]> {
    const settings = this.config.stripe;
    if (!settings || !this.stripe) return ["Stripe isn't set up."];
    return priceProblems(this.stripe, settings);
  }
}

/** An error without Stripe's message, which can repeat part of the key. */
export function describe(error: unknown): string {
  return error instanceof Stripe.errors.StripeError
    ? (error.code ?? error.type)
    : error instanceof Error
      ? error.message
      : "unknown error";
}
