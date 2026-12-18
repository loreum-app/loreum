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
import {
  assertMayConnectAi,
  ownCredentialsOnly,
  type WorldViewer,
} from "../world-access/world-viewer";

@ApiTags("API Keys")
@Controller("projects/:projectSlug/api-keys")
@UseGuards(JwtAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ApiKeysController {
  constructor(
    private apiKeysService: ApiKeysService,
    private entitlements: EntitlementsService,
  ) {}

  @WorldAccess("read")
  @Post()
  @ApiOperation({ summary: "Generate a new API key for a project" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateApiKeyDto,
  ) {
    assertMayConnectAi(viewer);
    const { project } = viewer;
    // The owner's plan covers everyone in the world.
    await this.entitlements.assertFeature(project.ownerId, "api_keys");
    return this.apiKeysService.create(project.id, user.id, dto);
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List API keys for a project" })
  async list(@Viewer() viewer: WorldViewer) {
    return this.apiKeysService.listByProject(
      viewer.project.id,
      ownCredentialsOnly(viewer),
    );
  }

  @WorldAccess("read")
  @Delete(":keyId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Revoke an API key" })
  async revoke(@Param("keyId") keyId: string, @Viewer() viewer: WorldViewer) {
    await this.apiKeysService.revoke(
      keyId,
      viewer.project.id,
      ownCredentialsOnly(viewer),
    );
  }
}
