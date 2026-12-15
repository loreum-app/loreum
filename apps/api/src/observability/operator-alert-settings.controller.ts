import { Body, Controller, Get, Put, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { OperatorAlertSettings } from "@loreum/types";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { AdminGuard } from "../auth/guards/admin.guard";
import { User } from "../auth/decorators/user.decorator";
import type { AuthUser } from "../auth/types/jwt.types";
import { UpdateOperatorAlertSettingsDto } from "./dto/update-operator-alert-settings.dto";
import { OperatorRecipients } from "./operator-recipients";

/**
 * The signed-in admin's operator alert setting. Session auth, then the ADMIN
 * role: anonymous requests get 401 and signed-in non-admins 403.
 */
@ApiTags("Admin")
@Controller("admin/operator-alerts")
@UseGuards(JwtAuthGuard, AdminGuard)
@ApiCookieAuth("auth_token")
export class OperatorAlertSettingsController {
  constructor(private readonly recipients: OperatorRecipients) {}

  @Get()
  @ApiOperation({ summary: "Your operator alert setting" })
  get(@User() user: AuthUser): Promise<OperatorAlertSettings> {
    return this.recipients.settingsFor(user.id);
  }

  @Put()
  @ApiOperation({
    summary: "Turn operator alerts on or off and choose their address",
  })
  update(
    @User() user: AuthUser,
    @Body() body: UpdateOperatorAlertSettingsDto,
  ): Promise<OperatorAlertSettings> {
    return this.recipients.updateSettings(user.id, body);
  }
}
