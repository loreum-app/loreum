import type {
  EntityAge,
  RelationshipBound,
  RelationshipCore,
  RelationshipKind,
  TimelinePeriod,
} from "@loreum/types";
import {
  ageText,
  findMembershipOverlaps,
  labelReadsAsPhrase,
  sideLabel,
} from "@loreum/references";
import { namePeriod } from "@/lib/entity-names";

/** The entity at the other end of a relationship. */
export interface RelatedEntity {
  id: string;
  name: string;
  slug: string;
  type: string;
}

/** A relationship as one entity's page reads it. */
export interface SideRow<E extends RelatedEntity = RelatedEntity> {
  id: string;
  /** Which end of the relationship this entity is. */
  side: "source" | "target";
  kind: RelationshipKind;
  /** The label from this entity's side, or the source's label when `oneWay`. */
  label: string;
  /**
   * True when this entity is the target of a relationship without a target
   * label, so the label is the other entity's and reads "<other>: <label>".
   */
  oneWay: boolean;
  other: E;
  description: string | null;
  start: RelationshipBound | null;
  end: RelationshipBound | null;
  period: TimelinePeriod;
  /** This entity's own age at the start; never the other side's. */
  age: EntityAge | null;
}

function sideRow<E extends RelatedEntity>(
  rel: RelationshipCore,
  side: "source" | "target",
  other: E,
): SideRow<E> {
  const { text, oneWay } = sideLabel(rel, side);
  return {
    id: rel.id,
    side,
    kind: rel.kind,
    label: text,
    oneWay: side === "target" && oneWay,
    other,
    description: rel.description,
    start: rel.start,
    end: rel.end,
    period: rel.period,
    age: side === "source" ? rel.sourceAge : rel.targetAge,
  };
}

/**
 * An entity's relationships read from its side: outgoing ones, then incoming
 * ones, each in the given order. A relationship of the entity with itself
 * appears once, from the source side.
 */
export function sideRows<E extends RelatedEntity>(entity: {
  sourceRelationships: readonly (RelationshipCore & { targetEntity: E })[];
  targetRelationships: readonly (RelationshipCore & { sourceEntity: E })[];
}): SideRow<E>[] {
  const outgoing = entity.sourceRelationships.map((rel) =>
    sideRow(rel, "source", rel.targetEntity),
  );
  const outgoingIds = new Set(outgoing.map((row) => row.id));
  const incoming = entity.targetRelationships
    .filter((rel) => !outgoingIds.has(rel.id))
    .map((rel) => sideRow(rel, "target", rel.sourceEntity));
  return [...outgoing, ...incoming];
}

/** A sentence split around the other entity's name, so pages can link it. */
export interface SentenceParts {
  before: string;
  name: string;
  after: string;
}

export interface SentenceOptions {
  /** Include "from X to Y". Defaults to true. */
  period?: boolean;
  /** Include this entity's age at the start. Defaults to true. */
  age?: boolean;
}

export function sentenceParts(
  row: SideRow,
  { period = true, age = true }: SentenceOptions = {},
): SentenceParts {
  const details = [
    period ? namePeriod(row) : null,
    age && row.age ? ageText(row.age) : null,
  ]
    .filter((detail) => detail !== null)
    .map((detail) => `, ${detail}`)
    .join("");
  return row.oneWay
    ? { before: "", name: row.other.name, after: `: ${row.label}${details}` }
    : { before: `${row.label} `, name: row.other.name, after: details };
}

/**
 * A relationship as one sentence from this entity's side: "Father of Luke
 * Skywalker, from 19 BBY, age 22", or "Anakin Skywalker: Father of, from
 * 19 BBY" when only the other side has a label.
 */
export function relationshipSentence(
  row: SideRow,
  options?: SentenceOptions,
): string {
  const { before, name, after } = sentenceParts(row, options);
  return `${before}${name}${after}`;
}

/** Whether a relationship has a start or an end, so it doesn't hold throughout the story. */
export function hasPeriod(row: Pick<SideRow, "start" | "end">): boolean {
  return row.start !== null || row.end !== null;
}

/**
 * Where a row's start sorts: open starts first, then placed starts in
 * timeline order, then starts that have no position in this calendar.
 */
function startSortKey(row: SideRow): number {
  if (row.start === null) return -Infinity;
  return row.period.start ?? Infinity;
}

/**
 * Orders rows by start: open starts first, then by position, then starts
 * that can't be placed. Rows that tie are ordered by the other entity's name.
 */
export function compareByStart(a: SideRow, b: SideRow): number {
  const aStart = startSortKey(a);
  const bStart = startSortKey(b);
  if (aStart !== bStart) return aStart < bStart ? -1 : 1;
  return a.other.name.localeCompare(b.other.name);
}

/** The ids of memberships that overlap another membership of the same pair. */
export function overlappingMembershipIds(
  rels: Parameters<typeof findMembershipOverlaps>[0],
): Set<string> {
  return new Set(findMembershipOverlaps(rels).flat());
}

/**
 * What the author should fix about a relationship. `overlaps` holds the ids
 * of memberships that overlap another membership of the same pair.
 */
export function relationshipFlags(
  rel: RelationshipCore,
  overlaps: ReadonlySet<string>,
): string[] {
  const flags: string[] = [];
  if (rel.targetLabel === null) flags.push("Add the other side's label");
  if (rel.kind === "membership" && !labelReadsAsPhrase(rel.label)) {
    flags.push('Edit the role into a phrase, such as "Leader of"');
  }
  if (overlaps.has(rel.id)) {
    flags.push("Overlaps another membership of the same pair");
  }
  return flags;
}
