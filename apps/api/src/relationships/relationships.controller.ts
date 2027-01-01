import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  ParseEnumPipe,
} from "@nestjs/common";
import {
  ApiTags,
  ApiOperation,
  ApiCookieAuth,
  ApiQuery,
} from "@nestjs/swagger";
import { RELATIONSHIP_MEANINGS, type RelationshipMeaning } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import type { Response } from "express";
import { AuthUser } from "../auth/types/jwt.types";
import { RelationshipsService } from "./relationships.service";
import { TreeLayoutsService, type SavedLayout } from "./tree-layouts.service";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { CreateRelationshipDto } from "./dto/create-relationship.dto";
import { CreateLinkedEntityDto } from "./dto/create-linked-entity.dto";
import { SetRelationshipFamiliesDto } from "./dto/set-relationship-families.dto";
import { UpdateRelationshipDto } from "./dto/update-relationship.dto";
import {
  AddTreeLevelDto,
  ArrangeTreeDto,
  TreeDirectionDto,
  TreeQueryDto,
  UpdateTreeLevelDto,
  viewOfQuery,
} from "./dto/tree-layout.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

const MEANING_FILTERS = {
  any: "any",
  needs: "needs",
  strong_against: "strong_against",
} as const satisfies Record<
  RelationshipMeaning | "any",
  RelationshipMeaning | "any"
>;

/** The layout after a change, whose history entry the header names. */
function answer(res: Response, { layout, historyEntryId }: SavedLayout) {
  setHistoryEntryHeader(res, historyEntryId);
  return layout;
}

@ApiTags("Relationships")
@Controller("projects/:projectSlug/relationships")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class RelationshipsController {
  constructor(
    private relationshipsService: RelationshipsService,
    private treeLayouts: TreeLayoutsService,
  ) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a relationship between entities" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateRelationshipDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { relationship, historyEntryId } =
      await this.relationshipsService.create(
        project.id,
        dto,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return relationship;
  }

  @WorldAccess("author")
  @Post("new-entity")
  @ApiOperation({
    summary:
      "Create an entity and its first relationship, as one history entry",
  })
  async createLinkedEntity(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Body() dto: CreateLinkedEntityDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { entity, historyEntryId } =
      await this.relationshipsService.createLinkedEntity(
        project.id,
        dto,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return entity;
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List relationships for a project" })
  @ApiQuery({ name: "entity", required: false })
  @ApiQuery({
    name: "meaning",
    required: false,
    enum: ["any", ...RELATIONSHIP_MEANINGS],
    description: "Only relationships with this meaning, or with any",
  })
  async findAll(
    @Viewer() viewer: WorldViewer,
    @Query("entity") entity?: string,
    @Query("meaning", new ParseEnumPipe(MEANING_FILTERS, { optional: true }))
    meaning?: RelationshipMeaning | "any",
  ) {
    const { project } = viewer;
    return this.relationshipsService.findAllByProject(
      project.id,
      { entity, meaning },
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get("tree")
  @ApiOperation({
    summary: "Which way a skill or tech tree reads, and where its cards are",
  })
  async findTree(@Viewer() viewer: WorldViewer, @Query() query: TreeQueryDto) {
    return this.treeLayouts.find(
      viewer.project.id,
      viewOfQuery(query),
      await viewer.visibility(),
    );
  }

  @WorldAccess("author")
  @Put("tree/places")
  @ApiOperation({ summary: "Move cards of a skill or tech tree" })
  async arrangeTree(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Body() dto: ArrangeTreeDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(
      res,
      await this.treeLayouts.arrange(
        project.id,
        dto,
        auditContextFromUser(user),
      ),
    );
  }

  @WorldAccess("author")
  @Delete("tree/places")
  @ApiOperation({ summary: "Let the app arrange a skill or tech tree again" })
  async clearTreePlaces(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Query() query: TreeQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(
      res,
      await this.treeLayouts.clearPlaces(
        project.id,
        viewOfQuery(query),
        auditContextFromUser(user),
      ),
    );
  }

  @WorldAccess("author")
  @Post("tree/levels")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Draw a level line across a skill or tech tree" })
  async addTreeLevel(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Body() dto: AddTreeLevelDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(
      res,
      await this.treeLayouts.addLevel(
        project.id,
        dto,
        auditContextFromUser(user),
      ),
    );
  }

  @WorldAccess("author")
  @Patch("tree/levels/:id")
  @ApiOperation({ summary: "Move or change a level line" })
  async updateTreeLevel(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Param("id") id: string,
    @Body() dto: UpdateTreeLevelDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(
      res,
      await this.treeLayouts.updateLevel(
        project.id,
        id,
        dto,
        auditContextFromUser(user),
      ),
    );
  }

  @WorldAccess("author")
  @Delete("tree/levels/:id")
  @ApiOperation({ summary: "Remove a level line" })
  async removeTreeLevel(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Param("id") id: string,
    @Query() query: TreeQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(
      res,
      await this.treeLayouts.removeLevel(
        project.id,
        id,
        viewOfQuery(query),
        auditContextFromUser(user),
      ),
    );
  }

  @WorldAccess("author")
  @Put("tree/direction")
  @ApiOperation({ summary: "Choose which way a skill or tech tree reads" })
  async chooseTreeDirection(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Body() dto: TreeDirectionDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(
      res,
      await this.treeLayouts.chooseDirection(
        project.id,
        dto,
        auditContextFromUser(user),
      ),
    );
  }

  @WorldAccess("read")
  @Get(":id")
  @ApiOperation({ summary: "Get a relationship by ID" })
  async findOne(@Viewer() viewer: WorldViewer, @Param("id") id: string) {
    const { project } = viewer;
    return this.relationshipsService.findById(
      project.id,
      id,
      await viewer.visibility(),
    );
  }

  // Before ":id", which would match it.
  @WorldAccess("author")
  @Patch("family")
  @ApiOperation({
    summary: "Set what several relationships mean for the family tree",
  })
  async setFamilies(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: SetRelationshipFamiliesDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { relationships, historyEntryId } =
      await this.relationshipsService.setFamilies(
        viewer.project.id,
        dto.changes,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return relationships;
  }

  @WorldAccess("author")
  @Patch(":id")
  @ApiOperation({ summary: "Update a relationship" })
  async update(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() dto: UpdateRelationshipDto,
  ) {
    const { project } = viewer;
    return this.relationshipsService.update(
      project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a relationship" })
  async remove(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const historyEntryId = await this.relationshipsService.delete(
      project.id,
      id,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }
}
