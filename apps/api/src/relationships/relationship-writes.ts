import { BadRequestException, ConflictException } from "@nestjs/common";
import { meaningText, periodsOverlap, type Period } from "@loreum/references";
import type {
  EntityNameBoundInput,
  RelabelInput,
  RelationshipFamily,
  RelationshipKind,
  RelationshipMeaning,
} from "@loreum/types";
import type { EntityType } from "../../generated/prisma/client";
import { lockRecords, type Tx } from "../audit/record-snapshot";
import type { LedgerWriter } from "../audit/audit-ledger.service";
import {
  loadStatusCalendar,
  type StatusCalendar,
} from "../entities/entity-statuses";
import {
  assertPeriodOrder,
  boundPosition,
  checkBound,
  type CheckedBound,
  keptDetachment,
  loadBoundEvents,
  type BoundSide,
} from "../timeline/period-bounds";
import {
  relationshipInclude,
  relationshipPeriod,
  type RelationshipRow,
} from "./relationship-view";

export const MAX_LABEL_LENGTH = 100;

interface LabelInput {
  label?: string;
  targetLabel?: string | null;
  /** Deprecated; see prepareLabels. */
  bidirectional?: boolean;
}

export interface PreparedLabels {
  label: string;
  targetLabel: string | null;
}

function checkLabel(raw: string, what: string): string {
  const text = raw.trim();
  if (text.length === 0) {
    throw new BadRequestException(`The ${what} can't be empty.`);
  }
  if (text.length > MAX_LABEL_LENGTH) {
    throw new BadRequestException(
      `The ${what} is longer than ${MAX_LABEL_LENGTH} characters.`,
    );
  }
  return text;
}

/**
 * The labels to store for a write. A label the write changes is trimmed and
 * must be 1 to 100 characters; one resent exactly as stored is kept as is.
 * Omitted labels keep the stored ones. Older clients that send
 * `bidirectional: true` and no `targetLabel` get the same label on both
 * sides; `bidirectional: false` is ignored, so it never erases a stored
 * other-side label.
 *
 * A new relationship needs both labels, and so does a write that changes
 * either one. Relationships stored before each side had a label can have no
 * `targetLabel`; a write that leaves both labels as they are (a period or a
 * description) still saves on one of those.
 */
export function prepareLabels(
  input: LabelInput,
  stored?: PreparedLabels,
): PreparedLabels {
  // A label resent exactly as stored is kept without the length rule: labels
  // copied from older data (migrated organization roles) can be longer than
  // 100 characters, and a client that resends one unchanged mustn't fail.
  const label =
    input.label === undefined || input.label === stored?.label
      ? stored?.label
      : checkLabel(input.label, "label");
  if (label === undefined) {
    throw new BadRequestException("The label can't be empty.");
  }

  let targetLabel: string | null;
  if (
    input.targetLabel !== undefined &&
    input.targetLabel === stored?.targetLabel
  ) {
    targetLabel = stored.targetLabel;
  } else if (input.targetLabel !== undefined) {
    targetLabel =
      input.targetLabel === null
        ? null
        : checkLabel(input.targetLabel, "other-side label");
  } else if (input.bidirectional === true) {
    targetLabel = label;
  } else {
    targetLabel = stored?.targetLabel ?? null;
  }

  const changed =
    stored === undefined ||
    label !== stored.label ||
    targetLabel !== stored.targetLabel;
  if (changed && targetLabel === null) {
    throw new BadRequestException(
      "The other-side label can't be empty. When the relationship reads the same both ways, send the label again as the other-side label.",
    );
  }
  return { label, targetLabel };
}

/**
 * Writes the label on one side of a relationship for a change of the
 * entity's gender (see EntitiesService.updateWithRelabels), and records it.
 * The relationship is locked before it is checked, so the check sees the
 * latest committed row. Refused when the relationship was deleted, no longer
 * has the entity on that side, or the label there is no longer `from`, the
 * text the author saw.
 */
