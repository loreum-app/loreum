import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  TREE_DIRECTIONS,
  usualTreeDirection,
  type ArrangeTreeRequest,
  type TreeDirection,
  type TreeDirectionRequest,
  type TreeLayout,
  type TreePlace,
  type TreeView,
} from "@loreum/types";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import type { Tx } from "../audit/record-snapshot";
import { readFieldSchema } from "../entity-field-schemas/field-schema";
import { PrismaService } from "../prisma/prisma.service";
import { Visibility } from "../world-access/visibility";

/** The columns of tree_layouts that say which tree a row is of. */
interface TreeKey {
  itemTypeId: string | null;
  linkField: string | null;
  linkEntityId: string | null;
}

export interface SavedLayout {
  layout: TreeLayout;
  /** Null when nothing changed. */
  historyEntryId: string | null;
}

/** How often a change looks for a layout that others keep removing. */
const LAYOUT_ATTEMPTS = 5;

const samePlace = (a: TreePlace, b: TreePlace | undefined) =>
  b !== undefined && a.x === b.x && a.y === b.y;

/**
 * Which way each skill tree and tech tree reads, and where authors put its
 * cards. A tree nobody changed has no row, and the web app arranges it.
 */
@Injectable()
export class TreeLayoutsService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  /**
   * One tree's layout, with the places of the records the reader can see. A
   * tree of a type or link that doesn't exist, or that the reader can't see,
   * reads as one that nobody has changed.
   */
  async find(
    projectId: string,
    view: TreeView,
    visibility: Visibility,
    db: Tx = this.prisma,
  ): Promise<TreeLayout> {
    const places = Object.fromEntries(
      TREE_DIRECTIONS.map((direction) => [direction, [] as TreePlace[]]),
    ) as TreeLayout["places"];
    const layout: TreeLayout = { direction: null, places };
    const key = await findKey(db, projectId, view, visibility);
    if (!key) return layout;

    const row = await db.treeLayout.findFirst({
      where: { projectId, ...key },
      select: {
        direction: true,
        places: {
          where: { entity: visibility.where.entity() },
          orderBy: { entityId: "asc" },
          select: { direction: true, entityId: true, x: true, y: true },
        },
      },
    });
    for (const { direction, ...place } of row?.places ?? []) {
      places[direction].push(place);
    }
    layout.direction = row?.direction ?? null;
    if (!layout.direction && key.linkField) {
      const ofType = await db.treeLayout.findFirst({
        where: {
          projectId,
          itemTypeId: key.itemTypeId,
          linkField: null,
          linkEntityId: null,
        },
        select: { direction: true },
      });
      layout.direction = ofType?.direction ?? null;
    }
    return layout;
  }

  /** A tree's layout with all its cards, and which way everyone sees it. */
  async shown(
    projectId: string,
    view: TreeView,
    audit: AuditContext | undefined,
  ): Promise<{ layout: TreeLayout; direction: TreeDirection }> {
    return this.auditLedger.transact(audit, async (tx) => {
      const all = Visibility.all();
      const layout = await this.find(projectId, view, all, tx);
      if (layout.direction) return { layout, direction: layout.direction };
      const itemType =
        view.type === null
          ? null
          : await tx.itemType.findFirst({
              where: { projectId, slug: view.type },
              select: { readyMade: true },
            });
      return { layout, direction: usualTreeDirection(itemType) };
    });
  }

  /** Every layout of the world as the reader sees it, for live updates. */
  async findAll(projectId: string, visibility: Visibility) {
    const entity = visibility.where.entity();
    return this.prisma.treeLayout.findMany({
      where: {
        projectId,
        OR: [{ linkEntityId: null }, { linkEntity: entity }],
      },
      orderBy: { id: "asc" },
      select: {
        id: true,
        direction: true,
        places: {
          where: { entity },
          orderBy: [{ direction: "asc" }, { entityId: "asc" }],
          select: { direction: true, entityId: true, x: true, y: true },
        },
      },
    });
  }

  /**
   * Puts cards somewhere else. The other cards that have no place yet get the
   * one they are shown at, so they stay there; one that another author has
   * placed meanwhile keeps that place.
   */
  async arrange(
    projectId: string,
    { direction, moved, others, ...view }: ArrangeTreeRequest,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    const wanted = new Map(moved.map((place) => [place.entityId, place]));
    if (wanted.size !== moved.length) {
      throw new BadRequestException("Send each card once.");
    }
    return this.change(projectId, view, audit, async (tx, layoutId) => {
      const stored = new Map(
        (
          await tx.treePlace.findMany({
            where: { layoutId, direction },
            select: { entityId: true, x: true, y: true },
          })
        ).map((place) => [place.entityId, place]),
      );
      const changed = [...wanted.values()].filter(
        (place) => !samePlace(place, stored.get(place.entityId)),
      );
      if (!changed.length) return false;
      const kept = new Map(
        others
          .filter(({ entityId }) => !stored.has(entityId))
          .filter(({ entityId }) => !wanted.has(entityId))
          .map((place) => [place.entityId, place]),
      );
      const present = await entitiesOfWorld(tx, projectId, [
        ...wanted.keys(),
        ...kept.keys(),
      ]);
      if ([...wanted.keys()].some((id) => !present.has(id))) {
        throw new NotFoundException(
          "A card you moved is gone. Reload the page.",
        );
      }
      // A card that someone deleted since the page was read has no place.
      const written = [...changed, ...kept.values()].filter(({ entityId }) =>
        present.has(entityId),
      );
      await tx.$executeRaw`
        INSERT INTO "tree_places"
          ("projectId", "layoutId", "direction", "entityId", "x", "y")
        SELECT ${projectId}, ${layoutId}, ${direction}::"TreeDirection", place.*
        FROM unnest(
          ${written.map(({ entityId }) => entityId)}::text[],
          ${written.map(({ x }) => x)}::int[],
          ${written.map(({ y }) => y)}::int[]
        ) AS place
        ON CONFLICT ("layoutId", "direction", "entityId")
          DO UPDATE SET "x" = EXCLUDED."x", "y" = EXCLUDED."y"`;
      return true;
    });
  }

  /** Lets the app arrange a direction of the tree again. */
  tidyUp(
    projectId: string,
    view: TreeView,
    direction: TreeDirection,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    return this.change(projectId, view, audit, async (tx, layoutId) => {
      const { count } = await tx.treePlace.deleteMany({
        where: { layoutId, direction },
      });
      return count > 0;
    });
  }

  chooseDirection(
    projectId: string,
    { direction, ...view }: TreeDirectionRequest,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    return this.change(projectId, view, audit, async (tx, id) => {
      const { count } = await tx.treeLayout.updateMany({
        where: {
          id,
          OR: [{ direction: null }, { direction: { not: direction } }],
        },
        data: { direction },
      });
      return count > 0;
    });
  }

  /**
   * Changes the layout of a tree as one history entry, and creates it first
   * when it is new. `write` runs while the layout is locked, and says whether
   * it changed anything.
   */
  private change(
    projectId: string,
    view: TreeView,
    audit: AuditContext | undefined,
    write: (tx: Tx, layoutId: string) => Promise<boolean>,
  ): Promise<SavedLayout> {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const { id, created } = await lockLayout(tx, projectId, view);
      const before = await ledger.capture(
        projectId,
        "TreeLayout",
        id,
        "update",
      );
      const changed = await write(tx, id);
      if (changed) {
        await tx.treeLayout.update({
          where: { id },
          data: { updatedAt: new Date() },
          select: { id: true },
        });
        await ledger.record({
          projectId,
          operation: created ? "CREATE" : "UPDATE",
          model: "TreeLayout",
          targetId: id,
          ...(!created && { before }),
        });
      } else if (created) {
        await tx.treeLayout.delete({ where: { id }, select: { id: true } });
      }
      return {
        layout: await this.find(projectId, view, Visibility.all(), tx),
        historyEntryId:
          (changed && ledger.entryIdFor("TreeLayout", id)) || null,
      };
    });
  }
}

