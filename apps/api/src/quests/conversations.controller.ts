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
import type { Conversation, ConversationSummary } from "@loreum/types";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { User } from "../auth/decorators/user.decorator";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { AuthUser } from "../auth/types/jwt.types";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { ConversationsService } from "./conversations.service";
import {
  ConversationLineChangeDto,
  CreateConversationDto,
  UpdateConversationDto,
} from "./dto/conversation.dto";
import { QuestsEnabledGuard } from "./quests-enabled.guard";

@ApiTags("Conversations")
@Controller("projects/:projectSlug/conversations")
@UseGuards(QuestsEnabledGuard, ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ConversationsController {
  constructor(private conversations: ConversationsService) {}

  @WorldAccess("read-all")
  @Get()
  @ApiOperation({
    summary: "List a world's conversations with the quests that use each",
  })
  async list(@Viewer() viewer: WorldViewer): Promise<ConversationSummary[]> {
    return this.conversations.list(viewer.project.id);
  }

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a conversation" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateConversationDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Conversation> {
    const { conversation, historyEntryId } = await this.conversations.create(
      viewer.project.id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return conversation;
  }

  @WorldAccess("read-all")
  @Get(":conversationSlug")
  @ApiOperation({ summary: "A conversation with its lines" })
  async view(
    @Param("conversationSlug") conversationSlug: string,
    @Viewer() viewer: WorldViewer,
  ): Promise<Conversation> {
    return this.conversations.findBySlug(viewer.project.id, conversationSlug);
  }

  @WorldAccess("author")
  @Patch(":conversationSlug")
  @ApiOperation({ summary: "Change a conversation's name or notes" })
  async update(
    @Param("conversationSlug") conversationSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: UpdateConversationDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Conversation> {
    const { conversation, historyEntryId } = await this.conversations.update(
      viewer.project.id,
      conversationSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return conversation;
  }

  @WorldAccess("author")
  @Patch(":conversationSlug/lines")
  @ApiOperation({
    summary: "Add, change, and delete a conversation's lines together",
  })
  async changeLines(
    @Param("conversationSlug") conversationSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: ConversationLineChangeDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Conversation> {
    const { conversation, historyEntryId } =
      await this.conversations.changeLines(
        viewer.project.id,
        conversationSlug,
        dto,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return conversation;
  }

  @WorldAccess("author")
  @Delete(":conversationSlug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a conversation that no quest uses" })
  async remove(
    @Param("conversationSlug") conversationSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { historyEntryId } = await this.conversations.delete(
      viewer.project.id,
      conversationSlug,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }
}
