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
import { ProjectsService } from "../projects/projects.service";
import { auditContextFromUser } from "../audit/audit.types";
import { parseBuiltInEntityType } from "../common/utils/built-in-entity-type";
import { BuiltInTypesService } from "./built-in-types.service";
import { UpdateBuiltInTypeAppearanceDto } from "./dto/update-built-in-type-appearance.dto";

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
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class BuiltInTypesController {
  constructor(
    private builtInTypesService: BuiltInTypesService,
    private projectsService: ProjectsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "List the built-in entity types with their chosen colors",
  })
  async findAll(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.builtInTypesService.findAll(project.id);
  }

  @Put(":entityType")
  @ApiOperation({
    summary: "Set or clear the color of a built-in entity type",
  })
  async update(
    @Param("projectSlug") projectSlug: string,
    @Param("entityType") entityTypeParam: string,
    @User() user: AuthUser,
    @Body() body: UpdateBuiltInTypeAppearanceDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.builtInTypesService.setColor(
      project.id,
      builtInTypeParam(entityTypeParam),
      body.color,
      auditContextFromUser(user),
    );
  }
}
