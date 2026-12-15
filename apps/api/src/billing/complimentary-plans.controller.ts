import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from "class-validator";
import type {
  AdminAccount,
  AdminAccountPlan,
  AdminComplimentaryPlanListing,
  GrantComplimentaryPlanRequest,
} from "@loreum/types";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { AdminGuard } from "../auth/guards/admin.guard";
import { User } from "../auth/decorators/user.decorator";
import type { AuthUser } from "../auth/types/jwt.types";
import {
  ComplimentaryPlansService,
  MAX_COMPLIMENTARY_NOTE_LENGTH,
  MAX_COMPLIMENTARY_SEATS,
} from "./complimentary-plans.service";

class FindAccountsQuery {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MinLength(2, { message: "Type at least 2 characters to search." })
  @MaxLength(254)
  q!: string;
}

class GrantComplimentaryPlanDto implements GrantComplimentaryPlanRequest {
  @IsIn(["PRO", "TEAM"])
  plan!: "PRO" | "TEAM";

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_COMPLIMENTARY_SEATS)
  seats?: number;

  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString({ strict: true }, { message: "endsAt must be an ISO date." })
  endsAt?: string | null;

  // A blank note is no note.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() || null : value,
  )
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(MAX_COMPLIMENTARY_NOTE_LENGTH)
  note?: string | null;
}

/**
 * Complimentary plans for the admin dashboard. Session auth only (the JWT
 * strategy reads the session cookie, never an API key), then the ADMIN
 * role: anonymous requests get 401 and signed-in non-admins 403. There is
 * no MCP tool: an MCP connection belongs to one world, and these change
 * another account's plan.
 */
@ApiTags("Admin")
@Controller("admin")
@UseGuards(JwtAuthGuard, AdminGuard)
@ApiCookieAuth("auth_token")
export class ComplimentaryPlansController {
  constructor(private readonly complimentary: ComplimentaryPlansService) {}

  @Get("accounts")
  @ApiOperation({ summary: "Find accounts by username or email" })
  findAccounts(@Query() query: FindAccountsQuery): Promise<AdminAccount[]> {
    return this.complimentary.findAccounts(query.q);
  }

  @Get("accounts/:userId/plan")
  @ApiOperation({
    summary: "An account's plan, complimentary plan, and admin record",
  })
  account(@Param("userId") userId: string): Promise<AdminAccountPlan> {
    return this.complimentary.account(userId);
  }

  @Put("accounts/:userId/complimentary-plan")
  @ApiOperation({
    summary: "Give an account a complimentary plan, or change the one it has",
  })
  grant(
    @User() admin: AuthUser,
    @Param("userId") userId: string,
    @Body() dto: GrantComplimentaryPlanDto,
  ): Promise<AdminAccountPlan> {
    return this.complimentary.grant(admin.id, userId, {
      plan: dto.plan,
      seats: dto.seats ?? 1,
      endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
      note: dto.note ?? null,
    });
  }

  @Delete("accounts/:userId/complimentary-plan")
  @ApiOperation({ summary: "End an account's complimentary plan now" })
  end(
    @User() admin: AuthUser,
    @Param("userId") userId: string,
  ): Promise<AdminAccountPlan> {
    return this.complimentary.end(admin.id, userId);
  }

  @Get("complimentary-plans")
  @ApiOperation({ summary: "Every active complimentary plan" })
  listActive(): Promise<AdminComplimentaryPlanListing[]> {
    return this.complimentary.listActive();
  }
}
