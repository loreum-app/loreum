import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { EntitlementsService } from "../billing/entitlements.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { CreateProjectDto } from "./dto/create-project.dto";
import { UpdateProjectDto } from "./dto/update-project.dto";
import { PLAIN_PROJECT_SETTINGS } from "./plain-settings";
import { UpdateWorldCreditDto } from "./dto/update-world-credit.dto";
import { generateUniqueProjectSlug } from "../common/utils/slug";
import { LiveCredentials } from "../throttle/live-credentials";
import { EventEmitter2 } from "@nestjs/event-emitter";
import {
  PURGE_IMAGE_CACHE_EVENT,
  PurgeImageCache,
} from "../images/edge-cache-purger";
import {
  ImagesService,
  lockProjectImageObjectKeys,
} from "../images/images.service";
import {
  calendarLabels,
  customDateLabel,
  isZeroSide,
} from "../timeline/era-calendar";

/** The project columns the timeline-config endpoint reads and writes. */
export const TIMELINE_CONFIG_SELECT = {
  timelineMode: true,
  timelineStart: true,
  timelineEnd: true,
  timelineLabelPrefix: true,
  timelineLabelSuffix: true,
  timelineBeforeZeroPrefix: true,
  timelineBeforeZeroSuffix: true,
  timelineZeroSide: true,
} as const;

/**
 * Tells API/MCP callers how to fill timeline date fields for this world. The
 * gantt reads different fields per mode (ISO `date` strings in standard mode,
 * numeric `dateValue` in custom mode), and nothing else in the payload says so.
 */
export function timelineDateGuide(project: {
  timelineMode: string;
  timelineStart: number | null;
  timelineEnd: number | null;
  timelineLabelPrefix: string | null;
  timelineLabelSuffix: string | null;
  timelineBeforeZeroPrefix: string | null;
  timelineBeforeZeroSuffix: string | null;
  timelineZeroSide: string;
}): string {
  if (project.timelineMode === "custom") {
    const range =
      project.timelineStart != null && project.timelineEnd != null
        ? ` between ${project.timelineStart} and ${project.timelineEnd}`
        : "";
    const labels = calendarLabels(project);
    const example = customDateLabel(project.timelineStart ?? 1000, labels);
    const zero =
      labels.beforeZeroPrefix !== null || labels.beforeZeroSuffix !== null
        ? ` Values below zero are labeled by their distance from zero (-19 is "${customDateLabel(-19, labels)}"), and 0 is labeled "${customDateLabel(0, labels)}".`
        : "";
    return (
      `Custom numeric calendar. Timeline events: set dateValue (and endDateValue for spans) to a number${range}; ` +
      `the gantt ignores the date string, so set date to the display label, e.g. "${example}". ` +
      "Eras: startDate and endDate are numbers on the same scale." +
      zero
    );
  }
  const range =
    project.timelineStart != null && project.timelineEnd != null
      ? ` Configured year range: ${project.timelineStart}–${project.timelineEnd}.`
      : "";
  return (
    "Standard (real-world) calendar. Timeline events: set date (and endDate for spans) to an ISO date, YYYY-MM-DD; " +
    "leave dateValue and endDateValue unset. Eras: startDate and endDate are calendar years, e.g. 2071." +
    range
  );
}

@Injectable()
export class ProjectsService {
  constructor(
    private prisma: PrismaService,
    private entitlements: EntitlementsService,
    private auditLedger: AuditLedgerService,
    private images: ImagesService,
    private liveCredentials: LiveCredentials,
    private events: EventEmitter2,
  ) {}

