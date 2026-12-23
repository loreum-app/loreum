import {
  Controller,
  Post,
  Delete,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { auditContextFromUser } from "../audit/audit.types";
import { AddOrgMemberDto } from "../entities/dto/add-org-member.dto";
import { RelationshipsService } from "./relationships.service";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

/**
 * An organization's member routes. They sit under the entity paths but write
 * membership relationships, so they belong to this module: the entities
 * module can't depend on relationships, which depends on it.
 */
@ApiTags("Entities")
@Controller("projects/:projectSlug/entities/:slug/members")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class MembershipsController {
  constructor(private relationshipsService: RelationshipsService) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({
    summary: "Add a character to an organization as a membership relationship",
  })
  async addMember(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Body() dto: AddOrgMemberDto,
  ) {
    const { project } = viewer;
    return this.relationshipsService.addMembership(
      project.id,
      { organizationSlug: slug, ...dto },
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Delete(":characterSlug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      "Delete a character's membership in an organization; refused when there is more than one",
  })
  async removeMember(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Param("characterSlug") characterSlug: string,
  ) {
    const { project } = viewer;
    await this.relationshipsService.removeMembership(
      project.id,
      slug,
      characterSlug,
      auditContextFromUser(user),
    );
  }
}
