import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import type { FamilyTreePayload } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { FamilyTreeService } from "./family-tree.service";

@ApiTags("Family tree")
@Controller("projects/:projectSlug/family-tree")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class FamilyTreeController {
  constructor(private familyTree: FamilyTreeService) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({
    summary:
      "A world's family relationships and the characters they connect, as the viewer may see them",
  })
  async get(@Viewer() viewer: WorldViewer): Promise<FamilyTreePayload> {
    return this.familyTree.build(viewer.project, await viewer.visibility());
  }
}
