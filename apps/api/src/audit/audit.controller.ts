import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import type { RestorePreview, UndoPreview } from "@loreum/types";
import { AuditLedgerService } from "./audit-ledger.service";
import { auditContextFromUser } from "./audit.types";
import { TextRestoreService } from "./text-restore.service";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import {
  grantAllows,
  readerUserId,
  type WorldViewer,
} from "../world-access/world-viewer";
import { AppConfig } from "../config/app.config";

/** Whether the history offers to restore the world; see WorldRestoreController. */
function mayRestoreWorld(viewer: WorldViewer, config: AppConfig): boolean {
  return (
    config.worldRestore.enabled &&
    !viewer.principal.credential &&
    !viewer.viewingAs &&
    grantAllows(viewer, "admin")
  );
}

@ApiTags("History")
@Controller("projects/:projectSlug/history")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class AuditController {
  constructor(
    private auditLedger: AuditLedgerService,
    private textRestore: TextRestoreService,
    private config: AppConfig,
  ) {}

  /** A player's view of the history: their own entries they may still see. */
  private async playerScope(viewer: WorldViewer) {
    if (viewer.role !== "PLAYER") return undefined;
    return {
      userId: readerUserId(viewer),
      visibility: await viewer.visibility(),
    };
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List ledger entries for a project" })
  async findAll(
    @Viewer() viewer: WorldViewer,
    @Query("targetModel") targetModel?: string,
    @Query("targetId") targetId?: string,
    @Query("limit") limitStr?: string,
    @Query("offset") offsetStr?: string,
    @Query("restore") restoreId?: string,
    @Query("import") importId?: string,
  ) {
    const { project } = viewer;
    const limit = Math.min(
      Math.max(parseInt(limitStr ?? "50", 10) || 50, 1),
      200,
    );
    const offset = Math.max(parseInt(offsetStr ?? "0", 10) || 0, 0);
    const { entries, total } = await this.auditLedger.findByProject(
      project.id,
      {
        targetModel,
        targetId,
        limit,
        offset,
        restoreId,
        mayRestore: mayRestoreWorld(viewer, this.config),
        importId,
        foldImports: { userId: readerUserId(viewer) },
        player: await this.playerScope(viewer),
      },
    );
    return {
      entries: await this.auditLedger.withoutHiddenPronouns(
        project.id,
        entries,
      ),
      total,
    };
  }

  @WorldAccess("read")
  @Get(":id")
  @ApiOperation({ summary: "Get a single ledger entry" })
  async findOne(@Viewer() viewer: WorldViewer, @Param("id") id: string) {
    const { project } = viewer;
    const [entry] = await this.auditLedger.withoutHiddenPronouns(project.id, [
      await this.auditLedger.findById(
        project.id,
        id,
        await this.playerScope(viewer),
      ),
    ]);
    return entry;
  }

  @WorldAccess("write")
  @Get(":id/undo")
  @ApiOperation({ summary: "What undoing an entry would stop sharing" })
  async previewUndo(
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ): Promise<UndoPreview> {
    // A player's undo never changes who can read a section, and a refusal
    // here could tell them of one.
    if (await this.playerScope(viewer)) return { notices: [] };
    return this.auditLedger.previewUndo(viewer.project.id, id);
  }

  @WorldAccess("write")
  @Post(":id/undo")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Undo a ledger entry" })
  async undo(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ) {
    const player = await this.playerScope(viewer);
    const undone = await this.auditLedger.undo(
      viewer,
      id,
      auditContextFromUser(user),
      player && {
        userId: player.userId,
        ownCharacterIds: player.visibility.ownCharacters,
      },
    );
    // A player gets the entry as their history shows it (findOne), through
    // the same field allow-list.
    const [entry] = await this.auditLedger.withoutHiddenPronouns(
      viewer.project.id,
      [
        player
          ? await this.auditLedger.findById(
              viewer.project.id,
              undone.id,
              player,
            )
          : undone,
      ],
    );
    return { ...entry!, notices: undone.notices };
  }

  @WorldAccess("author")
  @Get(":id/restore")
  @ApiOperation({
    summary: "What restoring an entry's texts would do to secret sections",
  })
  previewRestore(
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ): Promise<RestorePreview> {
    return this.textRestore.preview(viewer.project.id, id);
  }

  @WorldAccess("author")
  @Post(":id/restore")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Restore the texts a ledger entry changed to how it left them",
  })
  async restore(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ) {
    const restored = await this.textRestore.restore(
      viewer.project.id,
      id,
      auditContextFromUser(user),
    );
    const [entry] = await this.auditLedger.withoutHiddenPronouns(
      viewer.project.id,
      [restored],
    );
    return { ...entry!, notices: restored.notices };
  }
}
