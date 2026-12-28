import { eventDatesSelect } from "../timeline/era-calendar";
import { createHash } from "crypto";
import { withCastNamesAndAges } from "../entities/entity-moments";
import {
  assertDistinct,
  assertSetsOrChanges,
  changedList,
  dropFromOthers,
  onlyChangesEntries,
  promoteAfterDelete,
  promoteOtherMains,
  sceneListsInclude,
  withSceneLists,
  writeSceneLocations,
  writeScenePlotlines,
  writeScenePovs,
} from "./scene-lists";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { countWords } from "@loreum/references";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { assertAsExpected } from "../audit/expected-values";
import { lockRecord, Tx } from "../audit/record-snapshot";
import { generateUniqueSlug } from "../common/utils/slug";
import { PROSE_MAX } from "../common/prose-limits";
import {
  assertSceneInProject,
  assertTimelineEventInProject,
} from "../common/utils/project-refs";
import {
  resolveEntitySlug,
  resolveEntitySlugs,
} from "../common/utils/resolve-slugs";
import { CreatePlotlineDto } from "./dto/create-plotline.dto";
import { CreatePlotPointDto } from "./dto/create-plot-point.dto";
import { CreateWorkDto } from "./dto/create-work.dto";
import { CreateChapterDto } from "./dto/create-chapter.dto";
import { CreateSceneDto } from "./dto/create-scene.dto";
import { UpdatePlotlineDto } from "./dto/update-plotline.dto";
import { UpdatePlotPointDto } from "./dto/update-plot-point.dto";
import { UpdateWorkDto } from "./dto/update-work.dto";
import { UpdateChapterDto } from "./dto/update-chapter.dto";
import { UpdateSceneDto } from "./dto/update-scene.dto";
import type { SceneDraftStatus } from "./dto/scene-draft-status";
import { assertCompleteOrder } from "./reorder";
import { SCENE_READING_ORDER, withScenePlaces } from "./scene-places";
import { readStoryGrid } from "./story-grid";
import { PlotStructuresService } from "./plot-structures.service";
import { AppConfig } from "../config/app.config";
import { resolveTargets } from "../references/reference-index";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type SceneCastSuggestion,
  type StoryGrid,
} from "@loreum/types";

/** Hex SHA-256 of a scene's content, as clients send it in baseContentHash. */
export function contentHash(content: string | null): string {
  return createHash("sha256")
    .update(content ?? "", "utf8")
    .digest("hex");
}

export interface ManuscriptWrite {
  content: string;
  /** "replace" swaps the whole text; "append" adds to the end. */
  mode: "replace" | "append";
  draftStatus?: SceneDraftStatus;
  /** The text it was written from; see UpdateSceneDto. */
  baseContentHash?: string;
}

/** Refuses a save that began from another text than the stored one. */
function assertSameContent(
  stored: string | null,
  baseContentHash: string | undefined,
): void {
  if (baseContentHash === undefined || contentHash(stored) === baseContentHash)
    return;
  throw new ConflictException(
    "This scene's text changed since you opened it, in another tab or through MCP. Copy your changes, reload the scene, and merge them.",
  );
}

const plotPointInclude = {
  scene: { select: { id: true, title: true } },
  timelineEvent: {
    select: { id: true, name: true, date: true, dateWritten: true },
  },
  entities: {
    include: {
      entity: { select: { id: true, name: true, slug: true, type: true } },
    },
  },
  location: { select: { id: true, name: true, slug: true, type: true } },
};

/** A cast member, with its item type for custom-typed items' routes. */
const castEntitySelect = {
  select: {
    id: true,
    name: true,
    slug: true,
    type: true,
    item: { select: { itemType: { select: { slug: true } } } },
  },
};

/**
 * A scene with each cast member's item type flattened to `itemTypeSlug`,
 * the shape lore articles use, so clients can build the member's route.
 */
function withCastRoutes<
  T extends {
    characters: {
      entity: { item: { itemType: { slug: string } | null } | null };
    }[];
  },
>(scene: T) {
  return {
    ...scene,
    characters: scene.characters.map(
      ({ entity: { item, ...entity }, ...c }) => ({
        ...c,
        entity: { ...entity, itemTypeSlug: item?.itemType?.slug ?? null },
      }),
    ),
  };
}

/** A scene's timeline event with the dates that place it, for cast ages. */
const sceneEventSelect = {
  select: {
    id: true,
    name: true,
    ...eventDatesSelect,
  },
};

const sceneInclude = {
  plotline: { select: { id: true, name: true, slug: true } },
  timelineEvent: sceneEventSelect,
  characters: {
    select: {
      entityId: true,
      role: true,
      isPov: true,
      entity: castEntitySelect,
    },
  },
  location: { select: { id: true, name: true, slug: true } },
  ...sceneListsInclude,
};

const workInclude = {
  chapters: {
    orderBy: { sequenceNumber: "asc" as const },
    include: { _count: { select: { scenes: true } } },
  },
};

/** Scene list fields: everything but the manuscript prose. */
const sceneListInclude = {
  plotline: { select: { id: true, name: true, slug: true } },
  timelineEvent: sceneEventSelect,
  characters: {
    select: {
      entityId: true,
      role: true,
      isPov: true,
      entity: castEntitySelect,
    },
  },
  location: { select: { id: true, name: true, slug: true } },
  ...sceneListsInclude,
};

