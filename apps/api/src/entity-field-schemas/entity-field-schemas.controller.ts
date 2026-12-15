import {
  Controller,
  Get,
  Put,
  Body,
  Param,
  UseGuards,
  BadRequestException,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ProjectsService } from "../projects/projects.service";
import { EntityFieldSchemasService } from "./entity-field-schemas.service";
import { EntityType } from "../../generated/prisma/client";
import { auditContextFromUser } from "../audit/audit.types";
import { UpsertFieldSchemaDto, UpdateKindsDto } from "./field-schema";
import { parseBuiltInEntityType } from "../common/utils/built-in-entity-type";

function validateEntityType(raw: string): EntityType {
  const entityType = parseBuiltInEntityType(raw);
  if (!entityType) {
    throw new BadRequestException(
      `Entity type "${raw}" does not support custom field schemas. Use CHARACTER, LOCATION, or ORGANIZATION.`,
    );
  }
  return entityType;
}

@ApiTags("Entity Field Schemas")
@Controller("projects/:projectSlug/entity-schemas")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class EntityFieldSchemasController {
  constructor(
    private entityFieldSchemasService: EntityFieldSchemasService,
    private projectsService: ProjectsService,
  ) {}

  @Get(":entityType/kinds")
  @ApiOperation({ summary: "List the kinds a built-in type defines" })
  async getKinds(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("entityType") entityTypeParam: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.entityFieldSchemasService.getKinds(
      project.id,
      validateEntityType(entityTypeParam),
    );
  }

  @Put(":entityType/kinds")
  @ApiOperation({ summary: "Replace the kinds a built-in type defines" })
  async setKinds(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("entityType") entityTypeParam: string,
    @Body() body: UpdateKindsDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.entityFieldSchemasService.setKinds(
      project.id,
      validateEntityType(entityTypeParam),
      body.kinds,
      auditContextFromUser(user),
    );
  }

  @Get(":entityType")
  @ApiOperation({ summary: "Get the custom field schema for an entity type" })
  async getSchema(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("entityType") entityTypeParam: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const entityType = validateEntityType(entityTypeParam);
    return this.entityFieldSchemasService.getSchema(project.id, entityType);
  }

  @Put(":entityType")
  @ApiOperation({
    summary: "Create or update the custom field schema for an entity type",
  })
  async upsertSchema(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("entityType") entityTypeParam: string,
    @Body() body: UpsertFieldSchemaDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const entityType = validateEntityType(entityTypeParam);
    return this.entityFieldSchemasService.saveSchema(
      project.id,
      entityType,
      { fieldSchema: body.fieldSchema, kinds: body.kinds },
      auditContextFromUser(user),
    );
  }
}
