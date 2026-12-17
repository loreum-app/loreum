import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { StoryCutoffInterceptor } from "../projects/story-cutoff.interceptor";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { ProjectsService } from "../projects/projects.service";
import { isTargetModel, ReferencesService } from "./references.service";
import { TargetModel } from "./reference-index";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

function targetModelOf(value: string | undefined): TargetModel {
  if (!value || !isTargetModel(value)) {
    throw new BadRequestException(
      "targetModel must be one of Entity, LoreArticle, or TimelineEvent.",
    );
  }
  return value;
}

function requiredId(value: string | undefined): string {
  if (!value?.trim()) throw new BadRequestException("targetId is required.");
  return value;
}

function targetsOf(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

@ApiTags("References")
@Controller("projects/:slug/references")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ReferencesController {
  constructor(private references: ReferencesService) {}

  @WorldAccess("read")
  @Get("backlinks")
  @ApiOperation({
    summary: "Records whose text links to an entity, lore article, or event",
  })
  async backlinks(
    @Viewer() viewer: WorldViewer,
    @Query("targetModel") targetModel?: string,
    @Query("targetId") targetId?: string,
  ) {
    const { project } = viewer;
    return this.references.backlinks(
      project.id,
      targetModelOf(targetModel),
      requiredId(targetId),
      { includePrivate: true },
    );
  }

  @WorldAccess("read")
  @Get("unresolved")
  @ApiOperation({
    summary: "References that point at nothing, or at more than one thing",
  })
  async unresolved(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.references.unresolved(project.id);
  }

  @WorldAccess("read")
  @Get("resolve")
  @ApiOperation({ summary: "What written [[...]] targets refer to" })
  async resolve(
    @Viewer() viewer: WorldViewer,
    @Query("target") target?: string | string[],
  ) {
    const { project } = viewer;
    return this.references.resolve(
      project.id,
      targetsOf(target),
      { includeSecretNames: true },
      { suggest: true },
    );
  }
}

/** Read-only variants for public and unlisted worlds. Secrets never appear. */
@ApiTags("Public Wiki")
@Controller("worlds/:slug/references")
@WorldAccess("public")
@UseInterceptors(StoryCutoffInterceptor)
export class PublicReferencesController {
  constructor(
    private projects: ProjectsService,
    private references: ReferencesService,
  ) {}

  @Get("backlinks")
  @ApiOperation({ summary: "Records whose public text links to a target" })
  async backlinks(
    @Param("slug") slug: string,
    @Query("targetModel") targetModel?: string,
    @Query("targetId") targetId?: string,
  ) {
    const project = await this.projects.findPublicBySlug(slug);
    return this.references.backlinks(
      project.id,
      targetModelOf(targetModel),
      requiredId(targetId),
      { includePrivate: false },
    );
  }

  @Get("resolve")
  @ApiOperation({
    summary: "What written [[...]] targets refer to in a public world",
  })
  async resolve(
    @Param("slug") slug: string,
    @Query("target") target?: string | string[],
  ) {
    const project = await this.projects.findPublicBySlug(slug);
    return this.references.resolve(project.id, targetsOf(target), {
      includeSecretNames: false,
    });
  }
}
