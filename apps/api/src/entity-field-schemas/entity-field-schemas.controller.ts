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
import { EntityFieldSchemasService } from "./entity-field-schemas.service";
import { EntityType } from "../../generated/prisma/client";
import { auditContextFromUser } from "../audit/audit.types";
import {
  UpsertFieldSchemaDto,
  UpdateKindsDto,
  UpdateSheetOnWikiDto,
} from "./field-schema";
import { parseBuiltInEntityType } from "../common/utils/built-in-entity-type";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import type { SheetOnWikiSetting } from "@loreum/types";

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
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class EntityFieldSchemasController {
  constructor(private entityFieldSchemasService: EntityFieldSchemasService) {}

  @WorldAccess("read")
  @Get(":entityType/kinds")
  @ApiOperation({ summary: "List the kinds a built-in type defines" })
  async getKinds(
    @Viewer() viewer: WorldViewer,
    @Param("entityType") entityTypeParam: string,
  ) {
    const { project } = viewer;
    const { kinds } = await this.entityFieldSchemasService.shownTo(
      project.id,
      validateEntityType(entityTypeParam),
      await viewer.visibility(),
    );
    return kinds;
  }

  @WorldAccess("author")
  @Put(":entityType/kinds")
  @ApiOperation({ summary: "Replace the kinds a built-in type defines" })
  async setKinds(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("entityType") entityTypeParam: string,
    @Body() body: UpdateKindsDto,
  ) {
    const { project } = viewer;
    return this.entityFieldSchemasService.setKinds(
      project.id,
      validateEntityType(entityTypeParam),
      body.kinds,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("read")
  @Get(":entityType/wiki")
  @ApiOperation({
    summary: "Whether the public wiki shows a built-in type's sheet",
  })
  async getSheetOnWiki(
    @Viewer() viewer: WorldViewer,
    @Param("entityType") entityTypeParam: string,
  ): Promise<SheetOnWikiSetting> {
    const { project } = viewer;
    return {
      showSheetOnWiki: await this.entityFieldSchemasService.getShowSheetOnWiki(
        project.id,
        validateEntityType(entityTypeParam),
      ),
    };
  }

  @WorldAccess("author")
  @Put(":entityType/wiki")
  @ApiOperation({
    summary: "Set whether the public wiki shows a built-in type's sheet",
  })
  async setSheetOnWiki(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("entityType") entityTypeParam: string,
    @Body() body: UpdateSheetOnWikiDto,
  ): Promise<SheetOnWikiSetting> {
    const { showSheetOnWiki } = await this.entityFieldSchemasService.saveSchema(
      viewer.project.id,
      validateEntityType(entityTypeParam),
      { showSheetOnWiki: body.showSheetOnWiki },
      auditContextFromUser(user),
    );
    return { showSheetOnWiki };
  }

  @WorldAccess("read")
  @Get(":entityType")
  @ApiOperation({ summary: "Get the custom field schema for an entity type" })
  async getSchema(
    @Viewer() viewer: WorldViewer,
    @Param("entityType") entityTypeParam: string,
  ) {
    const { project } = viewer;
    const entityType = validateEntityType(entityTypeParam);
    const { fieldSchema } = await this.entityFieldSchemasService.shownTo(
      project.id,
      entityType,
      await viewer.visibility(),
    );
    return fieldSchema;
  }

  @WorldAccess("author")
  @Put(":entityType")
  @ApiOperation({
    summary: "Create or update the custom field schema for an entity type",
  })
  async upsertSchema(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("entityType") entityTypeParam: string,
    @Body() body: UpsertFieldSchemaDto,
  ) {
    const { project } = viewer;
    const entityType = validateEntityType(entityTypeParam);
    return this.entityFieldSchemasService.saveSchema(
      project.id,
      entityType,
      {
        fieldSchema: body.fieldSchema,
        kinds: body.kinds,
        showSheetOnWiki: body.showSheetOnWiki,
      },
      auditContextFromUser(user),
    );
  }
}
