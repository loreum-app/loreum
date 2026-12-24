import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Redirect,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { User } from "../auth/decorators/user.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import type { AuthUser } from "../auth/types/jwt.types";
import { AppConfig } from "../config/app.config";
import { CollaborationEnabledGuard } from "../members/collaboration.guard";
import { UpdateNotificationSettingDto } from "./dto/update-notification-setting.dto";
import { NotificationSettingsService } from "./notification-settings.service";

/** The signed-in person's own choices; nobody else can read or change them. */
@ApiTags("Notifications")
@Controller("notification-settings")
@UseGuards(CollaborationEnabledGuard, JwtAuthGuard)
@ApiCookieAuth("auth_token")
export class NotificationSettingsController {
  constructor(private settings: NotificationSettingsService) {}

  @Get()
  @ApiOperation({ summary: "What Loreum emails you about, per world" })
  list(@User() user: AuthUser) {
    return this.settings.list(user.id);
  }

  @Put(":projectId")
  @ApiOperation({ summary: "Choose what Loreum emails you about a world" })
  choose(
    @User() user: AuthUser,
    @Param("projectId") projectId: string,
    @Body() dto: UpdateNotificationSettingDto,
  ) {
    return this.settings.choose(user.id, projectId, dto.level);
  }
}

/**
 * The unsubscribe link of a world's emails. The signed token is the
 * credential, so no sign-in is needed. Mail scanners fetch every URL in an
 * email, so only POST changes anything.
 */
@ApiTags("Notifications")
@Controller("unsubscribe/:token")
export class UnsubscribeController {
  constructor(
    private settings: NotificationSettingsService,
    private config: AppConfig,
  ) {}

  // A mail client without one-click support opens the List-Unsubscribe URL
  // in a browser, which gets the page with the button.
  @Get()
  @Redirect()
  @Header("Referrer-Policy", "no-referrer")
  @ApiOperation({ summary: "Open the unsubscribe page" })
  open(@Param("token") token: string) {
    return {
      url: `${this.config.webUrl}/unsubscribe/${encodeURIComponent(token)}`,
      statusCode: HttpStatus.FOUND,
    };
  }

  @Get("details")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Which world an unsubscribe link is for" })
  describe(@Param("token") token: string) {
    return this.settings.describe(token);
  }

  // Also takes RFC 8058's one-click POST, whose form body
  // (List-Unsubscribe=One-Click) needs no reading.
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Turn off a world's emails" })
  unsubscribe(@Param("token") token: string) {
    return this.settings.unsubscribe(token);
  }
}
