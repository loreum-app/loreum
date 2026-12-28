import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import type { StoryCheckResult, StoryFact } from "@loreum/types";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { User } from "../auth/decorators/user.decorator";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { AuthUser } from "../auth/types/jwt.types";
import { QuestsEnabledGuard } from "../quests/quests-enabled.guard";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import {
  CreateStoryFactDto,
  MergeStoryFactDto,
  UpdateStoryFactDto,
} from "./dto/story-fact.dto";
import { StoryCheckService } from "./story-check.service";
import { StoryFactsService } from "./story-facts.service";

/** Facts say what quests and conversations hold, so only authors read them. */
@ApiTags("Story facts")
@Controller("projects/:projectSlug")
@UseGuards(QuestsEnabledGuard, ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class StoryFactsController {
  constructor(
    private facts: StoryFactsService,
    private storyCheck: StoryCheckService,
  ) {}

  @WorldAccess("read-all")
  @Get("story-facts")
  @ApiOperation({
    summary:
      "Every fact that quests and conversations check and change, with where they do",
  })
  async list(@Viewer() viewer: WorldViewer): Promise<StoryFact[]> {
    return this.facts.list(viewer.project.id);
  }

  @WorldAccess("author")
  @Post("story-facts")
  @ApiOperation({ summary: "Create a story fact" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateStoryFactDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StoryFact> {
    const { fact, historyEntryId } = await this.facts.create(
      viewer.project.id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return fact;
  }

  @WorldAccess("author")
  @Patch("story-facts/:factId")
  @ApiOperation({
    summary: "Change a story fact's name, description, or starting value",
  })
  async update(
    @Param("factId") factId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: UpdateStoryFactDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StoryFact> {
    const { fact, historyEntryId } = await this.facts.update(
      viewer.project.id,
      factId,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return fact;
  }

  @WorldAccess("author")
  @Post("story-facts/:factId/merge")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Move every use of a story fact to another one and delete the first",
  })
  async merge(
    @Param("factId") factId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: MergeStoryFactDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StoryFact> {
    const { fact, historyEntryId } = await this.facts.merge(
      viewer.project.id,
      factId,
      dto.intoFactId,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return fact;
  }

  @WorldAccess("author")
  @Delete("story-facts/:factId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete a story fact that no condition or outcome uses",
  })
  async remove(
    @Param("factId") factId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { historyEntryId } = await this.facts.delete(
      viewer.project.id,
      factId,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }

  @WorldAccess("author")
  @Get("story-check")
  @Throttle(THROTTLE_TIERS.storyCheck)
  @ApiOperation({
    summary:
      "Look for problems in the quests and conversations, such as lines nobody can reach; changes nothing",
  })
  async check(@Viewer() viewer: WorldViewer): Promise<StoryCheckResult> {
    return this.storyCheck.check(viewer.project.id);
  }
}
