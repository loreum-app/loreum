import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Put,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  ApiCookieAuth,
  ApiExcludeEndpoint,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { SkipThrottle, Throttle } from "@nestjs/throttler";
import type { PaidPlan, PlanChange } from "@loreum/types";
import type { Request } from "express";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import {
  BillingService,
  MAX_STORAGE_ADDON_BLOCKS,
  MAX_TEAM_SEATS,
} from "./billing.service";
import type { CheckoutPlan } from "./checkout-sessions";
import { PlanLimitsService } from "./plan-limits.service";
import type { BillingInterval } from "./stripe-subscription";
import { normalizeReturnTo } from "../common/utils/return-to";
import { AppConfig } from "../config/app.config";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";

/**
 * A change to a paid plan, and the plan the page showed when the owner chose
 * it, so it isn't charged at a price they didn't see.
 */
class PlanChangeDto {
  @IsIn(["seats", "storage", "team", "pro", "interval"])
  change!: PlanChange["change"];

  /** Team seats, the owner's included. */
  @ValidateIf(({ change }: PlanChangeDto) => ["seats", "team"].includes(change))
  @IsInt()
  @Min(1)
  @Max(MAX_TEAM_SEATS)
  seats!: number;

  @ValidateIf(({ change }: PlanChangeDto) => change === "storage")
  @IsInt()
  @Min(0)
  @Max(MAX_STORAGE_ADDON_BLOCKS)
  blocks!: number;

  @ValidateIf(({ change }: PlanChangeDto) => change === "interval")
  @IsIn(["month", "year"])
  interval!: BillingInterval;

  @IsIn(["PRO", "TEAM"])
  currentPlan!: "PRO" | "TEAM";

  @IsIn(["month", "year"])
  currentInterval!: BillingInterval;

  @IsInt()
  @Min(1)
  currentSeats!: number;

  @IsInt()
  @Min(0)
  currentBlocks!: number;
}

/** With the price the preview gave, which is the one the owner agreed to. */
class AgreedPlanChangeDto extends PlanChangeDto {
  @IsInt()
  prorationDate!: number;

  @IsInt()
  @Min(0)
  dueNow!: number;

  @IsInt()
  @Min(0)
  credit!: number;
}

class CheckoutDto {
  @IsIn(["month", "year"])
  interval!: BillingInterval;

  /** Pro when left out. */
  @IsOptional()
  @IsIn(["PRO", "TEAM"])
  plan?: "PRO" | "TEAM";

  /** Required for Team, and refused for Pro, which has one seat. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_TEAM_SEATS)
  seats?: number;

  /**
   * The page on this site to come back to after checkout, such as the
   * new-world page the account was on. Without it the account page.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  returnTo?: string;

  /**
   * The caller can show the payment form in its own page. Otherwise the
   * answer is the address of Stripe's page.
   */
  @IsOptional()
  @IsBoolean()
  embedded?: boolean;

  /** With `embedded`: ends the same purchase's checkout on Stripe's page. */
  @IsOptional()
  @IsBoolean()
  replace?: boolean;
}

class ConfirmCheckoutDto {
  @MaxLength(255)
  @Matches(/^cs_(test|live)_[A-Za-z0-9]+$/)
  sessionId!: string;
}

class KeptWorldDto {
  @IsString()
  projectId!: string;
}

@ApiTags("Billing")
@Controller("billing")
export class BillingController {
  constructor(
    private billing: BillingService,
    private planLimits: PlanLimitsService,
    private config: AppConfig,
  ) {}

  @Get("me")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({
    summary:
      "Current user's plan, features, limits, subscription, and over-limit notice",
  })
  me(@User() user: AuthUser) {
    return this.billing.summary(user.id);
  }

  @Get("availability")
  @ApiOperation({ summary: "Which plans can be bought on this server" })
  availability() {
    return this.billing.availability();
  }

