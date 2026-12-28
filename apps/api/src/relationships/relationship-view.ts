import { sameLabel, type Period } from "@loreum/references";
import type { Visibility } from "../world-access/visibility";
import type {
  EntityLife,
  Relationship,
  RelationshipCore,
  RelationshipMeaning,
} from "@loreum/types";
import type { EntityType, Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { ageAt, loadEntityLives } from "../entities/entity-life";
import {
  loadStatusCalendar,
  type StatusCalendar,
} from "../entities/entity-statuses";
import {
  boundEventSelect,
  boundPosition,
  boundView,
  type BoundSide,
  type StoredBound,
} from "../timeline/period-bounds";

const entityRef = {
  select: { id: true, name: true, slug: true, type: true },
} as const;

/** Prisma include for a relationship's entities and the events its ends name. */
export const relationshipInclude = {
  sourceEntity: entityRef,
  targetEntity: entityRef,
  startEvent: { select: boundEventSelect },
  endEvent: { select: boundEventSelect },
} as const satisfies Prisma.RelationshipInclude;

export type RelationshipRow = Prisma.RelationshipGetPayload<{
  include: typeof relationshipInclude;
}>;

/**
 * Prisma select for the columns relationshipCore reads. Callers add
 * `sourceEntity` and `targetEntity` selects with at least `type`.
 */
export const relationshipCoreSelect = {
  id: true,
  kind: true,
  meaning: true,
  label: true,
  targetLabel: true,
  family: true,
  description: true,
  secret: true,
  sourceEntityId: true,
  targetEntityId: true,
  startDate: true,
  startDateValue: true,
  startDetachedEventId: true,
  endDate: true,
  endDateValue: true,
  endDetachedEventId: true,
  startEvent: { select: boundEventSelect },
  endEvent: { select: boundEventSelect },
} as const satisfies Prisma.RelationshipSelect;

/** The stored columns that place a relationship's ends. */
type BoundColumns = Pick<
  RelationshipRow,
  | "startEvent"
  | "startDate"
  | "startDateValue"
  | "startDetachedEventId"
  | "endEvent"
  | "endDate"
  | "endDateValue"
  | "endDetachedEventId"
>;

/** A row read with relationshipCoreSelect and both entities' types. */
export type RelationshipCoreRow = Prisma.RelationshipGetPayload<{
  select: typeof relationshipCoreSelect;
}> & {
  sourceEntity: { type: EntityType };
  targetEntity: { type: EntityType };
};

function storedBound(row: BoundColumns, side: BoundSide): StoredBound {
  return side === "start"
    ? {
        event: row.startEvent,
        date: row.startDate,
        dateValue: row.startDateValue,
        detachedEventId: row.startDetachedEventId,
      }
    : {
        event: row.endEvent,
        date: row.endDate,
        dateValue: row.endDateValue,
        detachedEventId: row.endDetachedEventId,
      };
}

function endView(
  row: BoundColumns,
  side: BoundSide,
  calendar: StatusCalendar,
): Relationship["start"] {
  const stored = storedBound(row, side);
  const view = boundView(stored, side, calendar);
  if (!view) return null;
  return {
    ...view,
    needsEvent: stored.event === null && stored.detachedEventId !== null,
  };
}

/**
 * Where a stored relationship starts and ends on the timeline. An end that is
 * open, or that can't be placed in the world's calendar, is null.
 */
export function relationshipPeriod(
  row: BoundColumns,
  mode: StatusCalendar["mode"],
): Period {
  return {
    start: boundPosition(storedBound(row, "start"), "start", mode) ?? null,
    end: boundPosition(storedBound(row, "end"), "end", mode) ?? null,
  };
}

/**
 * Whether a relationship reads the same from both sides: the deprecated
 * `bidirectional` flag, derived from its labels.
 */
export function isTwoWay(label: string, targetLabel: string | null): boolean {
  return targetLabel !== null && sameLabel(label, targetLabel);
}

/**
 * The fields every relationship response carries. Each side's age is that
 * entity's age at the relationship's start, from `lives` (by entity id; see
 * loadEntityLives). Callers choose which status changes the lives count, so
 * the public wiki passes lives without secret changes.
 */
export function relationshipCore(
  row: RelationshipCoreRow,
  calendar: StatusCalendar,
  lives: ReadonlyMap<string, EntityLife>,
): RelationshipCore {
  const period = relationshipPeriod(row, calendar.mode);
  const ageOf = (entityId: string, type: EntityType) =>
    ageAt(lives.get(entityId), type, period.start, calendar.mode);
  return {
    id: row.id,
    kind: row.kind,
    meaning: row.meaning,
    label: row.label,
    targetLabel: row.targetLabel,
    bidirectional: isTwoWay(row.label, row.targetLabel),
    family: row.family,
    description: row.description,
    secret: row.secret,
    start: endView(row, "start", calendar),
    end: endView(row, "end", calendar),
    period,
    sourceAge: ageOf(row.sourceEntityId, row.sourceEntity.type),
    targetAge: ageOf(row.targetEntityId, row.targetEntity.type),
  };
}

/** The API's shape of a stored relationship (see relationshipCore). */
export function relationshipView(
  row: RelationshipRow,
  calendar: StatusCalendar,
  lives: ReadonlyMap<string, EntityLife>,
): Relationship {
  return {
    ...relationshipCore(row, calendar, lives),
    projectId: row.projectId,
    sourceEntityId: row.sourceEntityId,
    targetEntityId: row.targetEntityId,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    createdAt: row.createdAt.toISOString(),
    sourceEntity: row.sourceEntity,
    targetEntity: row.targetEntity,
  };
}

/** The ids of the entities on either side of these relationships. */
export function relationshipEntityIds(
  rows: readonly { sourceEntityId: string; targetEntityId: string }[],
): string[] {
  return [
    ...new Set(rows.flatMap((r) => [r.sourceEntityId, r.targetEntityId])),
  ];
}

/**
 * Stored relationships as API views, with ages from the lives of the
 * entities they connect, counting only status changes the reader may see.
 */
export async function relationshipViews(
  db: Tx,
  projectId: string,
  rows: readonly RelationshipRow[],
  reader: Visibility,
): Promise<Relationship[]> {
  const calendar = await loadStatusCalendar(db, projectId);
  const lives = await loadEntityLives(
    db,
    projectId,
    relationshipEntityIds(rows),
    {
      includeSecret: reader.shownSecrets,
      hiddenStatuses: reader.hidden?.statuses,
      calendar,
    },
  );
  return rows.map((row) => relationshipView(row, calendar, lives));
}

/**
 * A world's relationships as API views, newest first. `entity` keeps those
 * touching one entity (by slug); `id` keeps one relationship. Ages count
 * only status changes the reader may see.
 */
export async function loadRelationships(
  db: Tx,
  projectId: string,
  options: {
    reader: Visibility;
    entity?: string;
    id?: string;
    /** Only those with this meaning, or with any. */
    meaning?: RelationshipMeaning | "any";
  },
): Promise<Relationship[]> {
  const where: Prisma.RelationshipWhereInput = { projectId };
  if (options.id) where.id = options.id;
  if (options.meaning) {
    where.meaning = options.meaning === "any" ? { not: null } : options.meaning;
  }
  if (options.entity) {
    where.OR = [
      { sourceEntity: { slug: options.entity } },
      { targetEntity: { slug: options.entity } },
    ];
  }
  const rows = await db.relationship.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: relationshipInclude,
  });
  return relationshipViews(db, projectId, rows, options.reader);
}
