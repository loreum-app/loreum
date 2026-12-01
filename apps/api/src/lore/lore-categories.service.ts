import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import {
  AuditLedgerService,
  LedgerWriter,
} from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { Tx } from "../audit/record-snapshot";
import { CATEGORY_NAME_MAX } from "./dto/lore-category.dto";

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

  /** The project's categories in display order, with article counts. */
  async list(projectId: string) {
    const categories = await this.prisma.loreCategory.findMany({
      where: { projectId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { ...categorySelect, _count: { select: { articles: true } } },
    });
    return categories.map(({ _count, ...category }) => ({
      ...category,
      articleCount: _count.articles,
    }));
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
   * Puts the categories in the given order. The list must name every category
   * of the project exactly once, so a client working from a stale list gets a
   * conflict instead of silently misplacing a category it never saw. Only
   * categories whose position changes are written, one ledger entry each.
   */
  async reorder(projectId: string, ids: string[], audit?: AuditContext) {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      await lockCategoryNames(tx, projectId);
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
      const moved = ids
        .map((id, index) => ({ id, index }))
        .filter(({ id, index }) => position.get(id) !== index)
        // Lock in a fixed order so two reorders cannot deadlock.
        .sort((a, b) => a.id.localeCompare(b.id));

      const before = new Map<
        string,
        Awaited<ReturnType<LedgerWriter["capture"]>>
      >();
      for (const { id } of moved) {
        before.set(
          id,
          await ledger.capture(projectId, "LoreCategory", id, "update"),
        );
      }
      for (const { id, index } of moved) {
        await tx.loreCategory.update({
          where: { id },
          data: { sortOrder: index },
        });
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: "LoreCategory",
          targetId: id,
          before: before.get(id) ?? null,
        });
      }
    });
    return this.list(projectId);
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
    where: { projectId, name: { equals: name, mode: "insensitive" } },
    select: { id: true, name: true },
  });
}

/**
 * Serializes category creation, renames, and reordering within a project, so
 * two writers cannot both find a name free (ignoring case) and both take it.
 */
async function lockCategoryNames(tx: Tx, projectId: string): Promise<void> {
  const key = `lore-categories:${projectId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