export async function relabelSide(
  tx: Tx,
  ledger: LedgerWriter,
  projectId: string,
  entityId: string,
  input: RelabelInput,
): Promise<void> {
  const to = checkLabel(
    input.to,
    input.side === "source" ? "label" : "other-side label",
  );
  const before = await ledger.capture(
    projectId,
    "Relationship",
    input.relationshipId,
    "update",
  );
  const current = await tx.relationship.findFirst({
    where: { id: input.relationshipId, projectId },
    include: {
      sourceEntity: { select: { name: true } },
      targetEntity: { select: { name: true } },
    },
  });
  if (!current) {
    throw new ConflictException(
      `The relationship "${input.from}" was deleted after the list was loaded. Reload the list and try again.`,
    );
  }

  const isSource = input.side === "source";
  const owner = isSource ? current.sourceEntityId : current.targetEntityId;
  const stored = isSource ? current.label : current.targetLabel;
  if (owner !== entityId || stored !== input.from) {
    // Named as the author reads it from that side; a one-way relationship
    // has no label on its target side, so it is named from its source.
    const [label, other] =
      !isSource && current.targetLabel !== null
        ? [current.targetLabel, current.sourceEntity.name]
        : [current.label, current.targetEntity.name];
    throw new ConflictException(
      `The relationship "${label} ${other}" changed after the list was loaded. Reload the list and try again.`,
    );
  }
  if (to === stored) return;

  await tx.relationship.update({
    where: { id: current.id },
    data: isSource ? { label: to } : { targetLabel: to },
  });
  await ledger.record({
    projectId,
    operation: "UPDATE",
    model: "Relationship",
    targetId: current.id,
    before,
  });
}

interface BoundsInput {
  start?: EntityNameBoundInput | null;
  end?: EntityNameBoundInput | null;
}

/** The stored bounds of a relationship, with the events its ends name. */
export type StoredRelationshipBounds = Pick<
  RelationshipRow,
  | "startEvent"
  | "startEventId"
  | "startDate"
  | "startDateValue"
  | "startDetachedEventId"
  | "endEvent"
  | "endEventId"
  | "endDate"
  | "endDateValue"
  | "endDetachedEventId"
>;

/** The columns of a relationship's bounds, in the form to store. */
export interface RelationshipBoundColumns {
  startEventId: string | null;
  startDate: string | null;
  startDateValue: number | null;
  startDetachedEventId: string | null;
  endEventId: string | null;
  endDate: string | null;
  endDateValue: number | null;
  endDetachedEventId: string | null;
}

export interface RelationshipBoundData {
  /**
   * The columns to write. For a stored relationship, a side the request
   * leaves undefined is absent, so a write can't put back a value that
   * changed after the row was read (an event deleted in between).
   */
  columns: Partial<RelationshipBoundColumns>;
  /**
   * Where the period starts and ends on the timeline, null for an open end.
   * A stored end that can't be placed in the world's calendar counts as open.
   */
  period: { start: number | null; end: number | null };
}

interface PreparedSide {
  eventId: string | null;
  date: string | null;
  dateValue: number | null;
  detachedEventId: string | null;
  position: number | null;
}

/**
 * The bounds to store for a write to the relationship labelled
 * `subjectLabel`. A side the request leaves undefined keeps the stored bound;
 * null opens it; a bound it sends is checked (see checkBound) and replaces
 * it. A side that stays at the same place keeps the event it lost to a
 * delete. Throws BadRequestException when a bound is invalid or the period
 * ends before it starts.
 */
