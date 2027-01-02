import {
  WORLD_KIND_RULES,
  type ProjectSummaryAttention,
  type ProjectSummaryWriting,
} from "@loreum/types";
import { shownTagWhere } from "../tags/tags.service";
import { countItemsByType } from "../entity-types/entity-types.service";
import { mapsShownTo } from "../maps/map-contents";
import { momentView } from "../knowledge/moment-view";
import { storedPlayersNow } from "../world-access/world-knowledge";
import { boundEventSelect } from "../timeline/period-bounds";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  checkCalendar,
  STANDARD_CALENDAR,
  TIMELINE_LIMIT,
  writtenLabel,
  type WorldCalendar,
} from "@loreum/references";
import type {
  CalendarDateChange,
  CalendarReview,
  ProjectVisibility,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { calendarMoves, placesDatesAgain } from "../timeline/calendar-change";
import {
  brokenPeriods,
  newlyBroken,
  placeDatesAgain,
  type PlacedDates,
} from "../timeline/calendar-dates";
import { lockCalendar } from "../timeline/calendar-lock";
import {
  calendarReview,
  loadReaderView,
  readerChanges,
} from "../timeline/calendar-review";
import type { RequestedDate } from "../timeline/requested-date";
import { calendarUpTo, cutoffLabel, prepareCutoff } from "./story-cutoff";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import type { Visibility } from "../world-access/visibility";
import { EntitlementsService } from "../billing/entitlements.service";
import { PlanLimitsService } from "../billing/plan-limits.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import type { WorldViewer } from "../world-access/world-viewer";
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
import { AccessChanges } from "../collab/access-changes";
import {
  ImagesService,
  lockProjectImageObjectKeys,
} from "../images/images.service";
import {
  calendarLabels,
  customDateLabel,
  isZeroSide,
  statusCalendarOf,
  storedCalendar,
  timelineMode,
  YEAR_ZERO_OFFSET,
  type CalendarLabels,
  type StatusCalendar,
} from "../timeline/era-calendar";
import { calendarVersion } from "../timeline/calendar-version";

const READERS: Record<ProjectVisibility, number> = {
  PRIVATE: 0,
  UNLISTED: 1,
  PUBLIC: 2,
};

/** Whether `to` shows a world to fewer people than `from`. */
function showsLess(from: ProjectVisibility, to: ProjectVisibility): boolean {
  return READERS[to] < READERS[from];
}

/**
 * Deleting a world removes everything in it. Postgres checks each record's
 * links one by one, which takes about ten seconds for 20,000 records.
 */
const DELETE_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 120_000 };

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
  timelineCalendar: true,
  publicUntilDate: true,
  publicUntilValue: true,
  publicUntilWritten: true,
  mapRangeStart: true,
  mapRangeEnd: true,
} as const;

/**
 * The project columns a player receives from the project route: the fields
 * of the API's Project type that aren't for authors only, and the calendar
 * the timeline-config endpoint also gives them. A column added to the table
 * is not sent to players until it is listed here.
 */
export const PLAYER_PROJECT_FIELDS = [
  "id",
  "name",
  "slug",
  "description",
  "visibility",
  "theme",
  "ownerId",
  "usePronouns",
  "kind",
  "playersSeePartySheets",
  "playersSeeNpcSheets",
  "playersSeeStoryboard",
  "creditKind",
  "creditName",
  "creditUrl",
  "grandfathered",
  "readOnlySince",
  "createdAt",
  "updatedAt",
  ...(Object.keys(TIMELINE_CONFIG_SELECT) as Array<
    keyof typeof TIMELINE_CONFIG_SELECT
  >),
] as const satisfies ReadonlyArray<keyof WorldViewer["project"]>;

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
  timelineCalendar: unknown;
}): string {
  const { months, labels: yearLabels } = statusCalendarOf(project);
  if (months) return monthsDateGuide(months, yearLabels);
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
    'leave dateValue and endDateValue unset. When only the month or the year is known, set dateWritten (and endDateWritten) instead, e.g. "2071-03" or "2071"; never make up a day. ' +
    "Eras: startDate and endDate are calendar years, e.g. 2071." +
    range
  );
}

