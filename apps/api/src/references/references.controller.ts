import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PublicVisibilityInterceptor } from "../projects/public-visibility.interceptor";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { ProjectsService } from "../projects/projects.service";
import { PrismaService } from "../prisma/prisma.service";
import { Visibility } from "../world-access/visibility";
import { isTargetModel, ReferencesService } from "./references.service";
import { TargetModel } from "./reference-index";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { Throttle } from "@nestjs/throttler";
import { auditContextFromUser } from "../audit/audit.types";
import { User } from "../auth/decorators/user.decorator";
import type { AuthUser } from "../auth/types/jwt.types";
import type { Response } from "express";
import { untilClientLeaves } from "../common/utils/until-client-leaves";
import { THROTTLE_TIERS, tierByRequest } from "../throttle/throttle-tiers";
import {
  DismissUnlinkedNameDto,
  LinkUnlinkedNamesDto,
  MAX_LINKED_RECORDS,
} from "./dto/unlinked-names.dto";
import { isSourceModel } from "./reference-index";
import { UnlinkedNamesService, type PlacesOf } from "./unlinked-names.service";
import type { Source } from "./unlinked-names";

function targetModelOf(value: string | undefined): TargetModel {
  if (!value || !isTargetModel(value)) {
    throw new BadRequestException(
      "targetModel must be one of Entity, LoreArticle, TimelineEvent, or Quest.",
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

/** Records given as "LoreArticle:<id>". */
function sourcesOf(value: string | string[] | undefined): Source[] | undefined {
  if (value === undefined) return undefined;
  const written = targetsOf(value);
  if (written.length > MAX_LINKED_RECORDS) {
    throw new BadRequestException(
      `Name at most ${MAX_LINKED_RECORDS} records in source.`,
    );
  }
  return written.map((record) => {
    const [model, id, ...rest] = record.split(":");
    if (!model || !isSourceModel(model) || !id || rest.length) {
      throw new BadRequestException(
        'source must name a record with texts, as in "LoreArticle:<id>".',
      );
    }
    return { model, id };
  });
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
    summary:
      "Records whose text links to an entity, lore article, event, or quest",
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
      await viewer.visibility(),
    );
  }

  // Broken links across the whole world are an author's to fix.
  @WorldAccess("read-all")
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
      await viewer.visibility(),
      // Suggestions name records the reader may not see.
      { suggest: viewer.role !== "PLAYER" },
    );
  }
}

/** Names written without a link. Only authors look for them and link them. */
@ApiTags("References")
@Controller("projects/:slug/references/unlinked")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
@Throttle(THROTTLE_TIERS.unlinkedNames)
export class UnlinkedNamesController {
  constructor(private unlinked: UnlinkedNamesService) {}

  @WorldAccess("read-all")
  @Throttle(THROTTLE_TIERS.unlinkedNamesOfWorld)
  @Get()
  @ApiOperation({
    summary:
      "Records whose names are written without a link, most places first",
  })
  summary(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.unlinked.summary(project.id, {
      userId: user.id,
      signal: untilClientLeaves(res),
    });
  }

  @WorldAccess("read-all")
  @Throttle(
    tierByRequest(({ query }) =>
      query.source === undefined
        ? THROTTLE_TIERS.unlinkedNamesOfWorld
        : THROTTLE_TIERS.unlinkedNames,
    ),
  )
  @Get("places")
  @ApiOperation({
    summary:
      "The places that name one record, or the names in some records' texts, without a link",
  })
  places(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Res({ passthrough: true }) res: Response,
    @Query("targetModel") targetModel?: string,
    @Query("targetId") targetId?: string,
    @Query("source") source?: string | string[],
    @Query("sharedName") sharedName?: string,
    @Query("name") name?: string,
    @Query("dismissed") dismissed?: string,
  ) {
    const of: PlacesOf = {
      sharedName: sharedName || undefined,
      name: name || undefined,
      sources: sourcesOf(source),
    };
    if (targetModel || targetId) {
      of.target = {
        model: targetModelOf(targetModel),
        id: requiredId(targetId),
      };
    }
    if (!of.target && !of.sources) {
      throw new BadRequestException("Say which record to look for or in.");
    }
    return this.unlinked.places(
      project.id,
      of,
      { dismissed: dismissed === "true" },
      { userId: user.id, signal: untilClientLeaves(res) },
    );
  }

  @WorldAccess("author")
  @Throttle(
    tierByRequest(({ body }: { body?: { all?: { sources?: unknown } } }) =>
      body?.all && !body.all.sources
        ? THROTTLE_TIERS.unlinkedNamesOfWorld
        : THROTTLE_TIERS.unlinkedNames,
    ),
  )
  @Post("link")
  @HttpCode(200)
  @ApiOperation({
    summary: "Link chosen places, or all of a kind, as one history entry",
  })
  link(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: LinkUnlinkedNamesDto,
  ) {
    return this.unlinked.link(project.id, dto, auditContextFromUser(user), {
      userId: user.id,
      signal: untilClientLeaves(res),
    });
  }

  @WorldAccess("author")
  @Put("dismissals")
  @ApiOperation({
    summary: "Say no to a place or a name, or take that back",
  })
  dismiss(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: DismissUnlinkedNameDto,
  ) {
    return this.unlinked.dismiss(project.id, dto, {
      userId: user.id,
      signal: untilClientLeaves(res),
    });
  }
}

/** Read-only variants for public and unlisted worlds. Secrets never appear. */
@ApiTags("Public Wiki")
@Controller("worlds/:slug/references")
@WorldAccess("public")
@UseInterceptors(PublicVisibilityInterceptor)
export class PublicReferencesController {
  constructor(
    private projects: ProjectsService,
    private references: ReferencesService,
    private prisma: PrismaService,
  ) {}

  private publicReader(projectId: string): Promise<Visibility> {
    return Visibility.load(this.prisma, projectId, { audience: "public" });
  }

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
      await this.publicReader(project.id),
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
    return this.references.resolve(
      project.id,
      targetsOf(target),
      await this.publicReader(project.id),
    );
  }
}
