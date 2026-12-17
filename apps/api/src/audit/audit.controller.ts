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
import { AuditLedgerService } from "./audit-ledger.service";
import { auditContextFromUser } from "./audit.types";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("History")
@Controller("projects/:projectSlug/history")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class AuditController {
  constructor(private auditLedger: AuditLedgerService) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List ledger entries for a project" })
  async findAll(
    @Viewer() viewer: WorldViewer,
    @Query("targetModel") targetModel?: string,
    @Query("targetId") targetId?: string,
    @Query("limit") limitStr?: string,
    @Query("offset") offsetStr?: string,
  ) {
    const { project } = viewer;
    const limit = Math.min(
      Math.max(parseInt(limitStr ?? "50", 10) || 50, 1),
      200,
    );
    const offset = Math.max(parseInt(offsetStr ?? "0", 10) || 0, 0);
    const { entries, total } = await this.auditLedger.findByProject(
      project.id,
      { targetModel, targetId, limit, offset },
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
      await this.auditLedger.findById(project.id, id),
    ]);
    return entry;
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
    const { project } = viewer;
    const [entry] = await this.auditLedger.withoutHiddenPronouns(project.id, [
      await this.auditLedger.undo(project.id, id, auditContextFromUser(user)),
    ]);
    return entry;
  }
}