/** The date guide of a world with months of its own. */
function monthsDateGuide(months: WorldCalendar, labels: CalendarLabels) {
  const { parts, seasons } = months;
  const month = parts.find(({ kind, days }) => kind === "month" && days > 0)!;
  const inOrder = parts
    .map(
      ({ name, days, kind }) =>
        `${name} (${days} ${days === 1 ? "day" : "days"}${kind === "outside" ? ", outside the months" : ""})`,
    )
    .join(", ");
  const example = { precision: "part", year: 1182, partId: month.id } as const;
  const day = { ...example, precision: "day", day: 1 } as const;
  const season = seasons[0] ? `, "${seasons[0].name} 1182"` : "";
  return (
    `This world has a calendar of its own. Write dates as text in dateWritten (and endDateWritten for spans), only as exact as they are known: "1 ${month.name} 1182", "${month.name} 1182"${season}, or "1182". Never make up a day or a month. ` +
    `The year in order: ${inOrder}. ` +
    (seasons.length
      ? `Seasons, named by the year they begin in: ${seasons.map(({ name }) => name).join(", ")}. `
      : "") +
    `Dates are shown as "${writtenLabel(months, day, labels)}". ` +
    "In what you read, dateValue is the position in years. " +
    "Eras: startWritten and endWritten take the same text."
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
    private config: AppConfig,
    private accessChanges: AccessChanges,
  ) {}

  /**
   * Without a `kind`, a world is a story. A job that may run twice gives the
   * new world's `id`, so that it can't make two.
   */
  async create(
    userId: string,
    dto: CreateProjectDto,
    audit?: AuditContext,
    id?: string,
  ) {
    const slug = await generateUniqueProjectSlug(this.prisma, dto.name);

    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await this.planLimits.assertRoomForWorld(tx, userId);
      const created = await tx.project.create({
        data: {
          id,
          name: dto.name,
          slug,
          description: dto.description?.trim() || null,
          visibility: dto.visibility,
          theme: dto.theme,
          kind: dto.kind,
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
  /** The world's overview, with counts of what the reader may see. */
  async getSummary(projectId: string, reader: Visibility) {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      include: { playersNowEvent: { select: boundEventSelect } },
    });
    const calendar = reader.hidden
      ? { ...project, ...calendarUpTo(project, reader.hidden) }
      : project;
    const storyboardShown = reader.readsStoryboard;
    const [
      byType,
      lore,
      events,
      eras,
      relationships,
      plotlines,
      works,
      tags,
      quests,
      maps,
      { entityTypes, untypedItems },
      writing,
      attention,
    ] = await Promise.all([
      this.prisma.entity.groupBy({
        by: ["type"],
        where: { projectId, ...reader.where.entity() },
        _count: { _all: true },
      }),
      this.prisma.loreArticle.count({
        where: { projectId, ...reader.where.lore() },
      }),
      this.prisma.timelineEvent.count({
        where: { projectId, ...reader.where.event() },
      }),
      this.prisma.era.count({ where: { projectId, ...reader.where.era() } }),
      this.prisma.relationship.count({
        where: { projectId, ...reader.where.relationship() },
      }),
      storyboardShown
        ? this.prisma.plotline.count({ where: { projectId } })
        : 0,
      storyboardShown ? this.prisma.work.count({ where: { projectId } }) : 0,
      this.prisma.tag.count({
        where: { projectId, ...shownTagWhere(reader) },
      }),
      this.prisma.quest.count({
        where: { projectId, ...reader.where.quest() },
      }),
      this.prisma.map.count({ where: { projectId, ...mapsShownTo(reader) } }),
      countItemsByType(this.prisma, projectId, reader),
      this.countWriting(projectId, reader),
      reader.audience === "author"
        ? this.countAttention(
            projectId,
            this.config.quests.enabled &&
              WORLD_KIND_RULES[project.kind].hasQuests,
          )
        : undefined,
    ]);
    const entities: Record<string, number> = {};
    for (const row of byType) entities[row.type] = row._count._all;

    return {
      name: project.name,
      slug: project.slug,
      description: project.description,
      visibility: project.visibility,
      theme: project.theme,
      kind: project.kind,
      timeline: {
        mode: project.timelineMode,
        start: project.timelineStart,
        end: calendar.timelineEnd,
        labelPrefix: project.timelineLabelPrefix,
        labelSuffix: project.timelineLabelSuffix,
        beforeZeroPrefix: project.timelineBeforeZeroPrefix,
        beforeZeroSuffix: project.timelineBeforeZeroSuffix,
        zeroSide: project.timelineZeroSide,
        publicUntil: cutoffLabel(project),
        calendar: statusCalendarOf(project).months,
        calendarVersion: calendarVersion(project),
        mapRange: storedMapRange(calendar),
        ...(reader.audience === "author" && {
          playersNow: momentView(
            storedPlayersNow(project),
            statusCalendarOf(project),
          ),
        }),
        dateGuide: timelineDateGuide(calendar),
      },
      counts: {
        entities,
        entityTypes,
        untypedItems,
        relationships,
        loreArticles: lore,
        timelineEvents: events,
        eras,
        plotlines,
        works,
        tags,
        quests,
        maps,
      },
      ...(writing && { writing }),
      ...(attention && { attention }),
    };
  }

  /**
   * Scenes and the words stored with them. A reader gets what the story pages
   * show them: the scenes they may see, words of published works only, and no
   * draft statuses. Undefined while they can't open the storyboard.
   */
  private async countWriting(
    projectId: string,
    reader: Visibility,
  ): Promise<ProjectSummaryWriting | undefined> {
    if (!reader.readsStoryboard) return undefined;
    if (reader.restricted) {
      const where = { projectId, ...reader.where.scene() };
      const [scenes, published] = await Promise.all([
        this.prisma.scene.count({ where }),
        this.prisma.scene.aggregate({
          where: { ...where, chapter: { work: { publishManuscript: true } } },
          _sum: { wordCount: true },
        }),
      ]);
      return { words: published._sum.wordCount ?? 0, scenes };
    }
    const byStatus = await this.prisma.scene.groupBy({
      by: ["draftStatus"],
      where: { projectId },
      _count: { _all: true },
      _sum: { wordCount: true },
    });
    const writing = {
      words: 0,
      scenes: 0,
      scenesByDraftStatus: { outline: 0, drafting: 0, revising: 0, final: 0 },
    };
    for (const { draftStatus, _count, _sum } of byStatus) {
      writing.words += _sum.wordCount ?? 0;
      writing.scenes += _count._all;
      writing.scenesByDraftStatus[draftStatus] = _count._all;
    }
    return writing;
  }

  /** What authors may want to finish; for authors only. */
  private async countAttention(
    projectId: string,
    hasQuests: boolean,
  ): Promise<ProjectSummaryAttention> {
    const [charactersWithoutDescription, questsWithoutGiver] =
      await Promise.all([
        this.prisma.entity.count({
          where: {
            projectId,
            type: "CHARACTER",
            OR: [{ description: null }, { description: "" }],
          },
        }),
        hasQuests
          ? this.prisma.quest.count({ where: { projectId, giverId: null } })
          : 0,
      ]);
    return { charactersWithoutDescription, questsWithoutGiver };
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

  async findPublicBySlug(slug: string) {
    const project = await this.prisma.project.findUnique({
      where: { slug },
    });

    if (!project || project.visibility === "PRIVATE") {
      throw new NotFoundException("Project not found");
    }

    return project;
  }

  /**
   * The project as this viewer reads it. Everyone sees whether open pages are
   * told of changes. A player otherwise gets the fields in
   * PLAYER_PROJECT_FIELDS. Authors get every column, and whether they can
   * create secret sections and secret map layers, so the editors offer them
   * only then.
   */
  view(viewer: WorldViewer, project: WorldViewer["project"]) {
    const liveUpdates = this.config.coEditing.enabled && {
      liveUpdates: true as const,
    };
    if (viewer.role === "PLAYER") {
      const fields = Object.fromEntries(
        PLAYER_PROJECT_FIELDS.map((field) => [field, project[field]]),
      ) as Pick<WorldViewer["project"], (typeof PLAYER_PROJECT_FIELDS)[number]>;
      return { ...fields, ...liveUpdates };
    }
    return {
      ...project,
      ...liveUpdates,
      secretSectionsEnabled: this.config.secretSections.enabled,
      coEditingEnabled: this.config.coEditing.enabled,
      secretMapLayersEnabled: this.config.mapLayers.enabled,
    };
  }

  async update(
    { project }: WorldViewer,
    dto: UpdateProjectDto,
    audit?: AuditContext,
  ) {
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
    // Pages that players have open are read again with the new setting.
    const tellOpenPages = async () => {
      if (dto.playersSeeStoryboard !== undefined) {
        await this.accessChanges.publish({ projectId: project.id });
      }
    };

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
      await tellOpenPages();
      return updated;
    }

    // The owner of a read-only world can still show it to fewer people.
    const onlyVisibility =
      Object.keys(data).length === 1 && Object.keys(plain).length === 0
        ? dto.visibility
        : undefined;
    const updated = await this.auditLedger.transact(
      audit,
      async (tx, ledger) => {
        if (onlyVisibility) await ledger.allowReadOnly(project.id);
        const before = await ledger.capture(
          project.id,
          "Project",
          project.id,
          "update",
        );
        if (onlyVisibility) {
          const current = await tx.project.findUniqueOrThrow({
            where: { id: project.id },
            select: { visibility: true, readOnlySince: true },
          });
          if (!showsLess(current.visibility, onlyVisibility)) {
            this.entitlements.assertNotReadOnly(current);
          }
        }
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
    await tellOpenPages();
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
  async delete({ project }: WorldViewer) {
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
      }, DELETE_TRANSACTION_OPTIONS);
    await this.accessChanges.publish({ projectId: project.id });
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
    await this.planLimits.reconcile(project.ownerId);
  }

  /**
   * Saves the world's calendar settings. A change of its months places every
   * date in the new calendar. When that shortens dates or changes what readers
   * see, it is refused with its review, unless `acceptedPreview` is that
   * review's digest. Periods that would end before they start, and
   * memberships that would overlap, always refuse it. So does a calendar made
   * from another one than the world has now.
   */
  async saveTimelineConfig(
    { project }: WorldViewer,
    config: TimelineConfigInput,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await lockCalendar(
        tx,
        project.id,
        setsCalendar(config) ? "alone" : "shared",
      );
      const before = await ledger.capture(
        project.id,
        "Project",
        project.id,
        "update",
      );
      const saved = await this.changeTimeline(tx, project.id, config);
      const { review } = saved;
      if (review?.endsBeforeStart.total) {
        throw calendarConflict(
          "periods_end_before_start",
          "The calendar wasn't changed, because some periods would end before they start. Change their dates first.",
          review,
        );
      }
      if (review?.overlaps.total) {
        throw calendarConflict(
          "memberships_overlap",
          "The calendar wasn't changed, because some memberships of the same character and organization would overlap. Change their dates first.",
          review,
        );
      }
      if (review?.digest && review.digest !== config.acceptedPreview) {
        throw calendarConflict(
          "calendar_review_needed",
          "The calendar wasn't changed, because the change shortens dates or changes what readers see. Send the digest of the review as acceptedPreview to accept it.",
          review,
        );
      }
      await ledger.record({
        projectId: project.id,
        operation: "UPDATE",
        model: "Project",
        targetId: project.id,
        before,
        calendarDates: {
          forUndo: saved.placed.forUndo,
          shortened: saved.placed.rewritten.length,
          replaced: saved.placed.replaced,
        },
      });
      return {
        ...saved.updated,
        calendarVersion: calendarVersion(saved.updated),
      };
    });
  }

  /**
   * What saving these settings would do to the world's dates and readers. The
   * change is made in a transaction that is then rolled back, so the review
   * can't differ from what a save does. It works on a snapshot of the world and
   * doesn't lock the calendar, so authors go on writing meanwhile. Only a change
   * to a date that it has placed waits for it.
   */
  async previewCalendar(
    { project }: WorldViewer,
    config: TimelineConfigInput,
  ): Promise<CalendarReview> {
    try {
      await this.auditLedger.transact(undefined, async (tx) => {
        await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`;
        await this.entitlements.assertProjectWritable(tx, project.id);
        const { review } = await this.changeTimeline(tx, project.id, config);
        throw new PreviewDone(review ?? NOTHING_TO_REVIEW);
      });
    } catch (err) {
      if (err instanceof PreviewDone) return err.review;
      throw err;
    }
    throw new Error("A calendar preview ended without its review.");
  }

  /** Changes the settings and, with new months, the world's dates. */
  private async changeTimeline(
    tx: Tx,
    projectId: string,
    config: TimelineConfigInput,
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
    const project = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    checkCalendarVersion(project, config);
    const calendar = checkedCalendar(project, config);
    const settings = {
      ...(config.timelineMode !== undefined && {
        timelineMode: config.timelineMode,
      }),
      timelineLabelPrefix: config.timelineLabelPrefix,
      timelineLabelSuffix: config.timelineLabelSuffix,
      timelineBeforeZeroPrefix: config.timelineBeforeZeroPrefix,
      timelineBeforeZeroSuffix: config.timelineBeforeZeroSuffix,
      timelineZeroSide: config.timelineZeroSide,
    };
    const next = {
      ...project,
      ...Object.fromEntries(
        Object.entries(settings).filter(([, value]) => value !== undefined),
      ),
      ...(calendar !== undefined && { timelineCalendar: calendar }),
    };
    // Checked against the calendar the world has after this change.
    const cutoff =
      config.publicUntil === undefined
        ? undefined
        : prepareCutoff(next, config.publicUntil ?? {});
    const from = statusCalendarOf(project);
    const to = statusCalendarOf(next);
    if (from.mode === "custom" && to.mode === "standard") {
      await assertErasFitStandard(tx, projectId);
    }
    const isPlacedAgain = placesDatesAgain(from, to);
    const moves = checkedMoves(from, to, config.dateChanges ?? []);
    const [periodsBefore, readersBefore] = isPlacedAgain
      ? [
          await brokenPeriods(tx, projectId, from),
          await loadReaderView(tx, projectId),
        ]
      : [null, null];

    const save = () =>
      tx.project.update({
        where: { id: projectId },
        data: {
          ...cutoff,
          ...settings,
          ...(calendar !== undefined && {
            timelineCalendar:
              calendar === null
                ? Prisma.DbNull
                : (calendar as unknown as Prisma.InputJsonObject),
          }),
          timelineStart: config.timelineStart,
          timelineEnd: config.timelineEnd,
          ...(mapRange !== undefined && {
            mapRangeStart: mapRange?.start ?? null,
            mapRangeEnd: mapRange?.end ?? null,
          }),
        },
        select: TIMELINE_CONFIG_SELECT,
      });
    if (!periodsBefore) {
      const placed: PlacedDates = {
        rewritten: [],
        forUndo: [],
        replaced: {},
      };
      return { updated: await save(), placed, review: null };
    }

    // The cutoff this request sets is written in the new calendar already, so
    // the world's dates are placed before it is saved.
    const placed = await placeDatesAgain(tx, projectId, { from, to, moves });
    const updated = await save();
    const review = await calendarReview(tx, projectId, to, {
      rewritten: placed.rewritten,
      broken: newlyBroken(
        periodsBefore,
        await brokenPeriods(tx, projectId, to),
      ),
      readers: readerChanges(
        readersBefore,
        await loadReaderView(tx, projectId),
      ),
      countsPlainNumbers: from.mode === "custom" && from.months === null,
    });
    return { updated, placed, review };
  }

  /**
   * Sets the world's public credit. A custom name and URL are kept only for
   * CUSTOM credits, so switching away clears them.
   */
  async saveCredit(
    { project }: WorldViewer,
    dto: UpdateWorldCreditDto,
    audit?: AuditContext,
  ) {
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

/** Settings of a world's timeline as sent. Omitted fields keep their value; null clears one. */
export interface TimelineConfigInput {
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
   * The months, weeks, seasons, and moons of a custom calendar (WorldCalendar
   * in @loreum/references), checked here. Null goes back to plain numbers.
   */
  timelineCalendar?: unknown;
  /**
   * The version (see calendarVersion) of the calendar that timelineCalendar
   * was made from. Needed to replace or remove a calendar.
   */
  calendarVersion?: string;
  /** What happens to the dates of months that timelineCalendar removes. */
  dateChanges?: CalendarDateChange[];
  /** The digest of the review that the author accepted. */
  acceptedPreview?: string;
  /**
   * The date up to which the public wiki shows the story (see
   * story-cutoff.ts); null shows everything.
   */
  publicUntil?: RequestedDate | null;
  /**
   * The range the relationship map's time slider opens at; null opens
   * it at the whole timeline.
   */
  mapRange?: { start: number; end: number } | null;
}

/** Carries a preview's review out of the transaction that it rolls back. */
class PreviewDone extends Error {
  constructor(readonly review: CalendarReview) {
    super("The calendar preview is done.");
  }
}

const NOTHING_TO_REVIEW: CalendarReview = {
  digest: null,
  dates: { total: 0, items: [] },
  endsBeforeStart: { total: 0, items: [] },
  overlaps: { total: 0, items: [] },
  readers: { total: 0, items: [] },
  plainDates: { total: 0, items: [] },
};

function calendarConflict(
  error: string,
  message: string,
  review: CalendarReview,
): ConflictException {
  return new ConflictException({ statusCode: 409, error, message, review });
}

/** Refuses the switch to the standard calendar while an era is too far from zero for it. */
async function assertErasFitStandard(tx: Tx, projectId: string) {
  const limit = TIMELINE_LIMIT.standard;
  const isTooFar = [{ lt: -limit }, { gt: limit }];
  const era = await tx.era.findFirst({
    where: {
      projectId,
      OR: isTooFar.flatMap((bound) => [
        { startDate: bound },
        { endDate: bound },
      ]),
    },
    orderBy: { startDate: "asc" },
    select: { name: true },
  });
  if (!era) return;
  throw new ConflictException(
    `The era "${era.name}" doesn't fit the standard calendar, whose eras start and end between -${limit} and ${limit}. Change its dates first.`,
  );
}

/** Refuses a calendar that was made from another one than the world has now. */
function checkCalendarVersion(
  project: { timelineMode: string; timelineCalendar: unknown },
  config: TimelineConfigInput,
): void {
  if (config.timelineCalendar === undefined) return;
  if (config.calendarVersion === undefined) {
    if (project.timelineCalendar === null) return;
    throw new BadRequestException(
      "To replace or remove this world's calendar, send the calendarVersion you read with it.",
    );
  }
  if (config.calendarVersion !== calendarVersion(project)) {
    throw new ConflictException({
      statusCode: 409,
      error: "calendar_changed",
      message:
        "Someone else changed this world's calendar since you read it, so nothing was saved. Read it again and make your change to the new one.",
    });
  }
}

/**
 * The calendar to store, or undefined to keep the stored one. An id is never
 * given to a second month, because dates name months by id.
 */
function checkedCalendar(
  project: { timelineMode: string; timelineCalendar: unknown },
  config: TimelineConfigInput,
): WorldCalendar | null | undefined {
  const mode = timelineMode(config.timelineMode ?? project.timelineMode);
  const sent = config.timelineCalendar;
  if (mode === "standard") {
    if (project.timelineCalendar !== null) {
      throw new ConflictException(
        "This world has a calendar of its own. Remove it first, by saving timelineCalendar as null, and then switch to the standard calendar.",
      );
    }
    if (sent != null) {
      throw new BadRequestException(
        'A calendar with its own months needs timelineMode "custom".',
      );
    }
    return undefined;
  }
  if (sent == null) return sent;
  const { calendar, problems } = checkCalendar(sent);
  if (!calendar) throw new BadRequestException(problems);
  const former =
    timelineMode(project.timelineMode) === "standard"
      ? STANDARD_CALENDAR
      : storedCalendar(project.timelineCalendar);
  if (former) {
    const known = new Set(calendarIds(former));
    const reused = calendarIds(calendar).some(
      (id) => !known.has(id) && Number(id.slice(1)) < former.nextId,
    );
    if (reused || calendar.nextId < former.nextId) {
      throw new BadRequestException(
        `New months, seasons, and moons need ids from ${former.nextId} on, and nextId can't go down, because dates may still name the ones that were removed.`,
      );
    }
  }
  return calendar;
}

const calendarIds = ({ parts, seasons, moons }: WorldCalendar) =>
  [...parts, ...seasons, ...moons].map(({ id }) => id);

/** Where the dates of removed months go, by the id of the removed month. */
function checkedMoves(
  from: StatusCalendar,
  to: StatusCalendar,
  changes: readonly CalendarDateChange[],
): ReadonlyMap<string, string> {
  const former = from.mode === "standard" ? STANDARD_CALENDAR : from.months;
  const has = (months: WorldCalendar | null, id: unknown) =>
    months?.parts.some((part) => part.id === id) ?? false;
  const seen = new Set<string>();
  for (const change of changes) {
    if (!has(former, change.from) || has(to.months, change.from)) {
      throw new BadRequestException(
        `dateChanges: "${change.from}" isn't a month that this change removes.`,
      );
    }
    if (change.to !== null && !has(to.months, change.to)) {
      throw new BadRequestException(
        `dateChanges: "${change.to}" isn't a month of the new calendar.`,
      );
    }
    if (seen.has(change.from)) {
      throw new BadRequestException(
        `dateChanges names "${change.from}" twice.`,
      );
    }
    seen.add(change.from);
  }
  return calendarMoves(changes);
}

/** Refuses a map range that doesn't start before its end. */
function checkedMapRange<R extends TimelineConfigInput["mapRange"]>(
  range: R,
): R {
  if (range && range.start >= range.end) {
    throw new BadRequestException(
      "mapRange needs a start and an end, both numbers, with the start before the end.",
    );
  }
  return range;
}

/** Whether saving these settings can change the calendar. */
const setsCalendar = (config: TimelineConfigInput) =>
  config.timelineCalendar !== undefined || config.timelineMode !== undefined;
