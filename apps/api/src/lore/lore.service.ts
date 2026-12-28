import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { assertTimelineEventInProject } from "../common/utils/project-refs";
import { Visibility } from "../world-access/visibility";
import { PrismaService } from "../prisma/prisma.service";
import { secretFlag } from "../world-access/record-secrets";
import { writeKnowledge } from "../knowledge/knowledge-writes";
import { AppConfig } from "../config/app.config";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { Tx } from "../audit/record-snapshot";
import { resolveTagNames } from "../tags/tag-names";
import { resolveEntitySlugs } from "../common/utils/resolve-slugs";
import { AuditContext } from "../audit/audit.types";
import { assertAsExpected } from "../audit/expected-values";
import { CreateLoreArticleDto } from "./dto/create-lore-article.dto";
import { UpdateLoreArticleDto } from "./dto/update-lore-article.dto";
import { generateUniqueSlug } from "../common/utils/slug";
import { Prisma } from "../../generated/prisma/client";
import { LoreCategoriesService } from "./lore-categories.service";
import { LoreInfoboxFieldDto } from "./dto/lore-infobox-field.dto";
import { infoboxOf } from "./infobox";
import { createSections, saveSections } from "../sections/section-writes";
import { withAuthorSections } from "../sections/section-reads";
import { sameText } from "../common/utils/same-text";
import { eventReference } from "../timeline/era-calendar";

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
  timelineEvent: {
    select: { id: true, name: true, date: true, dateWritten: true },
  },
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
    timelineEvent: row.timelineEvent && eventReference(row.timelineEvent),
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
    private config: AppConfig,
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
      const tagIds = await resolveTagNames(tx, ledger, projectId, dto.tags);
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
          secret: secretFlag(this.config, dto.secret),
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

      const stored = await createSections(
        tx,
        this.config,
        { projectId, model: "LoreArticle", sent: dto, sections: dto.sections },
        created,
      );

      await writeKnowledge(tx, projectId, "lore", created.id, dto.knowledge);

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "LoreArticle",
        targetId: created.id,
      });

      return this.authorView(tx, stored);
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

  /** The articles the reader may see; filters match only what they may see. */
  async findAllByProject(
    projectId: string,
    filters: { q?: string; category?: string; entity?: string },
    visibility: Visibility,
  ) {
    const where: Prisma.LoreArticleWhereInput = {
      projectId,
      ...visibility.where.lore(),
    };

    if (filters?.category) {
      where.category = { name: sameText(filters.category.trim()) };
    }

    if (filters?.q) {
      where.title = { contains: filters.q, mode: "insensitive" };
    }

    if (filters?.entity) {
      where.entities = {
        some: {
          entity: visibility.where.entityAt(filters.entity),
        },
      };
    }

    const articles = await this.prisma.loreArticle.findMany({
      where,
      orderBy: { title: "asc" },
      select: {
        id: true,
        secret: true,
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

  /** An article with its secret sections, which redact leaves out for readers. */
  private async authorView(db: Tx, row: ArticleRow) {
    const [article] = await withAuthorSections(db, "LoreArticle", [
      toArticle(row),
    ]);
    return article!;
  }

  /**
   * One article, as an author reads it, with its links, category name, and
   * parent chain. For other readers, pass it through Visibility.redact.
   */
  async findBySlug(projectId: string, slug: string) {
    const article = await this.authorView(
      this.prisma,
      await this.findRow(projectId, slug),
    );
    return {
      ...article,
      ancestors: await ancestorsOf(this.prisma, article.parentArticleId),
    };
  }

  /** The same article, by its id. */
  async findById(projectId: string, id: string) {
    const row = await this.prisma.loreArticle.findFirst({
      where: { id, projectId },
      select: { slug: true },
    });
    if (!row) throw new NotFoundException("Lore article not found");
    return this.findBySlug(projectId, row.slug);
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
      await assertAsExpected(dto.expected, async () =>
        this.authorView(tx, await this.findRow(projectId, slug, tx)),
      );

      const data: Prisma.LoreArticleUncheckedUpdateInput = {};
      const { texts, sectionsChanged } = await saveSections(tx, this.config, {
        projectId,
        model: "LoreArticle",
        recordId: article.id,
        sent: dto,
        sections: dto.sections,
        // Only authors write lore.
        writer: Visibility.all(),
      });
      if (texts.content != null) data.content = texts.content;
      if (sectionsChanged) data.updatedAt = new Date();
      if (dto.secret !== undefined) {
        data.secret = secretFlag(this.config, dto.secret);
      }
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
        const tagIds = await resolveTagNames(tx, ledger, projectId, dto.tags);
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

      await writeKnowledge(tx, projectId, "lore", updated.id, dto.knowledge);

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "LoreArticle",
        targetId: updated.id,
        before,
      });

      return this.authorView(tx, updated);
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