@Injectable()
export class StoryboardService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private config: AppConfig,
    private structures: PlotStructuresService,
  ) {}

  // ── Overview ──

  async getOverview(projectId: string) {
    const [plotlines, works] = await Promise.all([
      this.prisma.plotline.findMany({
        where: { projectId },
        orderBy: { sortOrder: "asc" },
        include: {
          childPlotlines: { select: { id: true, name: true, slug: true } },
          _count: { select: { plotPoints: true } },
        },
      }),
      this.prisma.work.findMany({
        where: { projectId },
        orderBy: { releaseOrder: "asc" },
        include: {
          chapters: {
            orderBy: { sequenceNumber: "asc" },
            select: {
              id: true,
              title: true,
              sequenceNumber: true,
              _count: { select: { scenes: true } },
            },
          },
        },
      }),
    ]);

    const counts = await this.chapterWordCounts(
      this.prisma,
      works.flatMap((w) => w.chapters.map((c) => c.id)),
    );
    return {
      plotlines,
      works: works.map((work) => {
        const chapters = work.chapters.map((c) => ({
          ...c,
          wordCount: counts.get(c.id) ?? 0,
        }));
        return {
          ...work,
          chapters,
          wordCount: chapters.reduce((sum, c) => sum + c.wordCount, 0),
        };
      }),
    };
  }

  // ── Word counts ──

  /** Sum of scene word counts per chapter; chapters without scenes are absent. */
  private async chapterWordCounts(
    db: Tx,
    chapterIds: string[],
  ): Promise<Map<string, number>> {
    if (!chapterIds.length) return new Map();
    const sums = await db.scene.groupBy({
      by: ["chapterId"],
      where: { chapterId: { in: chapterIds } },
      _sum: { wordCount: true },
    });
    return new Map(sums.map((s) => [s.chapterId, s._sum.wordCount ?? 0]));
  }

  private async withWordCounts<W extends { chapters: { id: string }[] }>(
    db: Tx,
    work: W,
  ) {
    const counts = await this.chapterWordCounts(
      db,
      work.chapters.map((c) => c.id),
    );
    const chapters = work.chapters.map((c) => ({
      ...c,
      wordCount: counts.get(c.id) ?? 0,
    }));
    return {
      ...work,
      chapters,
      wordCount: chapters.reduce((sum, c) => sum + c.wordCount, 0),
    };
  }

  // ── Ordering locks ──
  // Every write of chapter or scene positions in a work takes the work's
  // outline lock, as a reorder and the undo of one do, so an undo's "is the
  // order unchanged?" check can't race a concurrent move. Plot points take
  // their plotline's.

  private lockWorkOutline(tx: Tx, projectId: string, workId: string) {
    return lockRecord(tx, {
      projectId,
      model: "WorkOutline",
      targetId: workId,
    });
  }

  private lockPlotlineOutline(tx: Tx, projectId: string, plotlineId: string) {
    return lockRecord(tx, {
      projectId,
      model: "PlotlineOutline",
      targetId: plotlineId,
    });
  }

  // ── Slug resolution ──

  /**
   * The ids a scene's list fields name, in order, or undefined for a list
   * that was left out. A list sent with its single-value field is refused.
   */
  private async sceneListIds(
    tx: Tx,
    projectId: string,
    dto: {
      locationSlug?: string | null;
      plotlineSlug?: string | null;
      povCharacterSlug?: string | null;
      locationSlugs?: string[];
      plotlineSlugs?: string[];
      povCharacterSlugs?: string[];
    },
  ) {
    const pairs = [
      ["locationSlugs", "locationSlug"],
      ["plotlineSlugs", "plotlineSlug"],
      ["povCharacterSlugs", "povCharacterSlug"],
    ] as const;
    for (const [list, single] of pairs) {
      if (dto[list] !== undefined && dto[single] !== undefined) {
        throw new BadRequestException(
          `Send either ${list} (every one) or ${single} (the main one), not both.`,
        );
      }
    }
    const resolve = async (
      field: string,
      slugs: string[] | undefined,
      one: (slug: string) => Promise<string>,
    ) => {
      if (slugs === undefined) return undefined;
      assertDistinct(field, slugs);
      const ids: string[] = [];
      for (const slug of slugs) ids.push(await one(slug));
      return ids;
    };
    return {
      locationIds: await resolve("locationSlugs", dto.locationSlugs, (slug) =>
        resolveEntitySlug(tx, projectId, slug, "locationSlugs", "LOCATION"),
      ),
      plotlineIds: await resolve("plotlineSlugs", dto.plotlineSlugs, (slug) =>
        this.plotlineIdBySlug(tx, projectId, slug, "plotlineSlugs"),
      ),
      povIds: await resolve(
        "povCharacterSlugs",
        dto.povCharacterSlugs,
        (slug) => resolveEntitySlug(tx, projectId, slug, "povCharacterSlugs"),
      ),
    };
  }

  private async plotlineIdBySlug(
    db: Tx,
    projectId: string,
    slug: string,
    field: string,
  ): Promise<string> {
    const plotline = await db.plotline.findUnique({
      where: { projectId_slug: { projectId, slug } },
      select: { id: true },
    });
    if (!plotline) {
      throw new BadRequestException(`${field} "${slug}" matches no plotline.`);
    }
    return plotline.id;
  }

  private locationIdBySlug(db: Tx, projectId: string, slug: string) {
    return resolveEntitySlug(db, projectId, slug, "locationSlug", "LOCATION");
  }

  // ── Plotlines ──

  /**
   * Creates a plotline, blank or with a plot point for each beat of a
   * structure. The points are part of the plotline's history entry, so one
   * undo removes them all.
   *
   * This and the other writes of plotlines and plot points also return the
   * history entry they recorded, or null when they recorded none.
   */
  async createPlotline(
    projectId: string,
    dto: CreatePlotlineDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const slug = await generateUniqueSlug(
        tx,
        "plotline",
        dto.name,
        projectId,
      );
      const parentPlotlineId = dto.parentPlotlineSlug
        ? await this.plotlineIdBySlug(
            tx,
            projectId,
            dto.parentPlotlineSlug,
            "parentPlotlineSlug",
          )
        : undefined;
      const structure = await this.structures.chosen(tx, projectId, dto);

      const created = await tx.plotline.create({
        data: {
          projectId,
          name: dto.name,
          slug,
          description: dto.description,
          thematicStatement: dto.thematicStatement,
          parentPlotlineId,
          structureName: structure?.name,
        },
        include: { childPlotlines: true },
      });

      const operationId = await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Plotline",
        targetId: created.id,
        opensOperation: structure !== null,
      });

      const plotPoints = [];
      for (const [index, beat] of (structure?.beats ?? []).entries()) {
        const point = await tx.plotPoint.create({
          data: {
            projectId,
            plotlineId: created.id,
            sequenceNumber: index + 1,
            title: beat.name,
            label: beat.name,
            guidance: beat.guidance,
            targetPosition: beat.targetPosition,
          },
          include: plotPointInclude,
        });
        await ledger.record({
          projectId,
          operation: "CREATE",
          model: "PlotPoint",
          targetId: point.id,
          operationId,
        });
        plotPoints.push(point);
      }

      return {
        plotline: {
          ...created,
          plotPoints: await withScenePlaces(tx, projectId, plotPoints),
        },
        historyEntryId: ledger.entryIdFor("Plotline", created.id) ?? null,
      };
    });
  }

  async findAllPlotlines(projectId: string) {
    return this.prisma.plotline.findMany({
      where: { projectId },
      orderBy: { sortOrder: "asc" },
      include: {
        childPlotlines: true,
        _count: { select: { plotPoints: true } },
      },
    });
  }

  async findPlotlineBySlug(
    projectId: string,
    slug: string,
    db: Tx = this.prisma,
  ) {
    const plotline = await db.plotline.findUnique({
      where: { projectId_slug: { projectId, slug } },
      include: {
        childPlotlines: true,
        parentPlotline: { select: { id: true, name: true, slug: true } },
        plotPoints: {
          orderBy: { sequenceNumber: "asc" },
          include: plotPointInclude,
        },
      },
    });
    if (!plotline) throw new NotFoundException("Plotline not found");
    return {
      ...plotline,
      plotPoints: await withScenePlaces(db, projectId, plotline.plotPoints),
    };
  }

  async updatePlotline(
    projectId: string,
    slug: string,
    dto: UpdatePlotlineDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const plotline = await this.plotlineToChange(tx, projectId, slug);
      const before = await ledger.capture(
        projectId,
        "Plotline",
        plotline.id,
        "update",
      );
      await assertAsExpected(dto.expected, () =>
        this.findPlotlineBySlug(projectId, slug, tx),
      );

      let newSlug = slug;
      if (dto.name && dto.name !== plotline.name) {
        newSlug = await generateUniqueSlug(tx, "plotline", dto.name, projectId);
      }

      const updated = await tx.plotline.update({
        where: { id: plotline.id },
        data: {
          ...(dto.name !== undefined && { name: dto.name, slug: newSlug }),
          ...(dto.description !== undefined && {
            description: dto.description,
          }),
          ...(dto.thematicStatement !== undefined && {
            thematicStatement: dto.thematicStatement,
          }),
        },
        include: {
          childPlotlines: true,
          plotPoints: {
            orderBy: { sequenceNumber: "asc" },
            include: plotPointInclude,
          },
        },
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Plotline",
        targetId: updated.id,
        before,
      });

      return {
        plotline: {
          ...updated,
          plotPoints: await withScenePlaces(tx, projectId, updated.plotPoints),
        },
        historyEntryId: ledger.entryIdFor("Plotline", updated.id) ?? null,
      };
    });
  }

  /** The plotline a write at this address changes. */
  private async plotlineToChange(tx: Tx, projectId: string, slug: string) {
    const plotline = await tx.plotline.findUnique({
      where: { projectId_slug: { projectId, slug } },
      select: { id: true, name: true },
    });
    if (!plotline) throw new NotFoundException("Plotline not found");
    return plotline;
  }

  async deletePlotline(projectId: string, slug: string, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const plotline = await this.plotlineToChange(tx, projectId, slug);
      const before = await ledger.capture(
        projectId,
        "Plotline",
        plotline.id,
        "delete",
      );

      // Scenes this was the main plotline of get their next one as main.
      const mainOf = await tx.scene.findMany({
        where: { plotlineId: plotline.id },
        select: { id: true },
      });
      await tx.plotline.delete({ where: { id: plotline.id } });

      const operationId = await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Plotline",
        targetId: plotline.id,
        before,
        opensOperation: mainOf.length > 0,
      });
      await promoteAfterDelete(
        tx,
        ledger,
        projectId,
        mainOf.map((scene) => scene.id),
        operationId,
      );
      return {
        historyEntryId: ledger.entryIdFor("Plotline", plotline.id) ?? null,
      };
    });
  }

  // ── Plot Points ──

  async createPlotPoint(
    projectId: string,
    plotlineSlug: string,
    dto: CreatePlotPointDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const plotline = await tx.plotline.findUnique({
        where: { projectId_slug: { projectId, slug: plotlineSlug } },
        select: { id: true },
      });
      if (!plotline) throw new NotFoundException("Plotline not found");
      await this.lockPlotlineOutline(tx, projectId, plotline.id);
      await assertSceneInProject(tx, projectId, dto.sceneId);
      await assertTimelineEventInProject(tx, projectId, dto.timelineEventId);

      const locationId = dto.locationSlug
        ? await this.locationIdBySlug(tx, projectId, dto.locationSlug)
        : undefined;
      const entityIds = await resolveEntitySlugs(
        tx,
        projectId,
        dto.entitySlugs,
        "entitySlugs",
      );

      // Without an explicit position the point goes after the current last
      // one; counting points would reuse a number after a deletion.
      let sequenceNumber = dto.sequenceNumber;
      if (sequenceNumber === undefined) {
        const last = await tx.plotPoint.aggregate({
          where: { plotlineId: plotline.id },
          _max: { sequenceNumber: true },
        });
        sequenceNumber = (last._max.sequenceNumber ?? 0) + 1;
      }

      const created = await tx.plotPoint.create({
        data: {
          projectId,
          plotlineId: plotline.id,
          sequenceNumber,
          title: dto.title,
          description: dto.description,
          label: dto.label,
          guidance: dto.guidance,
          targetPosition: dto.targetPosition,
          sceneId: dto.sceneId,
          timelineEventId: dto.timelineEventId,
          locationId,
          entities: {
            create: entityIds.map((entityId) => ({ entityId })),
          },
        },
        include: plotPointInclude,
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "PlotPoint",
        targetId: created.id,
      });

      const [withPlace] = await withScenePlaces(tx, projectId, [created]);
      return {
        plotPoint: withPlace!,
        historyEntryId: ledger.entryIdFor("PlotPoint", created.id) ?? null,
      };
    });
  }

  async updatePlotPoint(
    projectId: string,
    id: string,
    dto: UpdatePlotPointDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const point = await tx.plotPoint.findFirst({
        where: { id, plotline: { projectId } },
        select: { id: true, plotlineId: true },
      });
      if (!point) throw new NotFoundException("Plot point not found");
      const before = await ledger.capture(projectId, "PlotPoint", id, "update");
      await assertAsExpected(dto.expected, async () => {
        const row = await tx.plotPoint.findUniqueOrThrow({
          where: { id },
          include: plotPointInclude,
        });
        return (await withScenePlaces(tx, projectId, [row]))[0]!;
      });
      if (dto.sequenceNumber !== undefined) {
        await this.lockPlotlineOutline(tx, projectId, point.plotlineId);
      }
      await assertSceneInProject(tx, projectId, dto.sceneId);
      await assertTimelineEventInProject(tx, projectId, dto.timelineEventId);

      const data: Record<string, unknown> = {};
      if (dto.title !== undefined) data.title = dto.title;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.label !== undefined) data.label = dto.label;
      if (dto.guidance !== undefined) data.guidance = dto.guidance;
      if (dto.targetPosition !== undefined)
        data.targetPosition = dto.targetPosition;
      if (dto.sequenceNumber !== undefined)
        data.sequenceNumber = dto.sequenceNumber;
      if (dto.sceneId !== undefined) data.sceneId = dto.sceneId;
      if (dto.timelineEventId !== undefined)
        data.timelineEventId = dto.timelineEventId;

      if (dto.locationSlug !== undefined) {
        data.locationId =
          dto.locationSlug === null
            ? null
            : await this.locationIdBySlug(tx, projectId, dto.locationSlug);
      }

      if (dto.entitySlugs !== undefined) {
        const entityIds = await resolveEntitySlugs(
          tx,
          projectId,
          dto.entitySlugs,
          "entitySlugs",
        );
        await tx.plotPointEntity.deleteMany({ where: { plotPointId: id } });
        if (entityIds.length) {
          await tx.plotPointEntity.createMany({
            data: entityIds.map((entityId) => ({
              projectId,
              plotPointId: id,
              entityId,
            })),
          });
        }
      }

      const updated = await tx.plotPoint.update({
        where: { id },
        data,
        include: plotPointInclude,
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "PlotPoint",
        targetId: id,
        before,
      });

      const [withPlace] = await withScenePlaces(tx, projectId, [updated]);
      return {
        plotPoint: withPlace!,
        historyEntryId: ledger.entryIdFor("PlotPoint", updated.id) ?? null,
      };
    });
  }

  async deletePlotPoint(projectId: string, id: string, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const point = await tx.plotPoint.findFirst({
        where: { id, plotline: { projectId } },
        select: { id: true, plotlineId: true },
      });
      if (!point) throw new NotFoundException("Plot point not found");
      const before = await ledger.capture(projectId, "PlotPoint", id, "delete");
      await this.lockPlotlineOutline(tx, projectId, point.plotlineId);

      await tx.plotPoint.delete({ where: { id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "PlotPoint",
        targetId: id,
        before,
      });
      return { historyEntryId: ledger.entryIdFor("PlotPoint", id) ?? null };
    });
  }

  /**
   * Puts a plotline's plot points in the given order (numbered 1..n) as one
   * undoable change.
   */
  async reorderPlotPoints(
    projectId: string,
    plotlineSlug: string,
    plotPointIds: string[],
    audit?: AuditContext,
  ) {
    const historyEntryId = await this.auditLedger.transact(
      audit,
      async (tx, ledger) => {
        const plotline = await tx.plotline.findUnique({
          where: { projectId_slug: { projectId, slug: plotlineSlug } },
          select: { id: true },
        });
        if (!plotline) throw new NotFoundException("Plotline not found");
        const before = await ledger.capture(
          projectId,
          "PlotlineOutline",
          plotline.id,
          "update",
        );
        const points = await tx.plotPoint.findMany({
          where: { plotlineId: plotline.id },
          select: { id: true, sequenceNumber: true },
        });
        const ids = new Set(points.map((p) => p.id));
        assertCompleteOrder(plotPointIds, ids, ids, {
          one: "plot point",
          many: "plot points",
          parent: "plotline",
        });

        const position = new Map(points.map((p) => [p.id, p.sequenceNumber]));
        for (const [index, id] of plotPointIds.entries()) {
          if (position.get(id) === index + 1) continue;
          await tx.plotPoint.update({
            where: { id },
            data: { sequenceNumber: index + 1 },
          });
        }

        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: "PlotlineOutline",
          targetId: plotline.id,
          before,
        });
        return ledger.entryIdFor("PlotlineOutline", plotline.id) ?? null;
      },
    );
    return {
      plotline: await this.findPlotlineBySlug(projectId, plotlineSlug),
      historyEntryId,
    };
  }

  // ── Works ──

  async createWork(
    projectId: string,
    dto: CreateWorkDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const slug = await generateUniqueSlug(tx, "work", dto.title, projectId);

      const created = await tx.work.create({
        data: {
          projectId,
          title: dto.title,
          slug,
          chronologicalOrder: dto.chronologicalOrder,
          releaseOrder: dto.releaseOrder,
          synopsis: dto.synopsis,
          status: dto.status ?? "concept",
          format: dto.format,
        },
        include: { chapters: { orderBy: { sequenceNumber: "asc" } } },
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Work",
        targetId: created.id,
      });

      return created;
    });
  }

  async findAllWorks(projectId: string) {
    const works = await this.prisma.work.findMany({
      where: { projectId },
      orderBy: { releaseOrder: "asc" },
      include: {
        _count: { select: { chapters: true } },
        chapters: { select: { id: true } },
      },
    });
    const counts = await this.chapterWordCounts(
      this.prisma,
      works.flatMap((w) => w.chapters.map((c) => c.id)),
    );
    return works.map(({ chapters, ...work }) => ({
      ...work,
      wordCount: chapters.reduce((sum, c) => sum + (counts.get(c.id) ?? 0), 0),
    }));
  }

  /** A work with its chapters, each with its scene count and word count. */
  async findWorkBySlug(projectId: string, slug: string, db: Tx = this.prisma) {
    const work = await db.work.findUnique({
      where: { projectId_slug: { projectId, slug } },
      include: workInclude,
    });
    if (!work) throw new NotFoundException("Work not found");
    return this.withWordCounts(db, work);
  }

  /** A work's scenes against its characters, plotlines, and places. */
  async getStoryGrid(projectId: string, workSlug: string): Promise<StoryGrid> {
    return this.prisma.$transaction(
      (tx) =>
        readStoryGrid(tx, projectId, workSlug, {
          questsEnabled: this.config.quests.enabled,
        }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /**
   * A work's manuscript in reading order: chapters with their scenes' prose
   * and word counts, optionally one chapter only.
   */
  async getManuscript(projectId: string, workSlug: string, chapterId?: string) {
    const work = await this.prisma.work.findUnique({
      where: { projectId_slug: { projectId, slug: workSlug } },
      select: {
        id: true,
        title: true,
        slug: true,
        status: true,
        format: true,
        chapters: {
          ...(chapterId ? { where: { id: chapterId } } : {}),
          orderBy: { sequenceNumber: "asc" },
          select: {
            id: true,
            title: true,
            sequenceNumber: true,
            scenes: {
              orderBy: { sequenceNumber: "asc" },
              select: {
                id: true,
                title: true,
                sequenceNumber: true,
                draftStatus: true,
                wordCount: true,
                content: true,
              },
            },
          },
        },
      },
    });
    if (!work) throw new NotFoundException("Work not found");
    if (chapterId && !work.chapters.length) {
      throw new NotFoundException(
        `${WORK_FORMAT_RULES[work.format].part} not found`,
      );
    }
    const chapters = work.chapters.map((chapter) => ({
      ...chapter,
      wordCount: chapter.scenes.reduce((sum, s) => sum + s.wordCount, 0),
    }));
    return {
      ...work,
      chapters,
      wordCount: chapters.reduce((sum, c) => sum + c.wordCount, 0),
    };
  }

  async updateWork(
    projectId: string,
    slug: string,
    dto: UpdateWorkDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const work = await this.findWorkBySlug(projectId, slug, tx);
      const before = await ledger.capture(projectId, "Work", work.id, "update");
      await assertAsExpected(dto.expected, () =>
        this.findWorkBySlug(projectId, slug, tx),
      );

      let newSlug = slug;
      if (dto.title && dto.title !== work.title) {
        newSlug = await generateUniqueSlug(tx, "work", dto.title, projectId);
      }

      const updated = await tx.work.update({
        where: { id: work.id },
        data: {
          ...(dto.title !== undefined && { title: dto.title, slug: newSlug }),
          ...(dto.synopsis !== undefined && { synopsis: dto.synopsis }),
          ...(dto.status !== undefined && { status: dto.status }),
          ...(dto.format !== undefined && { format: dto.format }),
          ...(dto.publishManuscript !== undefined && {
            publishManuscript: dto.publishManuscript,
          }),
        },
        include: workInclude,
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Work",
        targetId: updated.id,
        before,
      });

      return this.withWordCounts(tx, updated);
    });
  }

  async deleteWork(projectId: string, slug: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const work = await this.findWorkBySlug(projectId, slug, tx);
      const before = await ledger.capture(projectId, "Work", work.id, "delete");

      await tx.work.delete({ where: { id: work.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Work",
        targetId: work.id,
        before,
      });
    });
  }

  // ── Chapters ──

  async createChapter(
    projectId: string,
    workSlug: string,
    dto: CreateChapterDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const work = await this.findWorkBySlug(projectId, workSlug, tx);
      await this.lockWorkOutline(tx, projectId, work.id);

      const created = await tx.chapter.create({
        data: {
          projectId,
          workId: work.id,
          title: dto.title,
          sequenceNumber: dto.sequenceNumber,
          notes: dto.notes,
        },
        include: { _count: { select: { scenes: true } } },
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Chapter",
        targetId: created.id,
      });

      return created;
    });
  }

  private async findChapter(db: Tx, projectId: string, id: string) {
    const chapter = await db.chapter.findFirst({
      where: { id, work: { projectId } },
    });
    if (!chapter) throw new NotFoundException("Chapter not found");
    return chapter;
  }

  async updateChapter(
    projectId: string,
    id: string,
    dto: UpdateChapterDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const chapter = await this.findChapter(tx, projectId, id);
      const before = await ledger.capture(projectId, "Chapter", id, "update");
      await assertAsExpected(dto.expected, () =>
        this.findChapter(tx, projectId, id),
      );
      if (dto.sequenceNumber !== undefined) {
        await this.lockWorkOutline(tx, projectId, chapter.workId);
      }

      const updated = await tx.chapter.update({
        where: { id },
        data: {
          ...(dto.title !== undefined && { title: dto.title }),
          ...(dto.sequenceNumber !== undefined && {
            sequenceNumber: dto.sequenceNumber,
          }),
          ...(dto.notes !== undefined && { notes: dto.notes }),
        },
        include: { _count: { select: { scenes: true } } },
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Chapter",
        targetId: id,
        before,
      });

      return updated;
    });
  }

  async deleteChapter(projectId: string, id: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const chapter = await this.findChapter(tx, projectId, id);
      const before = await ledger.capture(projectId, "Chapter", id, "delete");
      await this.lockWorkOutline(tx, projectId, chapter.workId);

      await tx.chapter.delete({ where: { id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Chapter",
        targetId: id,
        before,
      });
    });
  }

  /**
   * Puts a work's chapters in the given order (numbered 1..n) as one undoable
   * change.
   */
  async reorderChapters(
    projectId: string,
    workSlug: string,
    chapterIds: string[],
    audit?: AuditContext,
  ) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const work = await tx.work.findUnique({
        where: { projectId_slug: { projectId, slug: workSlug } },
        select: { id: true, format: true },
      });
      if (!work) throw new NotFoundException("Work not found");
      const before = await ledger.capture(
        projectId,
        "WorkOutline",
        work.id,
        "update",
      );
      const chapters = await tx.chapter.findMany({
        where: { workId: work.id },
        select: { id: true, sequenceNumber: true },
      });
      const ids = new Set(chapters.map((c) => c.id));
      assertCompleteOrder(chapterIds, ids, ids, {
        ...partNouns(work.format),
        parent: "work",
      });

      const position = new Map(chapters.map((c) => [c.id, c.sequenceNumber]));
      for (const [index, id] of chapterIds.entries()) {
        if (position.get(id) === index + 1) continue;
        await tx.chapter.update({
          where: { id },
          data: { sequenceNumber: index + 1 },
        });
      }

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "WorkOutline",
        targetId: work.id,
        before,
      });
    });
    return this.findWorkBySlug(projectId, workSlug);
  }

  /**
   * Puts a chapter's scenes in the given order (numbered 1..n) as one
   * undoable change. Listing a scene from another chapter of the same work
   * moves it here; the chapters it leaves are renumbered 1..n in their
   * existing order. Returns the chapter's scenes.
   */
  async reorderScenes(
    projectId: string,
    chapterId: string,
    sceneIds: string[],
    audit?: AuditContext,
  ) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const chapter = await this.findChapter(tx, projectId, chapterId);
      const before = await ledger.capture(
        projectId,
        "WorkOutline",
        chapter.workId,
        "update",
      );
      const scenes = await tx.scene.findMany({
        where: { chapter: { workId: chapter.workId } },
        select: { id: true, chapterId: true, sequenceNumber: true },
        orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
      });
      const { format } = await tx.work.findUniqueOrThrow({
        where: { id: chapter.workId },
        select: { format: true },
      });
      assertCompleteOrder(
        sceneIds,
        new Set(scenes.map((s) => s.id)),
        new Set(
          scenes.filter((s) => s.chapterId === chapterId).map((s) => s.id),
        ),
        {
          one: "scene",
          many: "scenes",
          parent: partNouns(format).one,
          scope: "work",
        },
      );

      const listed = new Set(sceneIds);
      const target = new Map<string, { chapterId: string; seq: number }>();
      sceneIds.forEach((id, index) =>
        target.set(id, { chapterId, seq: index + 1 }),
      );
      // Chapters that lose scenes close the gaps, keeping their order.
      const sources = new Set(
        scenes
          .filter((s) => listed.has(s.id) && s.chapterId !== chapterId)
          .map((s) => s.chapterId),
      );
      for (const source of sources) {
        scenes
          .filter((s) => s.chapterId === source && !listed.has(s.id))
          .forEach((s, index) =>
            target.set(s.id, { chapterId: source, seq: index + 1 }),
          );
      }

      for (const scene of scenes) {
        const next = target.get(scene.id);
        if (
          !next ||
          (next.chapterId === scene.chapterId &&
            next.seq === scene.sequenceNumber)
        ) {
          continue;
        }
        await tx.scene.update({
          where: { id: scene.id },
          data: { chapterId: next.chapterId, sequenceNumber: next.seq },
        });
      }

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "WorkOutline",
        targetId: chapter.workId,
        before,
      });
    });
    return this.findScenesByChapter(projectId, chapterId);
  }

  // ── Scenes ──

  async createScene(
    projectId: string,
    dto: CreateSceneDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const chapter = await this.findChapter(tx, projectId, dto.chapterId);
      await this.lockWorkOutline(tx, projectId, chapter.workId);
      await assertTimelineEventInProject(tx, projectId, dto.timelineEventId);

      const plotlineId = dto.plotlineSlug
        ? await this.plotlineIdBySlug(
            tx,
            projectId,
            dto.plotlineSlug,
            "plotlineSlug",
          )
        : undefined;
      const locationId = dto.locationSlug
        ? await this.locationIdBySlug(tx, projectId, dto.locationSlug)
        : undefined;
      const povEntityId = dto.povCharacterSlug
        ? await resolveEntitySlug(
            tx,
            projectId,
            dto.povCharacterSlug,
            "povCharacterSlug",
          )
        : undefined;
      const characterIds = await resolveEntitySlugs(
        tx,
        projectId,
        dto.characterSlugs,
        "characterSlugs",
      );
      const lists = await this.sceneListIds(tx, projectId, dto);
      const povIds = lists.povIds ?? (povEntityId ? [povEntityId] : []);

      const scene = await tx.scene.create({
        data: {
          projectId,
          chapterId: dto.chapterId,
          sequenceNumber: dto.sequenceNumber,
          title: dto.title,
          description: dto.description,
          content: dto.content,
          wordCount: countWords(dto.content),
          draftStatus: dto.draftStatus,
          styleNotes: dto.styleNotes,
          plotlineId,
          locationId,
          timelineEventId: dto.timelineEventId,
        },
      });

      await tx.sceneCharacter.createMany({
        data: [
          ...povIds.map((entityId) => ({
            projectId,
            sceneId: scene.id,
            entityId,
            isPov: true,
          })),
          ...characterIds
            .filter((entityId) => !povIds.includes(entityId))
            .map((entityId) => ({
              projectId,
              sceneId: scene.id,
              entityId,
              isPov: false,
            })),
        ],
      });
      if (lists.locationIds) {
        await writeSceneLocations(tx, projectId, scene.id, lists.locationIds);
      }
      if (lists.plotlineIds) {
        await writeScenePlotlines(tx, projectId, scene.id, lists.plotlineIds);
      }

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Scene",
        targetId: scene.id,
      });

      return scene;
    });
  }

  /**
   * One scene with its manuscript, its chapter and work, and the scenes
   * before and after it in the work's reading order (across chapters).
   */
  async findSceneById(projectId: string, id: string) {
    const scene = await this.prisma.scene.findFirst({
      where: { id, chapter: { work: { projectId } } },
      include: {
        ...sceneListInclude,
        chapter: {
          select: {
            id: true,
            title: true,
            sequenceNumber: true,
            work: {
              select: { id: true, title: true, slug: true, format: true },
            },
          },
        },
      },
    });
    if (!scene) throw new NotFoundException("Scene not found");

    const order = await this.prisma.scene.findMany({
      where: { chapter: { workId: scene.chapter.work.id } },
      orderBy: SCENE_READING_ORDER,
      select: { id: true, title: true, sequenceNumber: true },
    });
    const at = order.findIndex((s) => s.id === id);
    const [withCast] = await withCastNamesAndAges(
      this.prisma,
      projectId,
      [withCastRoutes(withSceneLists(scene))],
      { includeSecret: true },
    );
    return {
      ...withCast!,
      contentHash: contentHash(scene.content),
      castSuggestions: await this.castSuggestions(
        projectId,
        id,
        scene.characters,
      ),
      previousScene: order[at - 1] ?? null,
      nextScene: order[at + 1] ?? null,
    };
  }

  /**
   * The characters and items that a scene's text links to with [[...]] but
   * that are not in its cast, in the order the text first names them. The
   * cast is never changed from here: the author or client adds them.
   */
  private async castSuggestions(
    projectId: string,
    sceneId: string,
    cast: { entityId: string }[],
  ): Promise<SceneCastSuggestion[]> {
    const references = await this.prisma.contentReference.findMany({
      where: { sourceModel: "Scene", sourceId: sceneId },
      select: { target: true, field: true, position: true },
    });
    if (!references.length) return [];
    // The outline comes before the prose, then each field in text order.
    const fieldRank = (field: string) =>
      ["description", "content"].indexOf(field) + 1 || 3;
    references.sort(
      (a, b) =>
        fieldRank(a.field) - fieldRank(b.field) || a.position - b.position,
    );
    const targets = [...new Set(references.map((r) => r.target))];
    const resolved = await resolveTargets(this.prisma, projectId, targets, {
      includeSecretNames: true,
      includeQuests: this.config.quests.enabled,
    });
    const skip = new Set(cast.map((c) => c.entityId));
    const suggestions: SceneCastSuggestion[] = [];
    for (const target of targets) {
      const resolution = resolved.get(target);
      if (resolution?.status !== "resolved") continue;
      const { model, id, name, slug, kind } = resolution.target;
      if (model !== "Entity" || slug === null || skip.has(id)) continue;
      if (kind !== "CHARACTER" && kind !== "ITEM") continue;
      skip.add(id);
      suggestions.push({ id, name, slug, type: kind });
    }
    return suggestions;
  }

  /** A chapter's scenes in order, without their manuscript prose. */
  async findScenesByChapter(projectId: string, chapterId: string) {
    const scenes = await this.prisma.scene.findMany({
      where: { chapterId, chapter: { work: { projectId } } },
      orderBy: { sequenceNumber: "asc" },
      omit: { content: true },
      include: sceneListInclude,
    });
    return withCastNamesAndAges(
      this.prisma,
      projectId,
      scenes.map((scene) => withCastRoutes(withSceneLists(scene))),
      { includeSecret: true },
    );
  }

  /**
   * Every scene of a work without its prose, ordered by chapter and position,
   * so a client can show and rearrange the whole outline at once.
   */
  async findScenesByWork(projectId: string, workId: string) {
    const scenes = await this.prisma.scene.findMany({
      where: { chapter: { workId, work: { projectId } } },
      orderBy: SCENE_READING_ORDER,
      omit: { content: true },
      include: sceneListInclude,
    });
    return withCastNamesAndAges(
      this.prisma,
      projectId,
      scenes.map((scene) => withCastRoutes(withSceneLists(scene))),
      { includeSecret: true },
    );
  }

  private async findSceneParent(db: Tx, projectId: string, id: string) {
    const scene = await db.scene.findFirst({
      where: { id, chapter: { work: { projectId } } },
      select: { id: true, chapter: { select: { workId: true } } },
    });
    if (!scene) throw new NotFoundException("Scene not found");
    return { workId: scene.chapter.workId };
  }

  async updateScene(
    projectId: string,
    id: string,
    dto: UpdateSceneDto,
    audit?: AuditContext,
  ) {
    assertSetsOrChanges(dto);
    const entriesOnly = onlyChangesEntries(dto);
    const { updated, historyEntryId } = await this.auditLedger.transact(
      audit,
      async (tx, ledger) => {
        const { workId } = await this.findSceneParent(tx, projectId, id);
        const before = await ledger.capture(projectId, "Scene", id, "update");
        const sceneNow = async () => {
          const row = await tx.scene.findUniqueOrThrow({
            where: { id },
            include: sceneInclude,
          });
          const [shown] = await withCastNamesAndAges(
            tx,
            projectId,
            [withCastRoutes(withSceneLists(row))],
            { includeSecret: true },
          );
          return shown!;
        };
        await assertAsExpected(dto.expected, sceneNow, ["characters"]);
        if (dto.sequenceNumber !== undefined) {
          await this.lockWorkOutline(tx, projectId, workId);
        }
        if (dto.baseContentHash !== undefined) {
          // Read under the scene's lock, so no other save lands in between.
          const stored = await tx.scene.findUniqueOrThrow({
            where: { id },
            select: { content: true },
          });
          assertSameContent(stored.content, dto.baseContentHash);
        }
        await assertTimelineEventInProject(tx, projectId, dto.timelineEventId);

        const data: Record<string, unknown> = {};
        if (dto.title !== undefined) data.title = dto.title;
        if (dto.description !== undefined) data.description = dto.description;
        if (dto.content !== undefined) {
          data.content = dto.content;
          data.wordCount = countWords(dto.content);
        }
        if (dto.draftStatus !== undefined) data.draftStatus = dto.draftStatus;
        if (dto.styleNotes !== undefined) data.styleNotes = dto.styleNotes;
        if (dto.sequenceNumber !== undefined)
          data.sequenceNumber = dto.sequenceNumber;
        if (dto.timelineEventId !== undefined)
          data.timelineEventId = dto.timelineEventId;

        if (dto.plotlineSlug !== undefined) {
          data.plotlineId =
            dto.plotlineSlug === null
              ? null
              : await this.plotlineIdBySlug(
                  tx,
                  projectId,
                  dto.plotlineSlug,
                  "plotlineSlug",
                );
        }

        if (dto.locationSlug !== undefined) {
          data.locationId =
            dto.locationSlug === null
              ? null
              : await this.locationIdBySlug(tx, projectId, dto.locationSlug);
        }

        const lists = await this.sceneListIds(tx, projectId, dto);
        if (!entriesOnly) {
          await tx.scene.update({ where: { id }, data });
        }
        await dropFromOthers(tx, id, {
          locationId: data.locationId as string | null | undefined,
          plotlineId: data.plotlineId as string | null | undefined,
        });
        if (lists.locationIds) {
          await writeSceneLocations(tx, projectId, id, lists.locationIds);
        }
        if (lists.plotlineIds) {
          await writeScenePlotlines(tx, projectId, id, lists.plotlineIds);
        }
        if (lists.povIds) await writeScenePovs(tx, projectId, id, lists.povIds);
        let entriesChanged = await this.changeSceneLists(
          tx,
          projectId,
          id,
          dto,
        );
        // Clearing the main location or plotline makes the next one the main.
        if (data.locationId === null || data.plotlineId === null) {
          await promoteOtherMains(tx, [id]);
        }

        if (dto.povCharacterSlug !== undefined) {
          await tx.sceneCharacter.deleteMany({
            where: { sceneId: id, isPov: true },
          });
          if (dto.povCharacterSlug !== null) {
            const povId = await resolveEntitySlug(
              tx,
              projectId,
              dto.povCharacterSlug,
              "povCharacterSlug",
            );
            await tx.sceneCharacter.upsert({
              where: { sceneId_entityId: { sceneId: id, entityId: povId } },
              create: { projectId, sceneId: id, entityId: povId, isPov: true },
              update: { isPov: true },
            });
          }
        }

        if (dto.characterSlugs !== undefined) {
          const characterIds = await resolveEntitySlugs(
            tx,
            projectId,
            dto.characterSlugs,
            "characterSlugs",
          );
          await tx.sceneCharacter.deleteMany({
            where: { sceneId: id, isPov: false },
          });
          if (characterIds.length) {
            await tx.sceneCharacter.createMany({
              data: characterIds.map((entityId) => ({
                projectId,
                sceneId: id,
                entityId,
                isPov: false,
              })),
              skipDuplicates: true,
            });
          }
        }

        if (dto.addCharacterSlugs?.length) {
          // Added on top of the stored cast, so two people adding at once (or
          // an MCP edit in between) keep each other's additions. A POV
          // character stays the POV.
          const addedIds = await resolveEntitySlugs(
            tx,
            projectId,
            dto.addCharacterSlugs,
            "addCharacterSlugs",
          );
          const added = await tx.sceneCharacter.createMany({
            data: addedIds.map((entityId) => ({
              projectId,
              sceneId: id,
              entityId,
              isPov: false,
            })),
            skipDuplicates: true,
          });
          entriesChanged ||= added.count > 0;
        }
        if (dto.removeCharacterSlugs?.length) {
          const removedIds = await resolveEntitySlugs(
            tx,
            projectId,
            dto.removeCharacterSlugs,
            "removeCharacterSlugs",
          );
          const removed = await tx.sceneCharacter.deleteMany({
            where: { sceneId: id, entityId: { in: removedIds } },
          });
          entriesChanged ||= removed.count > 0;
        }

        // Adding what the scene has, or removing what it doesn't, is no
        // change to undo.
        if (!entriesOnly || entriesChanged) {
          if (entriesOnly) {
            await tx.scene.update({
              where: { id },
              data: { updatedAt: new Date() },
            });
          }
          await ledger.record({
            projectId,
            operation: "UPDATE",
            model: "Scene",
            targetId: id,
            before,
          });
        }

        // Read last, so the response reflects the character rows written above.
        const scene = await tx.scene.findUniqueOrThrow({
          where: { id },
          include: sceneInclude,
        });
        return {
          updated: {
            ...withCastRoutes(withSceneLists(scene)),
            contentHash: contentHash(scene.content),
          },
          historyEntryId: ledger.entryIdFor("Scene", id) ?? null,
        };
      },
    );
    const [withCast] = await withCastNamesAndAges(
      this.prisma,
      projectId,
      [updated],
      { includeSecret: true },
    );
    return {
      scene: {
        ...withCast!,
        // After the commit, so they reflect the saved text and cast.
        castSuggestions: await this.castSuggestions(
          projectId,
          id,
          updated.characters,
        ),
      },
      historyEntryId,
    };
  }

  /**
   * Adds and removes some of a scene's locations and plotlines, under the
   * scene's lock, so two people changing one scene keep each other's changes.
   */
  private async changeSceneLists(
    tx: Tx,
    projectId: string,
    id: string,
    dto: UpdateSceneDto,
  ): Promise<boolean> {
    const locations = await this.sceneListChange(
      dto,
      ["addLocationSlugs", "removeLocationSlugs"],
      (slug, field) =>
        resolveEntitySlug(tx, projectId, slug, field, "LOCATION"),
    );
    const plotlines = await this.sceneListChange(
      dto,
      ["addPlotlineSlugs", "removePlotlineSlugs"],
      (slug, field) => this.plotlineIdBySlug(tx, projectId, slug, field),
    );
    if (!locations && !plotlines) return false;
    let changed = false;
    const scene = await tx.scene.findUniqueOrThrow({
      where: { id },
      select: {
        locationId: true,
        plotlineId: true,
        settings: { orderBy: { position: "asc" }, select: { entityId: true } },
        arcs: { orderBy: { position: "asc" }, select: { plotlineId: true } },
      },
    });
    if (locations) {
      const current = [
        ...(scene.locationId ? [scene.locationId] : []),
        ...scene.settings.map(({ entityId }) => entityId),
      ];
      const next = changedList("addLocationSlugs", current, locations);
      if (next) await writeSceneLocations(tx, projectId, id, next);
      changed ||= next !== null;
    }
    if (plotlines) {
      const current = [
        ...(scene.plotlineId ? [scene.plotlineId] : []),
        ...scene.arcs.map(({ plotlineId }) => plotlineId),
      ];
      const next = changedList("addPlotlineSlugs", current, plotlines);
      if (next) await writeScenePlotlines(tx, projectId, id, next);
      changed ||= next !== null;
    }
    return changed;
  }

  /** The ids a pair of add and remove fields names, or null without either. */
  private async sceneListChange<Add extends string, Remove extends string>(
    dto: { [Field in Add | Remove]?: string[] },
    [add, remove]: [Add, Remove],
    resolve: (slug: string, field: string) => Promise<string>,
  ) {
    const idsOf = async (field: Add | Remove) => {
      const ids: string[] = [];
      for (const slug of dto[field] ?? []) ids.push(await resolve(slug, field));
      return ids;
    };
    const change = { added: await idsOf(add), removed: await idsOf(remove) };
    return change.added.length + change.removed.length > 0 ? change : null;
  }

  /**
   * Replaces or extends a scene's manuscript as one ledger entry. Append
   * reads the stored text under the scene's lock, so two appends never lose
   * each other's text. Returns the scene without its prose.
   */
  async writeManuscript(
    projectId: string,
    id: string,
    write: ManuscriptWrite,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await this.findSceneParent(tx, projectId, id);
      const before = await ledger.capture(projectId, "Scene", id, "update");
      const stored = await tx.scene.findUniqueOrThrow({
        where: { id },
        select: { content: true },
      });
      assertSameContent(stored.content, write.baseContentHash);
      const content =
        write.mode === "append" && stored.content
          ? `${stored.content.trimEnd()}\n\n${write.content.trimStart()}`
          : write.content;
      if (write.mode === "append" && content.length > PROSE_MAX) {
        throw new BadRequestException(
          `Appending this would make the manuscript ${content.length} characters long, over the limit of ${PROSE_MAX}. Shorten it or split the scene.`,
        );
      }
      await tx.scene.update({
        where: { id },
        data: {
          content,
          wordCount: countWords(content),
          ...(write.draftStatus !== undefined && {
            draftStatus: write.draftStatus,
          }),
        },
      });
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Scene",
        targetId: id,
        before,
      });
      return tx.scene.findUniqueOrThrow({
        where: { id },
        select: {
          id: true,
          title: true,
          draftStatus: true,
          wordCount: true,
          updatedAt: true,
        },
      });
    });
  }

  async deleteScene(projectId: string, id: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const { workId } = await this.findSceneParent(tx, projectId, id);
      const before = await ledger.capture(projectId, "Scene", id, "delete");
      await this.lockWorkOutline(tx, projectId, workId);

      await tx.scene.delete({ where: { id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Scene",
        targetId: id,
        before,
      });
    });
  }
}
