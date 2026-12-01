import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { Tx } from "../audit/record-snapshot";
import { resolveEntitySlugs } from "../common/utils/resolve-slugs";
import { AuditContext } from "../audit/audit.types";
import { CreateLoreArticleDto } from "./dto/create-lore-article.dto";
import { UpdateLoreArticleDto } from "./dto/update-lore-article.dto";
import { generateUniqueSlug } from "../common/utils/slug";

const articleInclude = {
  entities: {
    include: {
      entity: {
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
        },
      },
    },
  },
  loreArticleTags: {
    include: {
      tag: { select: { id: true, name: true, color: true } },
    },
  },
  parentArticle: { select: { id: true, title: true, slug: true } },
  childArticles: {
    select: { id: true, title: true, slug: true },
    orderBy: { title: "asc" as const },
  },
};

@Injectable()
export class LoreService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  async create(
    projectId: string,
    dto: CreateLoreArticleDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const slug = await generateUniqueSlug(
        tx,
        "loreArticle",
        dto.title,
        projectId,
      );
      const entityIds = await resolveEntitySlugs(
        tx,
        projectId,
        dto.entitySlugs,
        "entitySlugs",
      );
      const tagIds = await this.resolveTagNames(tx, projectId, dto.tags);
      const parentArticleId = dto.parentArticleSlug
        ? (await this.findParent(tx, projectId, dto.parentArticleSlug)).id
        : undefined;

      const created = await tx.loreArticle.create({
        data: {
          projectId,
          title: dto.title,
          slug,
          content: dto.content,
          category: dto.category,
          parentArticleId,
          entities: {
            create: entityIds.map((entityId) => ({ entityId })),
          },
          loreArticleTags: {
            create: tagIds.map((tagId) => ({ tagId })),
          },
        },
        include: articleInclude,
      });

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "LoreArticle",
        targetId: created.id,
      });

      return created;
    });
  }

  private async findParent(db: Tx, projectId: string, slug: string) {
    const parent = await db.loreArticle.findUnique({
      where: { projectId_slug: { projectId, slug } },
      select: { id: true },
    });
    if (!parent) {
      throw new BadRequestException(
        `parentArticleSlug "${slug}" matches no lore article.`,
      );
    }
    return parent;
  }

  async findAllByProject(
    projectId: string,
    filters?: { q?: string; category?: string; entity?: string },
  ) {
    const where: Record<string, unknown> = { projectId };

    if (filters?.category) {
      where.category = filters.category;
    }

    if (filters?.q) {
      where.title = { contains: filters.q, mode: "insensitive" };
    }

    if (filters?.entity) {
      where.entities = {
        some: { entity: { slug: filters.entity } },
      };
    }

    return this.prisma.loreArticle.findMany({
      where,
      orderBy: { title: "asc" },
      select: {
        id: true,
        title: true,
        slug: true,
        category: true,
        createdAt: true,
        updatedAt: true,
        parentArticle: { select: { id: true, title: true, slug: true } },
      },
    });
  }

  async findBySlug(projectId: string, slug: string, db: Tx = this.prisma) {
    const article = await db.loreArticle.findUnique({
      where: { projectId_slug: { projectId, slug } },
      include: articleInclude,
    });

    if (!article) {
      throw new NotFoundException("Lore article not found");
    }

    return article;
  }

  async update(
    projectId: string,
    slug: string,
    dto: UpdateLoreArticleDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const article = await this.findBySlug(projectId, slug, tx);
      const before = await ledger.capture(
        projectId,
        "LoreArticle",
        article.id,
        "update",
        { renaming: dto.title !== undefined },
      );

      const data: Record<string, unknown> = {};
      if (dto.content !== undefined) data.content = dto.content;
      if (dto.category !== undefined) data.category = dto.category;

      if (dto.title !== undefined) {
        data.title = dto.title;
        data.slug = await generateUniqueSlug(
          tx,
          "loreArticle",
          dto.title,
          projectId,
          article.id,
        );
      }

      if (dto.entitySlugs !== undefined) {
        const entityIds = await resolveEntitySlugs(
          tx,
          projectId,
          dto.entitySlugs,
          "entitySlugs",
        );
        data.entities = {
          deleteMany: {},
          create: entityIds.map((entityId) => ({ entityId })),
        };
      }

      if (dto.tags !== undefined) {
        const tagIds = await this.resolveTagNames(tx, projectId, dto.tags);
        data.loreArticleTags = {
          deleteMany: {},
          create: tagIds.map((tagId) => ({ tagId })),
        };
      }

      if (dto.parentArticleSlug !== undefined) {
        data.parentArticleId =
          dto.parentArticleSlug === null
            ? null
            : await this.parentWithoutCycle(
                tx,
                projectId,
                article.id,
                dto.parentArticleSlug,
              );
      }

      const updated = await tx.loreArticle.update({
        where: { id: article.id },
        data,
        include: articleInclude,
      });

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "LoreArticle",
        targetId: updated.id,
        before,
      });

      return updated;
    });
  }

  /** The new parent's id, refusing self-parenting and cycles. */
  private async parentWithoutCycle(
    db: Tx,
    projectId: string,
    articleId: string,
    parentSlug: string,
  ): Promise<string> {
    const parent = await this.findParent(db, projectId, parentSlug);
    if (parent.id === articleId) {
      throw new BadRequestException("An article cannot be its own parent");
    }
    // Walk up from the proposed parent; reaching this article means a cycle.
    let current: string | null = parent.id;
    const visited = new Set<string>();
    while (current) {
      if (current === articleId) {
        throw new BadRequestException("Circular hierarchy detected");
      }
      if (visited.has(current)) break;
      visited.add(current);
      const ancestor: { parentArticleId: string | null } | null =
        await db.loreArticle.findUnique({
          where: { id: current },
          select: { parentArticleId: true },
        });
      current = ancestor?.parentArticleId ?? null;
    }
    return parent.id;
  }

  async delete(projectId: string, slug: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const article = await this.findBySlug(projectId, slug, tx);
      const before = await ledger.capture(
        projectId,
        "LoreArticle",
        article.id,
        "delete",
      );

      await tx.loreArticle.delete({ where: { id: article.id } });

      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "LoreArticle",
        targetId: article.id,
        before,
      });
    });
  }

  /** Resolve tag names to ids, creating tags that do not exist yet. */
  private async resolveTagNames(
    db: Tx,
    projectId: string,
    names?: string[],
  ): Promise<string[]> {
    const wanted = [
      ...new Set((names ?? []).map((n) => n.trim()).filter(Boolean)),
    ];
    if (!wanted.length) return [];
    const existing = await db.tag.findMany({
      where: { projectId, name: { in: wanted } },
      select: { name: true },
    });
    const known = new Set(existing.map((t) => t.name));
    const missing = wanted.filter((n) => !known.has(n));
    if (missing.length) {
      await db.tag.createMany({
        data: missing.map((name) => ({ projectId, name })),
        skipDuplicates: true,
      });
    }
    const tags = await db.tag.findMany({
      where: { projectId, name: { in: wanted } },
      select: { id: true },
    });
    return tags.map((t) => t.id);
  }
}
