import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AdminMetrics } from "@loreum/types";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { AdminGuard } from "../auth/guards/admin.guard";
import { AdminMetricsService } from "./admin-metrics.service";

/**
 * The admin dashboard's figures. Session auth only, then the ADMIN role:
 * anonymous requests get 401 and signed-in non-admins 403.
 */
@ApiTags("Admin")
@Controller("admin")
@UseGuards(JwtAuthGuard, AdminGuard)
@ApiCookieAuth("auth_token")
export class AdminMetricsController {
  constructor(private readonly adminMetrics: AdminMetricsService) {}

  @Get("metrics")
  @ApiOperation({
    summary: "Sign-up and usage figures for the admin dashboard",
  })
  metrics(): Promise<AdminMetrics> {
    return this.adminMetrics.metrics();
  }
}