/** Finds or creates a tree's layout, and locks it. */
async function lockLayout(
  tx: Tx,
  projectId: string,
  view: TreeView,
): Promise<{ id: string; created: boolean }> {
  for (let attempt = 0; attempt < LAYOUT_ATTEMPTS; attempt++) {
    const key = await keyOf(tx, projectId, view);
    // Of two authors who change a new tree at once, the second waits here
    // and then finds the first one's row.
    const { count } = await tx.treeLayout.createMany({
      data: [{ projectId, ...key }],
      skipDuplicates: true,
    });
    const found = await tx.treeLayout.findFirst({
      where: { projectId, ...key },
      select: { id: true },
    });
    if (!found) continue;
    // Another author's undo can delete the row until it is locked.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "tree_layouts" WHERE "id" = ${found.id} FOR UPDATE`;
    if (locked.length) return { id: found.id, created: count > 0 };
  }
  throw new ConflictException(
    "Someone else changed this tree just now. Try again.",
  );
}

/** Which of these entities the world has. They can't be deleted meanwhile. */
async function entitiesOfWorld(
  tx: Tx,
  projectId: string,
  ids: string[],
): Promise<ReadonlySet<string>> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "entities"
    WHERE "projectId" = ${projectId} AND "id" = ANY(${ids}::text[])
    ORDER BY "id"
    FOR KEY SHARE`;
  return new Set(rows.map(({ id }) => id));
}

async function findKey(
  db: Tx,
  projectId: string,
  { type, link }: TreeView,
  visibility: Visibility,
): Promise<TreeKey | null> {
  if (type === null) {
    return link
      ? null
      : { itemTypeId: null, linkField: null, linkEntityId: null };
  }
  const itemType = await db.itemType.findFirst({
    where: { projectId, slug: type },
    select: { id: true },
  });
  if (!itemType) return null;
  if (link) {
    const linked = await db.entity.findFirst({
      where: {
        AND: [{ projectId, id: link.entityId }, visibility.where.entity()],
      },
      select: { id: true },
    });
    if (!linked) return null;
  }
  return {
    itemTypeId: itemType.id,
    linkField: link?.field ?? null,
    linkEntityId: link?.entityId ?? null,
  };
}

/** The same for a change, which says what is wrong with the view. */
async function keyOf(
  tx: Tx,
  projectId: string,
  view: TreeView,
): Promise<TreeKey> {
  if (view.link) {
    if (view.type === null) {
      throw new BadRequestException("A tree of a link needs a type.");
    }
    const itemType = await tx.itemType.findFirst({
      where: { projectId, slug: view.type },
      select: { fieldSchema: true },
    });
    const fields = itemType ? readFieldSchema(itemType.fieldSchema) : [];
    if (
      itemType &&
      !fields.some(
        ({ key, type }) => key === view.link!.field && type === "entity_ref",
      )
    ) {
      throw new BadRequestException("The type has no such link field.");
    }
  }
  const key = await findKey(tx, projectId, view, Visibility.all());
  if (!key) throw new NotFoundException("Tree not found");
  return key;
}
