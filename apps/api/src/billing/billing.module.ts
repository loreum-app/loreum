import { Global, Module } from "@nestjs/common";
import Stripe from "stripe";
import { AppConfig } from "../config/app.config";
import { Clock } from "../common/clock";
import { EntitlementsService } from "./entitlements.service";
import { BillingController } from "./billing.controller";
import { BillingService } from "./billing.service";
import { ComplimentaryPlansController } from "./complimentary-plans.controller";
import { ComplimentaryPlansService } from "./complimentary-plans.service";
import { FirstVatSales } from "./first-vat-sales";
import { HistoryNotices } from "./history-notices";
import { PlanLimitsService } from "./plan-limits.service";
import { StripePrices } from "./stripe-prices";
import { SubscriptionReconciler } from "./subscription-reconciler";
import { STRIPE_CLIENT } from "./stripe-subscription";
import { stripeClient } from "./stripe-transactions";

/**
 * Plans, entitlements, Stripe billing, and complimentary plans. Global so any service can gate on
 * a feature or check that a world is writable.
 */
@Global()
@Module({
  controllers: [BillingController, ComplimentaryPlansController],
  providers: [
    EntitlementsService,
    BillingService,
    PlanLimitsService,
    ComplimentaryPlansService,
    StripePrices,
    FirstVatSales,
    HistoryNotices,
    SubscriptionReconciler,
    Clock,
    {
      provide: STRIPE_CLIENT,
      inject: [AppConfig],
      useFactory: (config: AppConfig): Stripe | null => {
        const settings = config.stripe;
        return settings
          ? stripeClient(settings.secretKey, Stripe.createNodeHttpClient())
          : null;
      },
    },
  ],
  exports: [
    EntitlementsService,
    PlanLimitsService,
    ComplimentaryPlansService,
    SubscriptionReconciler,
    Clock,
  ],
})
export class BillingModule {}