  @Post("checkout")
  @Throttle(THROTTLE_TIERS.billing)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Start a Stripe Checkout for Pro or Team" })
  checkout(@User() user: AuthUser, @Body() dto: CheckoutDto) {
    let returnTo: string | undefined;
    if (dto.returnTo !== undefined) {
      returnTo =
        normalizeReturnTo(dto.returnTo, this.config.webUrl) ?? undefined;
      if (!returnTo) {
        throw new BadRequestException("returnTo must be a path on this site.");
      }
    }
    return this.billing.startCheckout(
      user.id,
      { plan: checkoutPlan(dto), interval: dto.interval, returnTo },
      { page: dto.embedded ? "embedded" : "hosted", replace: dto.replace },
    );
  }

  @Post("checkout/confirm")
  @HttpCode(200)
  @Throttle(THROTTLE_TIERS.checkoutConfirm)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({
    summary: "What became of a checkout, whose plan is saved once it is paid",
  })
  confirmCheckout(@User() user: AuthUser, @Body() dto: ConfirmCheckoutDto) {
    return this.billing.confirmCheckout(user.id, dto.sessionId);
  }

  @Post("portal")
  @Throttle(THROTTLE_TIERS.billing)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Open the Stripe customer portal" })
  portal(@User() user: AuthUser) {
    return this.billing.openPortal(user.id);
  }

  @Post("payment")
  @Throttle(THROTTLE_TIERS.billing)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({
    summary: "Open Stripe's page for a payment the account still owes",
  })
  payment(@User() user: AuthUser) {
    return this.billing.openPayment(user.id);
  }

  @Post("change/preview")
  @HttpCode(200)
  @Throttle(THROTTLE_TIERS.billingPreview)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "What a change to a paid plan costs now" })
  previewChange(@User() user: AuthUser, @Body() dto: PlanChangeDto) {
    return this.billing.previewChange(user.id, planChange(dto), shownPlan(dto));
  }

  @Put("change")
  @Throttle(THROTTLE_TIERS.billing)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({
    summary:
      "Change a paid plan: its seats, storage, or billing period, or the plan itself",
  })
  changePlan(@User() user: AuthUser, @Body() dto: AgreedPlanChangeDto) {
    return this.billing.changePlan(user.id, planChange(dto), shownPlan(dto), {
      prorationDate: dto.prorationDate,
      dueNow: dto.dueNow,
      credit: dto.credit,
    });
  }

  @Put("kept-world")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({
    summary: "Choose the world that stays editable while over the plan limit",
  })
  async keptWorld(@User() user: AuthUser, @Body() dto: KeptWorldDto) {
    await this.planLimits.keepWorld(user.id, dto.projectId);
    return this.billing.summary(user.id);
  }

  /**
   * Stripe's events; authenticated by their signature (see
   * stripeWebhookBody). Not rate limited: Stripe sends bursts from shared
   * addresses (a refund or a cancellation sends several events at once), and
   * a refused delivery would only be retried later. A request without a
   * valid signature is refused before it does any work.
   */
  @Post("webhook")
  @SkipThrottle({ short: true, medium: true, long: true })
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async webhook(
    @Req() req: Request,
    @Headers("stripe-signature") signature: string | undefined,
  ) {
    const body: unknown = req.body;
    await this.billing.handleWebhook(
      Buffer.isBuffer(body) ? body : Buffer.alloc(0),
      signature,
    );
    return { received: true };
  }
}

function shownPlan(dto: PlanChangeDto): PaidPlan {
  return {
    plan: dto.currentPlan,
    interval: dto.currentInterval,
    seats: dto.currentSeats,
    blocks: dto.currentBlocks,
  };
}

function planChange(dto: PlanChangeDto): PlanChange {
  switch (dto.change) {
    case "seats":
    case "team":
      return { change: dto.change, seats: dto.seats };
    case "storage":
      return { change: dto.change, blocks: dto.blocks };
    case "interval":
      return { change: dto.change, interval: dto.interval };
    case "pro":
      return { change: dto.change };
  }
}

function checkoutPlan({ plan = "PRO", seats }: CheckoutDto): CheckoutPlan {
  if (plan === "PRO") {
    if (seats !== undefined) {
      throw new BadRequestException("Only the Team plan has seats to choose.");
    }
    return { plan };
  }
  if (seats === undefined) {
    throw new BadRequestException("Choose how many seats the Team plan has.");
  }
  return { plan, seats };
}
