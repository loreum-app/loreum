import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { Visibility } from "../world-access/visibility";
import {
  AuditLedgerService,
  LedgerWriter,
} from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { lockRecord, Tx } from "../audit/record-snapshot";
import { lockCalendar } from "../timeline/calendar-lock";
import { CATEGORY_NAME_MAX } from "./dto/lore-category.dto";
import { sameText } from "../common/utils/same-text";

const categorySelect = { id: true, name: true, sortOrder: true } as const;

/**
 * Lore categories: named, ordered groups of articles. Names are unique per
 * project ignoring case, so "history" and "History" are the same category.
 * Every write is one transaction with its ledger entries.
 */
@Injectable()
export class LoreCategoriesService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  /**
   * The project's categories in display order, with counts of the articles
   * the reader may see. A restricted reader gets only the categories that
   * hold an article they may see: the name of another could describe the
   * articles hidden in it.
   */
  async list(projectId: string, reader: Visibility) {
    const categories = await this.prisma.loreCategory.findMany({
      where: { projectId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        ...categorySelect,
        _count: { select: { articles: { where: reader.where.lore() } } },
      },
    });
    return categories
      .map(({ _count, ...category }) => ({
        ...category,
        articleCount: _count.articles,
      }))
      .filter((category) => !reader.restricted || category.articleCount > 0);
  }

  async create(projectId: string, name: string, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await lockCategoryNames(tx, projectId);
      const clean = cleanName(name);
      await this.assertNameFree(tx, projectId, clean);
      return this.insert(tx, ledger, projectId, clean);
    });
  }

  async rename(
    projectId: string,
    id: string,
    name: string,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await lockCategoryNames(tx, projectId);
      await this.findOrThrow(tx, projectId, id);
      const before = await ledger.capture(
        projectId,
        "LoreCategory",
        id,
        "update",
      );
      const clean = cleanName(name);
      await this.assertNameFree(tx, projectId, clean, id);
      const updated = await tx.loreCategory.update({
        where: { id },
        data: { name: clean },
        select: categorySelect,
      });
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "LoreCategory",
        targetId: id,
        before,
      });
      return updated;
    });
  }

  /**
   * Puts the categories in the given order as one undoable change: a single
   * LoreCategoryOrder ledger entry, so one undo restores the whole previous
   * order. The list must name every category of the project exactly once, so
   * a client working from a stale list gets a conflict instead of silently
   * misplacing a category it never saw.
   */
  async reorder(projectId: string, ids: string[], audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      await lockCategoryNames(tx, projectId);
      const before = await ledger.capture(
        projectId,
        "LoreCategoryOrder",
        projectId,
        "update",
      );
      const current = await tx.loreCategory.findMany({
        where: { projectId },
        select: { id: true, sortOrder: true },
      });
      const known = new Set(current.map((c) => c.id));
      const sameSet =
        ids.length === known.size &&
        new Set(ids).size === ids.length &&
        ids.every((id) => known.has(id));
      if (!sameSet) {
        throw new ConflictException(
          "The category list changed since it was loaded. Reload and try again.",
        );
      }

      const position = new Map(current.map((c) => [c.id, c.sortOrder]));
      for (const [index, id] of ids.entries()) {
        if (position.get(id) === index) continue;
        await tx.loreCategory.update({
          where: { id },
          data: { sortOrder: index },
        });
      }

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "LoreCategoryOrder",
        targetId: projectId,
        before,
      });
    });
    // Reordering is an author's write; the author sees every article.
    return this.list(projectId, Visibility.all());
  }

  /** Deletes a category; its articles stay and become uncategorized. */
  async delete(projectId: string, id: string, audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      await this.findOrThrow(tx, projectId, id);
      const before = await ledger.capture(
        projectId,
        "LoreCategory",
        id,
        "delete",
      );
      // Removing a category changes the order a reorder undo would restore.
      await lockCategoryOrder(tx, projectId);
      await tx.loreCategory.delete({ where: { id } });
      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "LoreCategory",
        targetId: id,
        before,
      });
    });
  }

  /**
   * The id of the category an article write names: undefined when the write
   * leaves the category alone, null to uncategorize, otherwise the category
   * whose name matches ignoring case, created at the end of the order when
   * none does. Call inside the article's transaction.
   */
  async resolveForArticle(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    name: string | null | undefined,
  ): Promise<string | null | undefined> {
    if (name === undefined) return undefined;
    if (name === null || !name.trim()) return null;
    await lockCategoryNames(tx, projectId);
    const clean = cleanName(name);
    const existing = await findByName(tx, projectId, clean);
    if (existing) return existing.id;
    return (await this.insert(tx, ledger, projectId, clean)).id;
  }

  private async insert(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    name: string,
  ) {
    // Adding a category changes the order a reorder undo would restore.
    await lockCategoryOrder(tx, projectId);
    const last = await tx.loreCategory.findFirst({
      where: { projectId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const created = await tx.loreCategory.create({
      data: { projectId, name, sortOrder: (last?.sortOrder ?? -1) + 1 },
      select: categorySelect,
    });
    await ledger.record({
      projectId,
      operation: "CREATE",
      model: "LoreCategory",
      targetId: created.id,
    });
    return created;
  }

  private async findOrThrow(db: Tx, projectId: string, id: string) {
    const category = await db.loreCategory.findFirst({
      where: { id, projectId },
      select: { id: true },
    });
    if (!category) throw new NotFoundException("Lore category not found");
    return category;
  }

  private async assertNameFree(
    db: Tx,
    projectId: string,
    name: string,
    exceptId?: string,
  ) {
    const clash = await findByName(db, projectId, name);
    if (clash && clash.id !== exceptId) {
      throw new ConflictException(
        `A lore category called "${clash.name}" already exists.`,
      );
    }
  }
}

function cleanName(name: string): string {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean) throw new BadRequestException("Category name can't be blank.");
  if (clean.length > CATEGORY_NAME_MAX) {
    throw new BadRequestException(
      `Category names can be at most ${CATEGORY_NAME_MAX} characters.`,
    );
  }
  return clean;
}

function findByName(db: Tx, projectId: string, name: string) {
  return db.loreCategory.findFirst({
    where: { projectId, name: sameText(name) },
    select: { id: true, name: true },
  });
}

/**
 * Serializes category creation, renames, and reordering within a project, so
 * two writers cannot both find a name free (ignoring case) and both take it.
 * Taken before the category order lock.
 */
async function lockCategoryNames(tx: Tx, projectId: string): Promise<void> {
  await lockCalendar(tx, projectId, "shared");
  const key = `lore-categories:${projectId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/**
 * The lock of the project's category order (the LoreCategoryOrder record).
 * Every write that adds, removes, or moves a category takes it, as an undo
 * of a reorder does, so an undo never runs against an order that is
 * changing.
 */
function lockCategoryOrder(tx: Tx, projectId: string): Promise<void> {
  return lockRecord(tx, {
    projectId,
    model: "LoreCategoryOrder",
    targetId: projectId,
  });
}
