import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { assertTimelineEventInProject } from "../common/utils/project-refs";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { Tx } from "../audit/record-snapshot";
import { resolveEntitySlugs } from "../common/utils/resolve-slugs";
import { AuditContext } from "../audit/audit.types";
import { CreateLoreArticleDto } from "./dto/create-lore-article.dto";
import { UpdateLoreArticleDto } from "./dto/update-lore-article.dto";
import { generateUniqueSlug } from "../common/utils/slug";
import { Prisma } from "../../generated/prisma/client";
import { LoreCategoriesService } from "./lore-categories.service";
import { LoreInfoboxFieldDto } from "./dto/lore-infobox-field.dto";
import { infoboxOf } from "./infobox";

const articleInclude = {
  entities: {
    include: {
      entity: {
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
          item: { select: { itemType: { select: { slug: true } } } },
        },
      },
    },
  },
  loreArticleTags: {
    include: {
      tag: { select: { id: true, name: true, color: true } },
    },
  },
  category: { select: { name: true } },
  parentArticle: { select: { id: true, title: true, slug: true } },
  timelineEvent: { select: { id: true, name: true, date: true } },
  era: { select: { id: true, name: true, slug: true } },
  childArticles: {
    select: { id: true, title: true, slug: true },
    orderBy: { title: "asc" as const },
  },
};

type ArticleRow = Prisma.LoreArticleGetPayload<{
  include: typeof articleInclude;
}>;

/** Ancestors are read one row at a time; real hierarchies are shallow. */
const MAX_ANCESTORS = 50;

/**
 * The API shape of an article: the category as its name (the contract
 * clients had before categories became records) and the infobox as a list.
 */
function toArticle(row: ArticleRow) {
  return {
    ...row,
    category: row.category?.name ?? null,
    infobox: infoboxOf(row.infobox),
    // Custom-typed items are routed by their type's slug.
    entities: row.entities.map(({ entity: { item, ...entity }, ...link }) => ({
      ...link,
      entity: { ...entity, itemTypeSlug: item?.itemType?.slug ?? null },
    })),
  };
}

/** Trimmed infobox fields for storage; an empty list clears the column. */
function infoboxData(
  fields: LoreInfoboxFieldDto[],
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  const clean = fields
    .map((f) => ({ label: f.label.trim(), value: f.value.trim() }))
    .filter((f) => f.label && f.value);
  return clean.length ? clean : Prisma.DbNull;
}

@Injectable()
export class LoreService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private categories: LoreCategoriesService,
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
      const categoryId = await this.categories.resolveForArticle(
        tx,
        ledger,
        projectId,
        dto.category,
      );
      await assertTimelineEventInProject(tx, projectId, dto.timelineEventId);
      const eraId = dto.eraSlug
        ? await this.eraIdBySlug(tx, projectId, dto.eraSlug)
        : null;

      const created = await tx.loreArticle.create({
        data: {
          projectId,
          title: dto.title,
          slug,
          content: dto.content,
          categoryId,
          parentArticleId,
          timelineEventId: dto.timelineEventId || null,
          eraId,
          ...(dto.infobox && { infobox: infoboxData(dto.infobox) }),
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

      return toArticle(created);
    });
  }

  private async eraIdBySlug(db: Tx, projectId: string, slug: string) {
    const era = await db.era.findFirst({
      where: { projectId, slug },
      select: { id: true },
    });
    if (!era) {
      throw new BadRequestException(`eraSlug "${slug}" matches no era.`);
    }
    return era.id;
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
    const where: Prisma.LoreArticleWhereInput = { projectId };

    if (filters?.category) {
      where.category = {
        name: { equals: filters.category.trim(), mode: "insensitive" },
      };
    }

    if (filters?.q) {
      where.title = { contains: filters.q, mode: "insensitive" };
    }

    if (filters?.entity) {
      where.entities = {
        some: { entity: { slug: filters.entity } },
      };
    }

    const articles = await this.prisma.loreArticle.findMany({
      where,
      orderBy: { title: "asc" },
      select: {
        id: true,
        title: true,
        slug: true,
        categoryId: true,
        category: { select: { name: true } },
        parentArticleId: true,
        createdAt: true,
        updatedAt: true,
        parentArticle: { select: { id: true, title: true, slug: true } },
      },
    });
    return articles.map((a) => ({ ...a, category: a.category?.name ?? null }));
  }

  /** One article with its links, category name, and parent chain. */
  async findBySlug(projectId: string, slug: string) {
    const article = toArticle(await this.findRow(projectId, slug));
    return {
      ...article,
      ancestors: await ancestorsOf(this.prisma, article.parentArticleId),
    };
  }

  private async findRow(projectId: string, slug: string, db: Tx = this.prisma) {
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
      const article = await this.findRow(projectId, slug, tx);
      const before = await ledger.capture(
        projectId,
        "LoreArticle",
        article.id,
        "update",
        { newName: dto.title },
      );

      const data: Prisma.LoreArticleUncheckedUpdateInput = {};
      if (dto.content !== undefined) data.content = dto.content;
      const categoryId = await this.categories.resolveForArticle(
        tx,
        ledger,
        projectId,
        dto.category,
      );
      if (categoryId !== undefined) data.categoryId = categoryId;
      if (dto.infobox !== undefined) data.infobox = infoboxData(dto.infobox);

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

      if (dto.timelineEventId !== undefined) {
        await assertTimelineEventInProject(tx, projectId, dto.timelineEventId);
        data.timelineEventId = dto.timelineEventId || null;
      }
      if (dto.eraSlug !== undefined) {
        data.eraId = dto.eraSlug
          ? await this.eraIdBySlug(tx, projectId, dto.eraSlug)
          : null;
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

      return toArticle(updated);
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
      const article = await this.findRow(projectId, slug, tx);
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

/**
 * The parent chain of an article, from its top-level ancestor down to
 * `parentId`. Stops at a repeated id, so a loop in stored data still returns.
 */
export async function ancestorsOf(
  db: Tx,
  parentId: string | null,
): Promise<{ id: string; title: string; slug: string }[]> {
  const chain: { id: string; title: string; slug: string }[] = [];
  const seen = new Set<string>();
  let current = parentId;
  while (current && !seen.has(current) && chain.length < MAX_ANCESTORS) {
    seen.add(current);
    const row = await db.loreArticle.findUnique({
      where: { id: current },
      select: { id: true, title: true, slug: true, parentArticleId: true },
    });
    if (!row) break;
    chain.unshift({ id: row.id, title: row.title, slug: row.slug });
    current = row.parentArticleId;
  }
  return chain;
}
