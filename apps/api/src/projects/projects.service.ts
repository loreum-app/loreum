import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import { cutoffLabel, prepareCutoff } from "./story-cutoff";
import { PrismaService } from "../prisma/prisma.service";
import { EntitlementsService } from "../billing/entitlements.service";
import { PlanLimitsService } from "../billing/plan-limits.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { WikiRevalidationService } from "../wiki-revalidation/wiki-revalidation.service";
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
  YEAR_ZERO_OFFSET,
  type CalendarLabels,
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
  publicUntilDate: true,
  publicUntilValue: true,
  mapRangeStart: true,
  mapRangeEnd: true,
} as const;

/** How to reach the side of year 0 that the value 0 is not on. */
function yearZeroSides(labels: CalendarLabels): string {
  const otherValue =
    labels.zeroSide === "before" ? YEAR_ZERO_OFFSET : -YEAR_ZERO_OFFSET;
  return (
    `Year 0 has two sides: 0 is "${customDateLabel(0, labels)}" and ${otherValue} is "${customDateLabel(otherValue, labels)}". ` +
    `Give an event ${otherValue} to place it in "${customDateLabel(otherValue, labels)}".`
  );
}

/** The range the relationship map opens at, or null when the owner set none. */
export function storedMapRange(project: {
  mapRangeStart: number | null;
  mapRangeEnd: number | null;
}): { start: number; end: number } | null {
  return project.mapRangeStart !== null && project.mapRangeEnd !== null
    ? { start: project.mapRangeStart, end: project.mapRangeEnd }
    : null;
}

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
        ? ` (the timeline is configured for ${project.timelineStart} to ${project.timelineEnd}; an event outside that range is allowed and the chart widens to show it)`
        : "";
    const labels = calendarLabels(project);
    const example = customDateLabel(project.timelineStart ?? 1000, labels);
    const zero =
      labels.beforeZeroPrefix !== null || labels.beforeZeroSuffix !== null
        ? ` Values below zero are labeled by their distance from zero (-19 is "${customDateLabel(-19, labels)}"). ` +
          yearZeroSides(labels)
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
    private planLimits: PlanLimitsService,
    private auditLedger: AuditLedgerService,
    private images: ImagesService,
    private wikiRevalidation: WikiRevalidationService,
    private liveCredentials: LiveCredentials,
    private events: EventEmitter2,
  ) {}

  async create(userId: string, dto: CreateProjectDto, audit?: AuditContext) {
    const { maxProjects } = await this.entitlements.limits(userId);
    if (maxProjects !== null) {
      // Worlds made before billing started never count (see grandfathered).
      const count = await this.prisma.project.count({
        where: { ownerId: userId, grandfathered: false },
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
          // Billing has not started, so this world stays outside plan
          // limits for good, like every world made before billing.
          grandfathered: !this.entitlements.enabled,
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
        publicUntil: cutoffLabel(project),
        mapRange: storedMapRange(project),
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

  /**
   * The project with this slug if userId owns it. Another account's project
   * gets the same 404 as a slug that does not exist, so a private world's
   * slug reveals nothing.
   */
  async findBySlug(slug: string, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { slug },
    });

    if (!project || project.ownerId !== userId) {
      throw new NotFoundException("Project not found");
    }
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
    // The ledger asks the wiki to refresh the project as it is after the
    // change; pages under the old slug, or of a world that just left the
    // wiki, need their own request.
    const refreshFormerWikiPages =
      project.visibility !== "PRIVATE"
        ? () => void this.wikiRevalidation.worldChanged(project.slug)
        : () => {};

    // A plain setting alone writes no history entry.
    if (Object.keys(plain).length > 0 && Object.keys(data).length === 0) {
      const updated = await this.prisma.$transaction(async (tx) => {
        await this.entitlements.assertProjectWritable(tx, project.id);
        return tx.project.update({
          where: { id: project.id },
          data: plain,
        });
      });
      refreshFormerWikiPages();
      return updated;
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
    refreshFormerWikiPages();
    // A change to private is announced by the ledger after commit (see
    // AuditLedgerService), which also covers undo.
    return updated;
  }

  /**
   * Deletes the project and every row it owns, then its uploaded image files
   * and their resized variants. Project deletion is not recorded in the
   * ledger and cannot be undone, so nothing can refer to those files
   * afterwards. The project's API keys and OAuth tokens are deleted with it
   * and leave the set of live credentials. A read-only world can be deleted
   * too: that is one way back within a plan's world limit.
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
    if (project.visibility !== "PRIVATE") {
      void this.wikiRevalidation.worldChanged(project.slug);
    }
    await this.images.deleteObjects(objectKeys);
    this.events.emit(PURGE_IMAGE_CACHE_EVENT, {
      imageIds,
    } satisfies PurgeImageCache);
    // Deleting a world can bring an account within its plan's world limit,
    // which makes its read-only worlds editable again.
    await this.planLimits.reconcile(userId);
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
      /**
       * The date up to which the public wiki shows the story (see
       * story-cutoff.ts); null shows everything.
       */
      publicUntil?: { date?: string | null; dateValue?: number | null } | null;
      /**
       * The range the relationship map's time slider opens at; null opens
       * it at the whole timeline.
       */
      mapRange?: { start: number; end: number } | null;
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
    const mapRange = checkedMapRange(config.mapRange);
    const project = await this.findBySlug(slug, userId);
    // Checked against the calendar the world has after this change.
    const cutoff =
      config.publicUntil === undefined
        ? undefined
        : prepareCutoff(
            {
              ...project,
              ...(config.timelineMode !== undefined && {
                timelineMode: config.timelineMode,
              }),
            },
            config.publicUntil ?? {},
          );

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
          ...cutoff,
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
          ...(mapRange !== undefined && {
            mapRangeStart: mapRange?.start ?? null,
            mapRangeEnd: mapRange?.end ?? null,
          }),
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
}

/**
 * A map range as sent: left out, null, or a start before its end, both
 * finite numbers. The REST body isn't typed by a DTO, so shapes are checked.
 */
function checkedMapRange(
  range: unknown,
): { start: number; end: number } | null | undefined {
  if (range === undefined || range === null) return range;
  const start: unknown =
    typeof range === "object" && "start" in range ? range.start : undefined;
  const end: unknown =
    typeof range === "object" && "end" in range ? range.end : undefined;
  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start >= end
  ) {
    throw new BadRequestException(
      "mapRange needs a start and an end, both numbers, with the start before the end.",
    );
  }
  return { start, end };
}
