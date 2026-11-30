import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { Tx } from "../audit/record-snapshot";
import { generateUniqueSlug } from "../common/utils/slug";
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

const plotPointInclude = {
  scene: { select: { id: true, title: true } },
  timelineEvent: { select: { id: true, name: true, date: true } },
  entities: {
    include: {
      entity: { select: { id: true, name: true, slug: true, type: true } },
    },
  },
  location: { select: { id: true, name: true, slug: true, type: true } },
};

const sceneInclude = {
  plotline: { select: { id: true, name: true, slug: true } },
  characters: {
    select: {
      entityId: true,
      role: true,
      isPov: true,
      entity: { select: { id: true, name: true, slug: true } },
    },
  },
  location: { select: { id: true, name: true, slug: true } },
};

const workInclude = {
  chapters: {
    orderBy: { sequenceNumber: "asc" as const },
    include: { _count: { select: { scenes: true } } },
  },
};

@Injectable()
export class StoryboardService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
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

    return { plotlines, works };
  }

  // ── Slug resolution ──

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

      const created = await tx.plotline.create({
        data: {
          projectId,
          name: dto.name,
          slug,
          description: dto.description,
          thematicStatement: dto.thematicStatement,
          parentPlotlineId,
        },
        include: { childPlotlines: true },
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Plotline",
        targetId: created.id,
      });

      return created;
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
    return plotline;
  }

  async updatePlotline(
    projectId: string,
    slug: string,
    dto: UpdatePlotlineDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const plotline = await this.findPlotlineBySlug(projectId, slug, tx);
      const before = await ledger.capture(
        projectId,
        "Plotline",
        plotline.id,
        "update",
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

      return updated;
    });
  }

  async deletePlotline(projectId: string, slug: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const plotline = await this.findPlotlineBySlug(projectId, slug, tx);
      const before = await ledger.capture(
        projectId,
        "Plotline",
        plotline.id,
        "delete",
      );

      await tx.plotline.delete({ where: { id: plotline.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Plotline",
        targetId: plotline.id,
        before,
      });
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
          plotlineId: plotline.id,
          sequenceNumber,
          title: dto.title,
          description: dto.description,
          label: dto.label,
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

      return created;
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
        select: { id: true },
      });
      if (!point) throw new NotFoundException("Plot point not found");
      const before = await ledger.capture(projectId, "PlotPoint", id, "update");
      await assertSceneInProject(tx, projectId, dto.sceneId);
      await assertTimelineEventInProject(tx, projectId, dto.timelineEventId);

      const data: Record<string, unknown> = {};
      if (dto.title !== undefined) data.title = dto.title;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.label !== undefined) data.label = dto.label;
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
            data: entityIds.map((entityId) => ({ plotPointId: id, entityId })),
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

      return updated;
    });
  }

  async deletePlotPoint(projectId: string, id: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const point = await tx.plotPoint.findFirst({
        where: { id, plotline: { projectId } },
        select: { id: true },
      });
      if (!point) throw new NotFoundException("Plot point not found");
      const before = await ledger.capture(projectId, "PlotPoint", id, "delete");

      await tx.plotPoint.delete({ where: { id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "PlotPoint",
        targetId: id,
        before,
      });
    });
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
    return this.prisma.work.findMany({
      where: { projectId },
      orderBy: { releaseOrder: "asc" },
      include: {
        _count: { select: { chapters: true } },
      },
    });
  }

  async findWorkBySlug(projectId: string, slug: string, db: Tx = this.prisma) {
    const work = await db.work.findUnique({
      where: { projectId_slug: { projectId, slug } },
      include: workInclude,
    });
    if (!work) throw new NotFoundException("Work not found");
    return work;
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

      return updated;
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

      const created = await tx.chapter.create({
        data: {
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
      await this.findChapter(tx, projectId, id);
      const before = await ledger.capture(projectId, "Chapter", id, "update");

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
      await this.findChapter(tx, projectId, id);
      const before = await ledger.capture(projectId, "Chapter", id, "delete");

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

  // ── Scenes ──

  async createScene(
    projectId: string,
    dto: CreateSceneDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await this.findChapter(tx, projectId, dto.chapterId);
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

      const scene = await tx.scene.create({
        data: {
          chapterId: dto.chapterId,
          sequenceNumber: dto.sequenceNumber,
          title: dto.title,
          description: dto.description,
          content: dto.content,
          styleNotes: dto.styleNotes,
          plotlineId,
          locationId,
          timelineEventId: dto.timelineEventId,
        },
      });

      await tx.sceneCharacter.createMany({
        data: [
          ...(povEntityId
            ? [{ sceneId: scene.id, entityId: povEntityId, isPov: true }]
            : []),
          ...characterIds
            .filter((entityId) => entityId !== povEntityId)
            .map((entityId) => ({ sceneId: scene.id, entityId, isPov: false })),
        ],
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Scene",
        targetId: scene.id,
      });

      return scene;
    });
  }

  async findSceneById(projectId: string, id: string) {
    const scene = await this.prisma.scene.findFirst({
      where: { id, chapter: { work: { projectId } } },
      include: {
        chapter: {
          select: {
            id: true,
            title: true,
            sequenceNumber: true,
            work: { select: { id: true, title: true, slug: true } },
          },
        },
        plotline: { select: { id: true, name: true, slug: true } },
        location: { select: { id: true, name: true, slug: true } },
        characters: {
          select: {
            role: true,
            isPov: true,
            entity: { select: { id: true, name: true, slug: true } },
          },
        },
      },
    });
    if (!scene) throw new NotFoundException("Scene not found");
    return scene;
  }

  async findScenesByChapter(projectId: string, chapterId: string) {
    return this.prisma.scene.findMany({
      where: { chapterId, chapter: { work: { projectId } } },
      orderBy: { sequenceNumber: "asc" },
      include: {
        plotline: { select: { id: true, name: true, slug: true } },
        timelineEvent: { select: { id: true, name: true, date: true } },
        characters: {
          select: {
            entityId: true,
            role: true,
            isPov: true,
            entity: { select: { id: true, name: true, slug: true } },
          },
        },
        location: { select: { id: true, name: true, slug: true } },
      },
    });
  }

  private async assertSceneExists(db: Tx, projectId: string, id: string) {
    const scene = await db.scene.findFirst({
      where: { id, chapter: { work: { projectId } } },
      select: { id: true },
    });
    if (!scene) throw new NotFoundException("Scene not found");
  }

  async updateScene(
    projectId: string,
    id: string,
    dto: UpdateSceneDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await this.assertSceneExists(tx, projectId, id);
      const before = await ledger.capture(projectId, "Scene", id, "update");
      await assertTimelineEventInProject(tx, projectId, dto.timelineEventId);

      const data: Record<string, unknown> = {};
      if (dto.title !== undefined) data.title = dto.title;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.content !== undefined) data.content = dto.content;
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

      await tx.scene.update({ where: { id }, data });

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
            create: { sceneId: id, entityId: povId, isPov: true },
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
              sceneId: id,
              entityId,
              isPov: false,
            })),
            skipDuplicates: true,
          });
        }
      }

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Scene",
        targetId: id,
        before,
      });

      // Read last, so the response reflects the character rows written above.
      return tx.scene.findUniqueOrThrow({
        where: { id },
        include: sceneInclude,
      });
    });
  }

  async deleteScene(projectId: string, id: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      await this.assertSceneExists(tx, projectId, id);
      const before = await ledger.capture(projectId, "Scene", id, "delete");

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
