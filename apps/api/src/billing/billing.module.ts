import { Global, Module } from "@nestjs/common";
import Stripe from "stripe";
import { AppConfig } from "../config/app.config";
import { Clock } from "../common/clock";
import { EntitlementsService } from "./entitlements.service";
import { BillingController } from "./billing.controller";
import { BillingService } from "./billing.service";
import { ComplimentaryPlansController } from "./complimentary-plans.controller";
import { ComplimentaryPlansService } from "./complimentary-plans.service";
import { PlanLimitsService } from "./plan-limits.service";
import { STRIPE_API_VERSION, STRIPE_CLIENT } from "./stripe-subscription";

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
    Clock,
    {
      provide: STRIPE_CLIENT,
      inject: [AppConfig],
      useFactory: (config: AppConfig): Stripe | null => {
        const settings = config.stripe;
        return settings
          ? new Stripe(settings.secretKey, {
              apiVersion: STRIPE_API_VERSION,
              maxNetworkRetries: 2,
              timeout: 20_000,
            })
          : null;
      },
    },
  ],
  exports: [
    EntitlementsService,
    PlanLimitsService,
    ComplimentaryPlansService,
    Clock,
  ],
})
export class BillingModule {}
