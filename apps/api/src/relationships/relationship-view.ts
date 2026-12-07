import { sameLabel, type Period } from "@loreum/references";
import type { Relationship } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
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

function storedBound(row: RelationshipRow, side: BoundSide): StoredBound {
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
  row: RelationshipRow,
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
  row: RelationshipRow,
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

/** A row with the derived `bidirectional` flag added. */
export function withTwoWayFlag<
  T extends { label: string; targetLabel: string | null },
>(row: T): T & { bidirectional: boolean } {
  return { ...row, bidirectional: isTwoWay(row.label, row.targetLabel) };
}

/**
 * The API's shape of a stored relationship. `bidirectional` is derived from
 * the labels. Ages are null until the callers that know each entity's life
 * supply them.
 */
export function relationshipView(
  row: RelationshipRow,
  calendar: StatusCalendar,
): Relationship {
  return {
    id: row.id,
    projectId: row.projectId,
    sourceEntityId: row.sourceEntityId,
    targetEntityId: row.targetEntityId,
    kind: row.kind,
    label: row.label,
    targetLabel: row.targetLabel,
    description: row.description,
    createdAt: row.createdAt.toISOString(),
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    bidirectional: isTwoWay(row.label, row.targetLabel),
    start: endView(row, "start", calendar),
    end: endView(row, "end", calendar),
    period: relationshipPeriod(row, calendar.mode),
    sourceAge: null,
    targetAge: null,
    sourceEntity: row.sourceEntity,
    targetEntity: row.targetEntity,
  };
}

/**
 * A world's relationships as API views, newest first. `entity` keeps those
 * touching one entity (by slug); `id` keeps one relationship.
 */
export async function loadRelationships(
  db: Tx,
  projectId: string,
  options: { entity?: string; id?: string } = {},
): Promise<Relationship[]> {
  const where: Prisma.RelationshipWhereInput = { projectId };
  if (options.id) where.id = options.id;
  if (options.entity) {
    where.OR = [
      { sourceEntity: { slug: options.entity } },
      { targetEntity: { slug: options.entity } },
    ];
  }
  const [rows, calendar] = await Promise.all([
    db.relationship.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: relationshipInclude,
    }),
    loadStatusCalendar(db, projectId),
  ]);
  return rows.map((row) => relationshipView(row, calendar));
}
