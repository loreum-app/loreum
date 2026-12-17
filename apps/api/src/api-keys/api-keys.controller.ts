import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { EntitlementsService } from "../billing/entitlements.service";
import { ApiKeysService } from "./api-keys.service";
import { CreateApiKeyDto } from "./dto/create-api-key.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("API Keys")
@Controller("projects/:projectSlug/api-keys")
@UseGuards(JwtAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ApiKeysController {
  constructor(
    private apiKeysService: ApiKeysService,
    private entitlements: EntitlementsService,
  ) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Generate a new API key for a project" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateApiKeyDto,
  ) {
    const { project } = viewer;
    await this.entitlements.assertFeature(user.id, "api_keys");
    return this.apiKeysService.create(project.id, user.id, dto);
  }

  @WorldAccess("author")
  @Get()
  @ApiOperation({ summary: "List API keys for a project" })
  async list(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.apiKeysService.listByProject(project.id);
  }

  @WorldAccess("author")
  @Delete(":keyId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Revoke an API key" })
  async revoke(@Param("keyId") keyId: string, @Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    await this.apiKeysService.revoke(keyId, project.id);
  }
}
