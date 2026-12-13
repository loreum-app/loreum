import { createHash } from "crypto";
import { Injectable, NotFoundException } from "@nestjs/common";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";

export const EXPORT_FORMAT = "loreum-export";
export const EXPORT_VERSION = 1;

/**
 * Everything a project holds, as stored: the owner's secrets are included,
 * so only the owner (or a key for this project) may request it. Images are
 * listed, not embedded; each has an immutable id, so a backup job downloads
 * only the ids it does not already have.
 */
@Injectable()
export class ProjectExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  /**
   * The export of one project and an ETag that changes only when its content
   * does (the export time is left out of it), so a repeating job can ask with
   * If-None-Match and get a 304 instead of the same bytes.
   */
  async exportProject(slug: string) {
    const project = await this.prisma.project.findUnique({
      where: { slug },
      include: { styleGuide: true },
    });
    if (!project) throw new NotFoundException("Project not found");
    const projectId = project.id;
    const inProject = { projectId };
    const byCreation = [{ createdAt: "asc" }, { id: "asc" }] as const;

    // One transaction at one isolation level, so every table is read from the
    // same snapshot and a write in the middle cannot tear the export.
    const [
      entities,
      itemTypes,
      entityFieldSchemas,
      builtInTypeAppearances,
      relationships,
      eras,
      timelineEvents,
      loreCategories,
      loreArticles,
      tags,
      plotlines,
      plotPoints,
      works,
      chapters,
      scenes,
      maps,
      images,
    ] = await this.prisma.$transaction(
      [
        this.prisma.entity.findMany({
          where: inProject,
          orderBy: [...byCreation],
          include: {
            character: true,
            location: true,
            organization: true,
            item: true,
            names: true,
            statuses: true,
            formerSlugs: true,
            gallery: true,
            entityTags: true,
          },
        }),
        this.prisma.itemType.findMany({
          where: inProject,
          orderBy: [...byCreation],
        }),
        this.prisma.entityFieldSchema.findMany({ where: inProject }),
        this.prisma.builtInTypeAppearance.findMany({ where: inProject }),
        this.prisma.relationship.findMany({
          where: inProject,
          orderBy: [...byCreation],
        }),
        this.prisma.era.findMany({
          where: inProject,
          orderBy: [...byCreation],
        }),
        this.prisma.timelineEvent.findMany({
          where: inProject,
          orderBy: [...byCreation],
          include: { entities: true },
        }),
        this.prisma.loreCategory.findMany({
          where: inProject,
          orderBy: [...byCreation],
        }),
        this.prisma.loreArticle.findMany({
          where: inProject,
          orderBy: [...byCreation],
          include: { entities: true, loreArticleTags: true },
        }),
        this.prisma.tag.findMany({ where: inProject, orderBy: { id: "asc" } }),
        this.prisma.plotline.findMany({
          where: inProject,
          orderBy: [...byCreation],
        }),
        this.prisma.plotPoint.findMany({
          where: { plotline: { projectId } },
          orderBy: [...byCreation],
          include: { entities: true },
        }),
        this.prisma.work.findMany({
          where: inProject,
          orderBy: [...byCreation],
        }),
        this.prisma.chapter.findMany({
          where: { work: { projectId } },
          orderBy: [...byCreation],
        }),
        this.prisma.scene.findMany({
          where: { chapter: { work: { projectId } } },
          orderBy: [...byCreation],
          include: { characters: true },
        }),
        this.prisma.map.findMany({
          where: inProject,
          orderBy: [...byCreation],
        }),
        this.prisma.image.findMany({
          where: inProject,
          orderBy: [...byCreation],
          select: {
            id: true,
            contentType: true,
            byteSize: true,
            width: true,
            height: true,
            createdAt: true,
          },
        }),
      ],
      { isolationLevel: "RepeatableRead" },
    );

    const data = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      project,
      entities,
      itemTypes,
      entityFieldSchemas,
      builtInTypeAppearances,
      relationships,
      eras,
      timelineEvents,
      loreCategories,
      loreArticles,
      tags,
      plotlines,
      plotPoints,
      works,
      chapters,
      scenes,
      maps,
      images: images.map((image) => ({
        ...image,
        url: this.config.imageUrl(image.id),
      })),
    };
    const etag = `"${createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 32)}"`;
    return { etag, body: { ...data, exportedAt: new Date().toISOString() } };
  }
}
