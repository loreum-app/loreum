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
import { SkipThrottle } from "@nestjs/throttler";
import type { Request } from "express";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import {
  BillingService,
  type CheckoutPlan,
  type ShownPlan,
  MAX_STORAGE_ADDON_BLOCKS,
  MAX_TEAM_SEATS,
} from "./billing.service";
import { PlanLimitsService } from "./plan-limits.service";
import type { BillingInterval } from "./stripe-subscription";
import { normalizeReturnTo } from "../common/utils/return-to";
import { AppConfig } from "../config/app.config";

/** A billing interval, for checkout and for switching. */
class IntervalDto {
  @IsIn(["month", "year"])
  interval!: BillingInterval;
}

/**
 * The plan and billing period the page showed when the owner chose a change,
 * so it isn't charged at a price they didn't see.
 */
class ShownPlanDto {
  @IsIn(["PRO", "TEAM"])
  currentPlan!: "PRO" | "TEAM";

  @IsIn(["month", "year"])
  currentInterval!: BillingInterval;
}

/** A number of Team seats, the owner's included. */
class SeatsDto extends ShownPlanDto {
  @IsInt()
  @Min(1)
  @Max(MAX_TEAM_SEATS)
  seats!: number;
}

class ChangeSeatsDto extends SeatsDto {
  /** The seats the page showed when the owner chose the new number. */
  @IsInt()
  @Min(1)
  currentSeats!: number;
}

class CheckoutDto extends IntervalDto {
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
}

class StorageAddonDto extends ShownPlanDto {
  @IsInt()
  @Min(0)
  @Max(MAX_STORAGE_ADDON_BLOCKS)
  blocks!: number;

  /** The blocks the page showed when the owner chose the new number. */
  @IsInt()
  @Min(0)
  currentBlocks!: number;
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
      dto.interval,
      checkoutPlan(dto),
      returnTo,
    );
  }

  @Post("portal")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Open the Stripe customer portal" })
  portal(@User() user: AuthUser) {
    return this.billing.openPortal(user.id);
  }

  @Put("storage-addon")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Set the number of 10 GB storage add-on blocks" })
  storageAddon(@User() user: AuthUser, @Body() dto: StorageAddonDto) {
    return this.billing.setStorageAddon(user.id, dto.blocks, {
      ...shownPlan(dto),
      blocks: dto.currentBlocks,
    });
  }

  @Put("seats")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Set the number of Team seats" })
  seats(@User() user: AuthUser, @Body() dto: ChangeSeatsDto) {
    return this.billing.setSeats(user.id, dto.seats, {
      ...shownPlan(dto),
      seats: dto.currentSeats,
    });
  }

  @Put("team")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Move a paid Pro plan to Team" })
  team(@User() user: AuthUser, @Body() dto: SeatsDto) {
    return this.billing.upgradeToTeam(user.id, dto.seats, shownPlan(dto));
  }

  @Put("interval")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({
    summary: "Switch a paid plan between monthly and yearly billing",
  })
  interval(@User() user: AuthUser, @Body() dto: IntervalDto) {
    return this.billing.changeInterval(user.id, dto.interval);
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

function shownPlan(dto: ShownPlanDto): ShownPlan {
  return { plan: dto.currentPlan, interval: dto.currentInterval };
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
