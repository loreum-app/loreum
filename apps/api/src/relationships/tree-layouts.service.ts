import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { levelLinesProblem } from "@loreum/references";
import {
  type AddTreeLevelRequest,
  type ArrangeTreeRequest,
  type TreeDirection,
  type TreeDirectionRequest,
  TREE_LIMITS,
  type TreeLayout,
  type TreeLevel,
  type TreeLevelPlace,
  type TreePlace,
  type TreeView,
  type UpdateTreeLevelRequest,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import type { Tx } from "../audit/record-snapshot";
import { readFieldSchema } from "../entity-field-schemas/field-schema";
import { PrismaService } from "../prisma/prisma.service";
import { Visibility } from "../world-access/visibility";
import { loadRequirements } from "./tree-requirements";

/** A level line to add (without `id`), change, or remove. */
export interface TreeLevelChange {
  id?: string;
  level?: number;
  name?: string;
  forward?: number;
  remove?: boolean;
}

/** Changes to one tree that are saved together. */
export type TreeChanges = TreeView & {
  direction?: TreeDirection;
  /** Forgets where the cards were first. */
  startOver?: boolean;
  cards: readonly TreePlace[];
  levels: readonly TreeLevelChange[];
};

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
  b !== undefined && a.forward === b.forward && a.side === b.side;

const PLACE_COLUMNS = { entityId: true, forward: true, side: true } as const;

const LEVELS = {
  orderBy: [{ forward: "asc" }, { id: "asc" }],
  select: { id: true, forward: true, level: true, name: true },
} as const satisfies Prisma.TreeLevelFindManyArgs;

const MOVED_MEANWHILE = "Someone else moved cards just now. Try again.";

/**
 * Which way each skill tree and tech tree reads, and where authors put its
 * cards and level lines. A tree nobody changed has no row, and the web app arranges it.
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
    const layout: TreeLayout = {
      direction: null,
      places: [],
      levels: [],
      requirements: [],
    };
    const key = await findKey(db, projectId, view, visibility);
    if (!key) return layout;

    const row = await db.treeLayout.findFirst({
      where: { projectId, ...key },
      select: {
        direction: true,
        places: {
          where: { entity: visibility.where.entity() },
          orderBy: { entityId: "asc" },
          select: PLACE_COLUMNS,
        },
        levels: LEVELS,
      },
    });
    layout.requirements = await this.requirements(projectId, visibility, db);
    layout.levels = row?.levels ?? [];
    layout.places = row?.places ?? [];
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

  /** Every layout of the world as the reader sees it, for live updates. */
  async findAll(projectId: string, visibility: Visibility) {
    const entity = visibility.where.entity();
    const layouts = await this.prisma.treeLayout.findMany({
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
          orderBy: { entityId: "asc" },
          select: PLACE_COLUMNS,
        },
        levels: LEVELS,
      },
    });
    const requirements = await this.requirements(
      projectId,
      visibility,
      this.prisma,
    );
    return { layouts, requirements };
  }

  /** What the records that the reader can see need, by id. */
  private async requirements(
    projectId: string,
    visibility: Visibility,
    db: Tx,
  ): Promise<TreeLayout["requirements"]> {
    const found = await loadRequirements(db, projectId, (id) =>
      visibility.hides(id),
    );
    if (!found.size) return [];
    const readable = await db.entity.findMany({
      where: {
        AND: [
          { projectId, id: { in: [...found.keys()] } },
          visibility.where.entity(),
        ],
      },
      orderBy: { id: "asc" },
      select: { id: true },
    });
    return readable.map(({ id }) => {
      const { level, name } = found.get(id)!;
      return { entityId: id, level, name };
    });
  }

  /**
   * Puts cards somewhere else. The other cards that have no place yet get the
   * one they are shown at, so they stay there; one that another author has
   * placed meanwhile keeps that place. A change worked out from the places in
   * `seen` is refused when others have moved cards since.
   */
  async arrange(
    projectId: string,
    {
      moved,
      others,
      seen,
      levels = [],
      seenLevels,
      ...view
    }: ArrangeTreeRequest,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    const wanted = new Map(moved.map((place) => [place.entityId, place]));
    const known = new Set(seen?.map(({ entityId }) => entityId));
    if (wanted.size !== moved.length || known.size !== (seen?.length ?? 0)) {
      throw new BadRequestException("Send each card once.");
    }
    return this.change(projectId, view, audit, async (tx, layoutId) => {
      const stored = await storedPlaces(tx, layoutId);
      if (
        seen &&
        (seen.length !== stored.size ||
          !seen.every((place) => samePlace(place, stored.get(place.entityId))))
      ) {
        throw new ConflictException(MOVED_MEANWHILE);
      }
      const lines = await tx.treeLevel.findMany({
        where: { layoutId },
        ...LEVELS,
      });
      if (seenLevels && !sameLines(seenLevels, lines)) {
        throw new ConflictException(MOVED_MEANWHILE);
      }
      const linesMoved = await moveLines(tx, lines, levels);
      const changed = [...wanted.values()].filter(
        (place) => !samePlace(place, stored.get(place.entityId)),
      );
      if (!changed.length && !linesMoved) return false;
      const kept = unplaced(others, stored).filter(
        ({ entityId }) => !wanted.has(entityId),
      );
      const present = await writePlaces(tx, projectId, layoutId, [
        ...changed,
        ...kept,
      ]);
      if (changed.some(({ entityId }) => !present.has(entityId))) {
        throw new NotFoundException(
          "A card you moved is gone. Reload the page.",
        );
      }
      return true;
    });
  }

  /**
   * Draws a line across a tree. The cards that have no place yet get the one
   * they are shown at, so that it is certain which cards are past the line.
   */
  addLevel(
    projectId: string,
    { level, name, forward, others, ...view }: AddTreeLevelRequest,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    const asked = levelOrName(level, name);
    if (!asked) throw new BadRequestException(LEVEL_OR_NAME);
    return this.change(projectId, view, audit, async (tx, layoutId) => {
      const lines = await tx.treeLevel.findMany({
        where: { layoutId },
        ...LEVELS,
      });
      if (lines.length >= TREE_LIMITS.levels) {
        throw new BadRequestException(TOO_MANY_LINES);
      }
      assertLines([...lines, { ...asked, forward }]);
      const stored = await storedPlaces(tx, layoutId);
      const present = await writePlaces(
        tx,
        projectId,
        layoutId,
        unplaced(others, stored),
      );
      if (!stored.size && !present.size) {
        throw new BadRequestException("Place the tree's cards first.");
      }
      await tx.treeLevel.create({
        data: { projectId, layoutId, forward, ...asked },
        select: { id: true },
      });
      return true;
    });
  }

  /** Moves a level line, or gives it another level or name. */
  updateLevel(
    projectId: string,
    id: string,
    { level, name, forward, others = [], ...view }: UpdateTreeLevelRequest,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    const asked = levelOrName(level, name);
    return this.change(projectId, view, audit, async (tx, layoutId) => {
      const lines = await tx.treeLevel.findMany({
        where: { layoutId },
        ...LEVELS,
      });
      const line = lines.find((each) => each.id === id);
      if (!line) throw new NotFoundException(LINE_GONE);
      const next: TreeLevel = {
        ...line,
        ...asked,
        ...(forward !== undefined && { forward }),
      };
      if (
        next.forward === line.forward &&
        next.level === line.level &&
        next.name === line.name
      ) {
        return false;
      }
      assertLines(lines.map((each) => (each.id === id ? next : each)));
      const stored = await storedPlaces(tx, layoutId);
      await writePlaces(tx, projectId, layoutId, unplaced(others, stored));
      await tx.treeLevel.update({
        where: { id },
        data: { forward: next.forward, level: next.level, name: next.name },
        select: { id: true },
      });
      return true;
    });
  }

  removeLevel(
    projectId: string,
    id: string,
    view: TreeView,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    return this.change(projectId, view, audit, async (tx, layoutId) => {
      const { count } = await tx.treeLevel.deleteMany({
        where: { id, layoutId },
      });
      if (!count) throw new NotFoundException(LINE_GONE);
      return true;
    });
  }

  /**
   * Forgets where the cards are, so that the app arranges the tree again. That
   * could put a card on the other side of a level line, so it is refused in a
   * tree that has one.
   */
  clearPlaces(
    projectId: string,
    view: TreeView,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    return this.change(projectId, view, audit, async (tx, layoutId) => {
      if (await tx.treeLevel.count({ where: { layoutId } })) {
        throw new BadRequestException(LINES_NEED_PLACES);
      }
      const { count } = await tx.treePlace.deleteMany({
        where: { layoutId },
      });
      return count > 0;
    });
  }

  chooseDirection(
    projectId: string,
    { direction, ...view }: TreeDirectionRequest,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    return this.change(projectId, view, audit, (tx, layoutId) =>
      turn(tx, layoutId, direction),
    );
  }

  /**
   * Makes several changes to a tree as one: all of them are saved, or none.
   * Only the lines that are there in the end have to rise.
   */
  layOut(
    projectId: string,
    { direction, startOver, cards, levels, ...view }: TreeChanges,
    audit: AuditContext | undefined,
  ): Promise<SavedLayout> {
    const wanted = new Map(cards.map((place) => [place.entityId, place]));
    if (wanted.size !== cards.length) {
      throw new BadRequestException("Send each card once.");
    }
    return this.change(projectId, view, audit, async (tx, layoutId) => {
      const lines = await tx.treeLevel.findMany({
        where: { layoutId },
        ...LEVELS,
      });
      const next = editedLines(lines, levels);
      if (startOver && next.length && !cards.length) {
        throw new BadRequestException(LINES_NEED_PLACES);
      }
      let changed = false;
      if (startOver) {
        const { count } = await tx.treePlace.deleteMany({
          where: { layoutId },
        });
        changed = count > 0;
      }
      const stored = await storedPlaces(tx, layoutId);
      const moved = cards.filter(
        (place) => !samePlace(place, stored.get(place.entityId)),
      );
      const present = await writePlaces(tx, projectId, layoutId, moved);
      if (moved.some(({ entityId }) => !present.has(entityId))) {
        throw new NotFoundException("A card you placed is gone.");
      }
      if (next.length && !stored.size && !present.size) {
        throw new BadRequestException("Place the tree's cards first.");
      }
      const linesChanged = await writeLines(
        tx,
        { projectId, layoutId },
        lines,
        next,
      );
      const turned = direction && (await turn(tx, layoutId, direction));
      return changed || moved.length > 0 || linesChanged || Boolean(turned);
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
      // Before the lock on the layout, which a restore may have written.
      await ledger.shareWorld(projectId);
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

const LINES_NEED_PLACES =
  "Remove the level lines first. They need the places of the cards.";
const LINE_GONE = "That level line is gone. Reload the page.";
const TOO_MANY_LINES = `A tree can have ${TREE_LIMITS.levels} level lines.`;
const LEVEL_OR_NAME = "Send a level or a name.";

/** The level or name that a line is given, or null when neither was sent. */
function levelOrName(
  level: number | null | undefined,
  name: string | null | undefined,
): Pick<TreeLevel, "level" | "name"> | null {
  if (level == null && name == null) return null;
  const text = name?.trim().replace(/\s+/g, " ") || null;
  if ((level == null) === (text === null)) {
    throw new BadRequestException(LEVEL_OR_NAME);
  }
  return { level: level ?? null, name: text };
}

function assertLines(lines: Parameters<typeof levelLinesProblem>[0]): void {
  const problem = levelLinesProblem(lines);
  if (problem) throw new BadRequestException(problem);
}

/** Turns a tree. Says whether it read another way before. */
async function turn(
  tx: Tx,
  layoutId: string,
  direction: TreeDirection,
): Promise<boolean> {
  const { count } = await tx.treeLayout.updateMany({
    where: {
      id: layoutId,
      OR: [{ direction: null }, { direction: { not: direction } }],
    },
    data: { direction },
  });
  return count > 0;
}

/** A line of a tree. A new one has no id yet. */
type EditedLine = Omit<TreeLevel, "id"> & { id: string | null };

/** The lines of a tree after these changes, which have to go together. */
function editedLines(
  lines: readonly TreeLevel[],
  changes: readonly TreeLevelChange[],
): EditedLine[] {
  const next = new Map(
    lines.map((line): [string, EditedLine] => [line.id, line]),
  );
  const added: EditedLine[] = [];
  for (const { id, remove, forward, level, name } of changes) {
    const asked = levelOrName(level, name);
    if (!id) {
      if (remove || forward === undefined || !asked) {
        throw new BadRequestException(
          "A new level line needs forward, and a level or a name.",
        );
      }
      added.push({ id: null, forward, ...asked });
      continue;
    }
    const line = next.get(id);
    if (!line) throw new NotFoundException(LINE_GONE);
    if (remove) next.delete(id);
    else {
      next.set(id, {
        ...line,
        ...asked,
        ...(forward !== undefined && { forward }),
      });
    }
  }
  const all = [...next.values(), ...added];
  if (all.length > TREE_LIMITS.levels) {
    throw new BadRequestException(TOO_MANY_LINES);
  }
  assertLines(all);
  return all;
}

/** Stores what differs between two lists of lines. Says whether any did. */
async function writeLines(
  tx: Tx,
  tree: { projectId: string; layoutId: string },
  before: readonly TreeLevel[],
  after: readonly EditedLine[],
): Promise<boolean> {
  const kept = new Map(after.map((line) => [line.id, line]));
  const removed = before.filter(({ id }) => !kept.has(id));
  if (removed.length) {
    await tx.treeLevel.deleteMany({
      where: { id: { in: removed.map(({ id }) => id) } },
    });
  }
  let changed = removed.length > 0;
  const stored = new Map(before.map((line) => [line.id, line]));
  for (const { id, forward, level, name } of after) {
    const line = id === null ? undefined : stored.get(id);
    if (!line) {
      await tx.treeLevel.create({
        data: { ...tree, forward, level, name },
        select: { id: true },
      });
    } else if (
      line.forward !== forward ||
      line.level !== level ||
      line.name !== name
    ) {
      await tx.treeLevel.update({
        where: { id: line.id },
        data: { forward, level, name },
        select: { id: true },
      });
    } else continue;
    changed = true;
  }
  return changed;
}

const sameLines = (
  seen: readonly TreeLevelPlace[],
  lines: readonly TreeLevelPlace[],
) =>
  seen.length === lines.length &&
  lines.every(({ id, forward }) =>
    seen.some((line) => line.id === id && line.forward === forward),
  );

/** Moves lines that go along with cards. Says whether any moved. */
async function moveLines(
  tx: Tx,
  lines: readonly TreeLevel[],
  wanted: readonly TreeLevelPlace[],
): Promise<boolean> {
  const forwards = new Map(wanted.map(({ id, forward }) => [id, forward]));
  if (forwards.size !== wanted.length) {
    throw new BadRequestException("Send each level line once.");
  }
  if (wanted.some(({ id }) => !lines.some((line) => line.id === id))) {
    throw new NotFoundException(LINE_GONE);
  }
  const next = lines.map((line) => ({
    ...line,
    forward: forwards.get(line.id) ?? line.forward,
  }));
  assertLines(next);
  const moved = next.filter((line, i) => line.forward !== lines[i]!.forward);
  for (const { id, forward } of moved) {
    await tx.treeLevel.update({
      where: { id },
      data: { forward },
      select: { id: true },
    });
  }
  return moved.length > 0;
}

async function storedPlaces(
  tx: Tx,
  layoutId: string,
): Promise<ReadonlyMap<string, TreePlace>> {
  const places = await tx.treePlace.findMany({
    where: { layoutId },
    select: PLACE_COLUMNS,
  });
  return new Map(places.map((place) => [place.entityId, place]));
}

/** The shown places of cards without a stored one, each card once. */
const unplaced = (
  shown: readonly TreePlace[],
  stored: ReadonlyMap<string, TreePlace>,
): TreePlace[] => [
  ...new Map(
    shown
      .filter(({ entityId }) => !stored.has(entityId))
      .map((place) => [place.entityId, place]),
  ).values(),
];

/**
 * Stores places, except of cards that someone deleted since the page was
 * read. Returns the ids of the others.
 */
async function writePlaces(
  tx: Tx,
  projectId: string,
  layoutId: string,
  places: readonly TreePlace[],
): Promise<ReadonlySet<string>> {
  if (!places.length) return new Set();
  const present = await entitiesOfWorld(
    tx,
    projectId,
    places.map(({ entityId }) => entityId),
  );
  const written = places.filter(({ entityId }) => present.has(entityId));
  await tx.$executeRaw`
    INSERT INTO "tree_places"
      ("projectId", "layoutId", "entityId", "forward", "side")
    SELECT ${projectId}, ${layoutId}, place.*
    FROM unnest(
      ${written.map(({ entityId }) => entityId)}::text[],
      ${written.map(({ forward }) => forward)}::int[],
      ${written.map(({ side }) => side)}::int[]
    ) AS place
    ON CONFLICT ("layoutId", "entityId")
      DO UPDATE SET "forward" = EXCLUDED."forward", "side" = EXCLUDED."side"`;
  return present;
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