export async function prepareBounds(
  db: Tx,
  projectId: string,
  subjectLabel: string,
  input: BoundsInput,
  stored: StoredRelationshipBounds | null,
): Promise<RelationshipBoundData> {
  const [calendar, eventsById] = await Promise.all([
    loadStatusCalendar(db, projectId),
    loadBoundEvents(db, projectId, [input.start, input.end]),
  ]);
  const subject = `the relationship "${subjectLabel}"`;

  const prepareSide = (side: BoundSide): PreparedSide => {
    const before = stored && {
      eventId: stored[`${side}EventId`],
      date: stored[`${side}Date`],
      dateValue: stored[`${side}DateValue`],
    };
    const sent = input[side];
    if (sent === undefined) {
      const position = stored
        ? boundPosition(
            {
              event: stored[`${side}Event`],
              date: stored[`${side}Date`],
              dateValue: stored[`${side}DateValue`],
              detachedEventId: stored[`${side}DetachedEventId`],
            },
            side,
            calendar.mode,
          )
        : null;
      return {
        eventId: before?.eventId ?? null,
        date: before?.date ?? null,
        dateValue: before?.dateValue ?? null,
        detachedEventId: stored?.[`${side}DetachedEventId`] ?? null,
        position: position ?? null,
      };
    }
    const checked = checkBound(
      sent,
      side,
      subject,
      calendar.mode,
      calendar.labels,
      eventsById,
    );
    const after = {
      eventId: checked?.eventId ?? null,
      date: checked?.date ?? null,
      dateValue: checked?.dateValue ?? null,
    };
    return {
      ...after,
      detachedEventId: keptDetachment(
        calendar.mode,
        stored && before
          ? { marker: stored[`${side}DetachedEventId`], ...before }
          : undefined,
        after,
      ),
      position: checked?.position ?? null,
    };
  };

  const start = prepareSide("start");
  const end = prepareSide("end");
  const placed = (side: PreparedSide): CheckedBound | null =>
    side.position === null
      ? null
      : {
          eventId: side.eventId,
          date: side.date,
          dateValue: side.dateValue,
          position: side.position,
        };
  assertPeriodOrder(placed(start), placed(end), subject);

  const columnsOf = (side: BoundSide, prepared: PreparedSide) =>
    stored && input[side] === undefined
      ? {}
      : {
          [`${side}EventId`]: prepared.eventId,
          [`${side}Date`]: prepared.date,
          [`${side}DateValue`]: prepared.dateValue,
          [`${side}DetachedEventId`]: prepared.detachedEventId,
        };

  return {
    columns: { ...columnsOf("start", start), ...columnsOf("end", end) },
    period: { start: start.position, end: end.position },
  };
}

/**
 * Refuses a kind its two entities can't have: a membership runs from a
 * character to an organization. Keeping that direction fixed lets the overlap
 * rule key memberships on the ordered (source, target) pair.
 */
export function assertKindFits(
  kind: RelationshipKind,
  source: { type: EntityType },
  target: { type: EntityType },
): void {
  if (
    kind === "membership" &&
    (source.type !== "CHARACTER" || target.type !== "ORGANIZATION")
  ) {
    throw new BadRequestException(
      "A membership runs from a character to an organization.",
    );
  }
}

/** Refuses a meaning on a membership, and one of an entity with itself. */
export function assertMeaningFits(
  meaning: RelationshipMeaning | null | undefined,
  kind: RelationshipKind,
  sourceId: string,
  targetId: string,
): void {
  if (!meaning) return;
  if (kind === "membership") {
    throw new BadRequestException(
      "A membership can't also say what needs what. Make a second relationship for that.",
    );
  }
  if (sourceId === targetId) {
    throw new BadRequestException(
      meaning === "needs"
        ? "An entity can't need itself."
        : "An entity can't be strong against itself.",
    );
  }
}

/** Refuses a family meaning on a relationship that isn't between characters. */
export function assertFamilyFits(
  family: RelationshipFamily | null | undefined,
  kind: RelationshipKind,
  source: { type: EntityType },
  target: { type: EntityType },
): void {
  if (!family) return;
  if (
    kind !== "general" ||
    source.type !== "CHARACTER" ||
    target.type !== "CHARACTER"
  ) {
    throw new BadRequestException(
      "Only a relationship between two characters can be in the family tree.",
    );
  }
}

/**
 * Serialises the writes that compare a relationship with others of the same
 * source and target. Every write that adds a membership or a meaning, or
 * changes a membership's period or the kind, meaning, or ends of either,
 * takes it, and so does every undo that restores one, so two of them can't
 * both pass the check. Taken after the record locks of the write or undo.
 */
export async function lockRelationshipPair(
  db: Tx,
  projectId: string,
  sourceId: string,
  targetId: string,
): Promise<void> {
  await lockRelationshipPairs(db, projectId, [[sourceId, targetId]]);
}

/** Locks several pairs like lockRelationshipPair, in the order listed. */
export async function lockRelationshipPairs(
  db: Tx,
  projectId: string,
  pairs: readonly (readonly [sourceId: string, targetId: string])[],
): Promise<void> {
  await lockRecords(
    db,
    pairs.map(([sourceId, targetId]) => ({
      projectId,
      model: "Relationship",
      targetId: `pair:${sourceId}:${targetId}`,
    })),
  );
}

