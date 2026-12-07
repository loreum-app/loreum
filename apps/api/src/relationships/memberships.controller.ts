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
import { ProjectsService } from "../projects/projects.service";
import { auditContextFromUser } from "../audit/audit.types";
import { AddOrgMemberDto } from "../entities/dto/add-org-member.dto";
import { RelationshipsService } from "./relationships.service";

/**
 * An organization's member routes. They sit under the entity paths but write
 * membership relationships, so they belong to this module: the entities
 * module can't depend on relationships, which depends on it.
 */
@ApiTags("Entities")
@Controller("projects/:projectSlug/entities/:slug/members")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class MembershipsController {
  constructor(
    private relationshipsService: RelationshipsService,
    private projectsService: ProjectsService,
  ) {}

  @Post()
  @ApiOperation({
    summary: "Add a character to an organization as a membership relationship",
  })
  async addOrgMember(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Body() dto: AddOrgMemberDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.relationshipsService.addMembership(
      project.id,
      { organizationSlug: slug, ...dto },
      auditContextFromUser(user),
    );
  }

  @Delete(":characterSlug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      "Delete a character's membership in an organization; refused when there is more than one",
  })
  async removeOrgMember(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Param("characterSlug") characterSlug: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    await this.relationshipsService.removeMembership(
      project.id,
      slug,
      characterSlug,
      auditContextFromUser(user),
    );
  }
}