  async create(userId: string, dto: CreateProjectDto, audit?: AuditContext) {
    const { maxProjects } = await this.entitlements.limits(userId);
    if (maxProjects !== null) {
      const count = await this.prisma.project.count({
        where: { ownerId: userId },
      });
      if (count >= maxProjects) {
        throw new ForbiddenException(
          `Your plan allows ${maxProjects} project${maxProjects === 1 ? "" : "s"}. Upgrade to create more.`,
        );
      }
    }

    const slug = await generateUniqueProjectSlug(this.prisma, dto.name);

    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const created = await tx.project.create({
        data: {
          name: dto.name,
          slug,
          description: dto.description?.trim() || null,
          visibility: dto.visibility,
          theme: dto.theme,
          ownerId: userId,
        },
      });

      await ledger.record({
        projectId: created.id,
        operation: "CREATE",
        model: "Project",
        targetId: created.id,
      });

      return created;
    });
  }

  /**
   * Orientation payload for MCP clients: identity, timeline settings, and how
   * much content of each kind exists.
   */
  async getSummary(projectId: string) {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    const [byType, lore, events, eras, relationships, plotlines, works, tags] =
      await Promise.all([
        this.prisma.entity.groupBy({
          by: ["type"],
          where: { projectId },
          _count: { _all: true },
        }),
        this.prisma.loreArticle.count({ where: { projectId } }),
        this.prisma.timelineEvent.count({ where: { projectId } }),
        this.prisma.era.count({ where: { projectId } }),
        this.prisma.relationship.count({ where: { projectId } }),
        this.prisma.plotline.count({ where: { projectId } }),
        this.prisma.work.count({ where: { projectId } }),
        this.prisma.tag.count({ where: { projectId } }),
      ]);
    const entities: Record<string, number> = {};
    for (const row of byType) entities[row.type] = row._count._all;

    return {
      name: project.name,
      slug: project.slug,
      description: project.description,
      visibility: project.visibility,
      theme: project.theme,
      timeline: {
        mode: project.timelineMode,
        start: project.timelineStart,
        end: project.timelineEnd,
        labelPrefix: project.timelineLabelPrefix,
        labelSuffix: project.timelineLabelSuffix,
        beforeZeroPrefix: project.timelineBeforeZeroPrefix,
        beforeZeroSuffix: project.timelineBeforeZeroSuffix,
        zeroSide: project.timelineZeroSide,
        dateGuide: timelineDateGuide(project),
      },
      counts: {
        entities,
        relationships,
        loreArticles: lore,
        timelineEvents: events,
        eras,
        plotlines,
        works,
        tags,
      },
    };
  }

  async findAllByUser(userId: string) {
    return this.prisma.project.findMany({
      where: { ownerId: userId },
      orderBy: { updatedAt: "desc" },
    });
  }

  /**
   * A project's current slug. Renaming a project changes it, so an MCP tool
   * that addresses its world by slug reads it here instead of trusting the
   * slug its credential was issued for (a batch can rename and then edit).
   */
  async currentSlug(projectId: string): Promise<string> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { slug: true },
    });
    return project.slug;
  }

  async findBySlug(slug: string, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { slug },
    });

    if (!project) {
      throw new NotFoundException(`Project not found`);
    }

    this.assertOwner(project.ownerId, userId);
    return project;
  }

  async findPublicBySlug(slug: string) {
    const project = await this.prisma.project.findUnique({
      where: { slug },
    });

    if (!project || project.visibility === "PRIVATE") {
      throw new NotFoundException("Project not found");
    }

    return project;
  }

  async update(
    slug: string,
    userId: string,
    dto: UpdateProjectDto,
    audit?: AuditContext,
  ) {
    const project = await this.findBySlug(slug, userId);

    const data: Record<string, unknown> = {};
    if (dto.description !== undefined)
      data.description = dto.description.trim() || null;
    if (dto.visibility !== undefined) data.visibility = dto.visibility;

    if (dto.name !== undefined) {
      data.name = dto.name;
      data.slug = await generateUniqueProjectSlug(
        this.prisma,
        dto.name,
        project.id,
      );
    }

    const plain: Record<string, unknown> = {};
    for (const key of PLAIN_PROJECT_SETTINGS) {
      if (dto[key] !== undefined) plain[key] = dto[key];
    }
    // A plain setting alone writes no history entry.
    if (Object.keys(plain).length > 0 && Object.keys(data).length === 0) {
      return this.prisma.project.update({
        where: { id: project.id },
        data: plain,
      });
    }

    const updated = await this.auditLedger.transact(
      audit,
      async (tx, ledger) => {
        const before = await ledger.capture(
          project.id,
          "Project",
          project.id,
          "update",
        );
        const updated = await tx.project.update({
          where: { id: project.id },
          data: { ...data, ...plain },
        });

        await ledger.record({
          projectId: project.id,
          operation: "UPDATE",
          model: "Project",
          targetId: project.id,
          before,
        });

        return updated;
      },
    );
    // The world's images may be cached at the edge as public; a private
    // world's images must not be served from there any more.
    if (project.visibility !== "PRIVATE" && updated.visibility === "PRIVATE") {
      await this.purgeImagesOf(project.id);
    }
    return updated;
  }

  private async purgeImagesOf(projectId: string) {
    const images = await this.prisma.image.findMany({
      where: { projectId },
      select: { id: true },
    });
    this.events.emit(PURGE_IMAGE_CACHE_EVENT, {
      imageIds: images.map((image) => image.id),
    } satisfies PurgeImageCache);
  }

  /**
   * Deletes the project and every row it owns, then its uploaded image files
   * and their resized variants. Project deletion is not recorded in the
   * ledger and cannot be undone, so nothing can refer to those files
   * afterwards. The project's API keys and OAuth tokens are deleted with it
   * and leave the set of live credentials.
   */
  async delete(slug: string, userId: string) {
    const project = await this.findBySlug(slug, userId);

    const { objectKeys, credentialHashes, imageIds } =
      await this.prisma.$transaction(async (tx) => {
        const keys = await lockProjectImageObjectKeys(tx, project.id);
        // A public or unlisted world's images may be cached at the edge.
        const images =
          project.visibility === "PRIVATE"
            ? []
            : await tx.image.findMany({
                where: { projectId: project.id },
                select: { id: true },
              });
        const apiKeys = await tx.apiKey.findMany({
          where: { projectId: project.id },
          select: { keyHash: true },
        });
        const tokens = await tx.oAuthAccessToken.findMany({
          where: { connection: { projectId: project.id } },
          select: { tokenHash: true },
        });
        await tx.project.delete({ where: { id: project.id } });
        return {
          objectKeys: keys,
          credentialHashes: [
            ...apiKeys.map((k) => k.keyHash),
            ...tokens.map((t) => t.tokenHash),
          ],
          imageIds: images.map((image) => image.id),
        };
      });
    await this.liveCredentials.remove(credentialHashes);
    await this.images.deleteObjects(objectKeys);
    this.events.emit(PURGE_IMAGE_CACHE_EVENT, {
      imageIds,
    } satisfies PurgeImageCache);
  }

  async saveTimelineConfig(
    slug: string,
    userId: string,
    /** Omitted fields keep their value; null clears one. */
    config: {
      timelineMode?: string;
      timelineStart?: number | null;
      timelineEnd?: number | null;
      timelineLabelPrefix?: string | null;
      timelineLabelSuffix?: string | null;
      timelineBeforeZeroPrefix?: string | null;
      timelineBeforeZeroSuffix?: string | null;
      /** "before" or "after"; anything else is refused. */
      timelineZeroSide?: string;
    },
    audit?: AuditContext,
  ) {
    if (
      config.timelineZeroSide !== undefined &&
      !isZeroSide(config.timelineZeroSide)
    ) {
      throw new BadRequestException(
        'timelineZeroSide must be "before" or "after".',
      );
    }
    const project = await this.findBySlug(slug, userId);

    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        project.id,
        "Project",
        project.id,
        "update",
      );
      const updated = await tx.project.update({
        where: { id: project.id },
        data: {
          ...(config.timelineMode !== undefined && {
            timelineMode: config.timelineMode,
          }),
          timelineStart: config.timelineStart,
          timelineEnd: config.timelineEnd,
          timelineLabelPrefix: config.timelineLabelPrefix,
          timelineLabelSuffix: config.timelineLabelSuffix,
          timelineBeforeZeroPrefix: config.timelineBeforeZeroPrefix,
          timelineBeforeZeroSuffix: config.timelineBeforeZeroSuffix,
          timelineZeroSide: config.timelineZeroSide,
        },
        select: TIMELINE_CONFIG_SELECT,
      });

      await ledger.record({
        projectId: project.id,
        operation: "UPDATE",
        model: "Project",
        targetId: project.id,
        before,
      });

      return updated;
    });
  }

  /**
   * Sets the world's public credit. A custom name and URL are kept only for
   * CUSTOM credits, so switching away clears them.
   */
  async saveCredit(
    slug: string,
    userId: string,
    dto: UpdateWorldCreditDto,
    audit?: AuditContext,
  ) {
    const project = await this.findBySlug(slug, userId);
    const custom = dto.kind === "CUSTOM";

    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        project.id,
        "Project",
        project.id,
        "update",
      );
      const updated = await tx.project.update({
        where: { id: project.id },
        data: {
          creditKind: dto.kind,
          creditName: custom ? dto.name : null,
          creditUrl: custom ? (dto.url ?? null) : null,
        },
        select: { creditKind: true, creditName: true, creditUrl: true },
      });

      await ledger.record({
        projectId: project.id,
        operation: "UPDATE",
        model: "Project",
        targetId: project.id,
        before,
      });

      return {
        kind: updated.creditKind,
        name: updated.creditName,
        url: updated.creditUrl,
      };
    });
  }

  private assertOwner(ownerId: string, userId: string) {
    if (ownerId !== userId) {
      throw new ForbiddenException("You do not own this project");
    }
  }
}
