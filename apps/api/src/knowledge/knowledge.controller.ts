import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Patch,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import {
  KNOWLEDGE_KINDS,
  type CharacterKnowledgeItem,
  type Knowledge,
  type KnowledgeKind,
  type PlayersNow,
} from "@loreum/types";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { User } from "../auth/decorators/user.decorator";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { AuthUser } from "../auth/types/jwt.types";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { ChangeKnowledgeDto, SetPlayersNowDto } from "./dto/knowledge.dto";
import { KnowledgeService } from "./knowledge.service";

const KindPipe = new ParseEnumPipe(
  Object.fromEntries(KNOWLEDGE_KINDS.map((kind) => [kind, kind])),
);

@ApiTags("Knowledge")
@Controller("projects/:projectSlug")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class KnowledgeController {
  constructor(private knowledge: KnowledgeService) {}

  // Before knowledge/:kind/:id, which would match it.
  @WorldAccess("read-all")
  @Get("knowledge/characters/:id")
  @ApiOperation({ summary: "What a character knows, in story order" })
  async ofCharacter(
    @Param("id") id: string,
    @Viewer() viewer: WorldViewer,
  ): Promise<CharacterKnowledgeItem[]> {
    return this.knowledge.ofCharacter(viewer.project.id, id);
  }

  @WorldAccess("read-all")
  @Get("knowledge/:kind/:id")
  @ApiOperation({
    summary: "Whether something is secret, and who knows it anyway",
  })
  async get(
    @Param("kind", KindPipe) kind: KnowledgeKind,
    @Param("id") id: string,
    @Viewer() viewer: WorldViewer,
  ): Promise<Knowledge> {
    return this.knowledge.get(viewer.project.id, kind, id);
  }

  @WorldAccess("author")
  @Patch("knowledge/:kind/:id")
  @ApiOperation({
    summary:
      "Change whether something is secret and who knows it, as one history entry",
  })
  async change(
    @Param("kind", KindPipe) kind: KnowledgeKind,
    @Param("id") id: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: ChangeKnowledgeDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Knowledge> {
    const { knowledge, historyEntryId } = await this.knowledge.change(
      viewer.project.id,
      kind,
      id,
      () => dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return knowledge;
  }

  @WorldAccess("author")
  @Patch("players-now")
  @ApiOperation({
    summary:
      "Move the players' present to an event or a date, or clear it with a null eventId",
  })
  async setPlayersNow(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: SetPlayersNowDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlayersNow> {
    const { playersNow, historyEntryId } = await this.knowledge.setPlayersNow(
      viewer.project.id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return playersNow;
  }
}