/**
 * Whether another relationship than `id` says the same of the same two
 * records. The caller holds the pair's lock.
 */
export async function hasMeaning(
  db: Tx,
  projectId: string,
  {
    id,
    sourceEntityId,
    targetEntityId,
    meaning,
  }: {
    /** The relationship being written; null for a new one. */
    id: string | null;
    sourceEntityId: string;
    targetEntityId: string;
    meaning: RelationshipMeaning;
  },
): Promise<boolean> {
  const same = await db.relationship.findFirst({
    where: {
      projectId,
      sourceEntityId,
      targetEntityId,
      meaning,
      ...(id && { id: { not: id } }),
    },
    select: { id: true },
  });
  return same !== null;
}

/**
 * Refuses a meaning that another relationship of the same source and target
 * has already. Takes the pair's lock first, so two concurrent writes can't
 * both pass; call it inside the write's transaction.
 */
export async function assertMeaningIsNew(
  db: Tx,
  projectId: string,
  id: string | null,
  meaning: RelationshipMeaning,
  source: { id: string; name: string },
  target: { id: string; name: string },
): Promise<void> {
  await lockRelationshipPair(db, projectId, source.id, target.id);
  const taken = await hasMeaning(db, projectId, {
    id,
    sourceEntityId: source.id,
    targetEntityId: target.id,
    meaning,
  });
  if (taken) {
    throw new ConflictException(
      `The world already has a relationship that says ${meaningText(meaning, source.name, target.name)}.`,
    );
  }
}

/**
 * The first membership, by id, of the same character and organization whose
 * period overlaps `period`, or null. Touching ends don't overlap, and a
 * stored end that can't be placed counts as open. `exceptId` is the
 * membership being written. The caller holds the pair's lock.
 */
async function findOverlappingMembership(
  db: Tx,
  projectId: string,
  sourceId: string,
  targetId: string,
  period: Period,
  exceptId: string | null,
  mode: StatusCalendar["mode"],
): Promise<RelationshipRow | null> {
  const others = await db.relationship.findMany({
    where: {
      projectId,
      kind: "membership",
      sourceEntityId: sourceId,
      targetEntityId: targetId,
    },
    include: relationshipInclude,
  });
  return firstOverlapping(others, period, exceptId, mode);
}

/** findOverlappingMembership among the pair's memberships already read. */
export function firstOverlapping(
  memberships: readonly RelationshipRow[],
  period: Period,
  exceptId: string | null,
  mode: StatusCalendar["mode"],
): RelationshipRow | null {
  return (
    memberships
      .filter(({ id }) => id !== exceptId)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .find((other) =>
        periodsOverlap(period, relationshipPeriod(other, mode)),
      ) ?? null
  );
}

/**
 * Refuses a membership whose period overlaps another membership of the same
 * character and organization (see findOverlappingMembership). Takes the
 * pair's lock first, so two concurrent writes for one pair can't both pass
 * the check; call it inside the write's transaction.
 *
 * Within one write the pair lock comes after the relationship's own record
 * lock. An MCP batch holds its locks until it commits, though, so two batches
 * can still lock in opposite orders (A creates a membership of pair P and
 * then updates relationship Y; B updates Y and then creates a membership of
 * P). Postgres detects that deadlock and rolls one back, and the ledger's
 * retryConflicts runs it again.
 */
export async function assertNoMembershipOverlap(
  db: Tx,
  projectId: string,
  sourceId: string,
  targetId: string,
  period: Period,
  exceptId: string | null,
  names: { character: string; organization: string },
): Promise<void> {
  await lockRelationshipPair(db, projectId, sourceId, targetId);
  const calendar = await loadStatusCalendar(db, projectId);
  const overlapping = await findOverlappingMembership(
    db,
    projectId,
    sourceId,
    targetId,
    period,
    exceptId,
    calendar.mode,
  );
  if (overlapping) {
    throw new ConflictException(
      `This membership of ${names.character} in ${names.organization} overlaps another one (relationship ${overlapping.id}). Memberships of the same pair can't overlap; end one before the other starts.`,
    );
  }
}
