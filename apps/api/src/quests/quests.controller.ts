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
import type { Response } from "express";
import type {
  PlayerQuest,
  Quest,
  QuestImportResult,
  QuestPhrase,
  QuestSummary,
} from "@loreum/types";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { User } from "../auth/decorators/user.decorator";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { AuthUser } from "../auth/types/jwt.types";
import { StoryFactsService } from "../story-facts/story-facts.service";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { ImportQuestsDto } from "./dto/import-quests.dto";
import { QuestFlowChangeDto } from "./dto/quest-flow.dto";
import { CreateQuestDto, UpdateQuestDto } from "./dto/quest.dto";
import { QuestImportService } from "./quest-import.service";
import { QuestsEnabledGuard } from "./quests-enabled.guard";
import { QuestsService } from "./quests.service";

@ApiTags("Quests")
@Controller("projects/:projectSlug/quests")
@UseGuards(QuestsEnabledGuard, ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class QuestsController {
  constructor(
    private quests: QuestsService,
    private questImport: QuestImportService,
    private facts: StoryFactsService,
  ) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({
    summary: "List a world's quests; players get only those shown to them",
  })
  async list(
    @Viewer() viewer: WorldViewer,
  ): Promise<QuestSummary[] | PlayerQuest[]> {
    return this.quests.list(viewer.project.id, await viewer.visibility());
  }

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a quest" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateQuestDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Quest> {
    const { quest, historyEntryId } = await this.quests.create(
      viewer.project.id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return quest;
  }

  @WorldAccess("author")
  @Post("import")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Move the 5e template's old Quests records to quests, as one history entry; a dry run reports what would move",
  })
  async import(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: ImportQuestsDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<QuestImportResult> {
    if (dto.dryRun) return this.questImport.preview(viewer.project.id);
    const { result, historyEntryId } = await this.questImport.run(
      viewer.project.id,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return result;
  }

  // Before :questSlug, which would match it.
  @WorldAccess("read-all")
  @Get("phrases")
  @ApiOperation({
    summary:
      "Every condition and outcome in words, with where it is used; story-facts lists the facts themselves",
  })
  async phrases(@Viewer() viewer: WorldViewer): Promise<QuestPhrase[]> {
    return this.facts.phrases(viewer.project.id);
  }

  @WorldAccess("read")
  @Get(":questSlug")
  @ApiOperation({
    summary:
      "A quest with its flowchart; players get what is shown to them and no flowchart",
  })
  async view(
    @Param("questSlug") questSlug: string,
    @Viewer() viewer: WorldViewer,
  ): Promise<Quest | PlayerQuest> {
    return this.quests.findBySlug(
      viewer.project.id,
      questSlug,
      await viewer.visibility(),
    );
  }

  @WorldAccess("author")
  @Patch(":questSlug")
  @ApiOperation({ summary: "Change a quest's details" })
  async update(
    @Param("questSlug") questSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: UpdateQuestDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Quest> {
    const { quest, historyEntryId } = await this.quests.update(
      viewer.project.id,
      questSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return quest;
  }

  @WorldAccess("author")
  @Patch(":questSlug/flow")
  @ApiOperation({
    summary: "Add, change, and delete a quest's cards and paths together",
  })
  async changeFlow(
    @Param("questSlug") questSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: QuestFlowChangeDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Quest> {
    const { quest, historyEntryId } = await this.quests.changeFlow(
      viewer.project.id,
      questSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return quest;
  }

  @WorldAccess("author")
  @Delete(":questSlug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete a quest and its flowchart; its conversations stay",
  })
  async remove(
    @Param("questSlug") questSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { historyEntryId } = await this.quests.delete(
      viewer.project.id,
      questSlug,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }
}
