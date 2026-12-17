import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Put,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { BuiltInEntityType } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { auditContextFromUser } from "../audit/audit.types";
import { parseBuiltInEntityType } from "../common/utils/built-in-entity-type";
import { BuiltInTypesService } from "./built-in-types.service";
import { UpdateBuiltInTypeAppearanceDto } from "./dto/update-built-in-type-appearance.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

function builtInTypeParam(raw: string): BuiltInEntityType {
  const entityType = parseBuiltInEntityType(raw);
  if (!entityType) {
    throw new BadRequestException(
      `"${raw}" is not a built-in entity type. Use CHARACTER, LOCATION, or ORGANIZATION.`,
    );
  }
  return entityType;
}

@ApiTags("Built-in Types")
@Controller("projects/:projectSlug/built-in-types")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class BuiltInTypesController {
  constructor(private builtInTypesService: BuiltInTypesService) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({
    summary: "List the built-in entity types with their chosen colors",
  })
  async findAll(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.builtInTypesService.findAll(project.id);
  }

  @WorldAccess("author")
  @Put(":entityType")
  @ApiOperation({
    summary: "Set or clear the color of a built-in entity type",
  })
  async update(
    @Param("entityType") entityTypeParam: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() body: UpdateBuiltInTypeAppearanceDto,
  ) {
    const { project } = viewer;
    return this.builtInTypesService.setColor(
      project.id,
      builtInTypeParam(entityTypeParam),
      body.color,
      auditContextFromUser(user),
    );
  }
}
