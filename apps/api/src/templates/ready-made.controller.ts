import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { auditContextFromUser } from "../audit/audit.types";
import { User } from "../auth/decorators/user.decorator";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { AuthUser } from "../auth/types/jwt.types";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { AddReadyMadeTypesDto } from "./dto/add-ready-made-types.dto";
import { ReadyMadeService } from "./ready-made.service";

@ApiTags("Entity Types")
@Controller("projects/:projectSlug/ready-made-types")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ReadyMadeController {
  constructor(private readyMade: ReadyMadeService) {}

  // The species written on characters include those of hidden ones.
  @WorldAccess("read-all")
  @Get()
  @ApiOperation({
    summary: "List the ready-made types, and which of them the world has",
  })
  list(@Viewer() { project }: WorldViewer) {
    return this.readyMade.list(project.id);
  }

  @WorldAccess("author")
  @Post()
  @ApiOperation({
    summary:
      "Add ready-made types and the links between them, as one history entry",
  })
  add(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Body() dto: AddReadyMadeTypesDto,
  ) {
    return this.readyMade.add(project.id, dto, auditContextFromUser(user));
  }
}
