import { ageText, sideLabel } from "@loreum/references";
import type {
  EntityAge,
  RelationshipBound,
  RelationshipCore,
  RelationshipKind,
  TimelinePeriod,
} from "@loreum/types";

interface OtherEntity {
  id: string;
  name: string;
  slug: string;
  type: string;
}

/** A relationship as get_entity lists it: read from one entity's side. */
export interface RelationshipFromSide {
  id: string;
  kind: RelationshipKind;
  direction: "outgoing" | "incoming";
  /** This entity's side; null for the target side of a one-way relationship. */
  label: string | null;
  otherSideLabel: string | null;
  /** Deprecated: label and otherSideLabel match ignoring case. */
  bidirectional: boolean;
  description: string | null;
  start: RelationshipBound | null;
  end: RelationshipBound | null;
  period: TimelinePeriod;
  /** This entity's age at the start; the other side's age is not shown. */
  age: EntityAge | null;
  ageText: string | null;
  other: OtherEntity;
}

/**
 * A hub relationship read from this entity's side: `side` is the side this
 * entity is on, and `other` the entity on the other side.
 */
export function relationshipFromSide(
  rel: RelationshipCore,
  side: "source" | "target",
  other: OtherEntity,
): RelationshipFromSide {
  const age = side === "source" ? rel.sourceAge : rel.targetAge;
  // A one-way relationship has one label, written from the source side; the
  // target side has none of its own.
  const labelOn = (from: "source" | "target"): string | null => {
    const { text, oneWay } = sideLabel(rel, from);
    return oneWay && from === "target" ? null : text;
  };
  return {
    id: rel.id,
    kind: rel.kind,
    direction: side === "source" ? "outgoing" : "incoming",
    label: labelOn(side),
    otherSideLabel: labelOn(side === "source" ? "target" : "source"),
    bidirectional: rel.bidirectional,
    description: rel.description,
    start: rel.start,
    end: rel.end,
    period: rel.period,
    age,
    ageText: age ? ageText(age) : null,
    other: {
      id: other.id,
      name: other.name,
      slug: other.slug,
      type: other.type,
    },
  };
}

function boundText(bound: RelationshipBound): string | null {
  if (bound.eventName) {
    return bound.eventDate
      ? `${bound.eventName} (${bound.eventDate})`
      : bound.eventName;
  }
  return bound.date;
}

/**
 * One line of a document's relationship list: "Son of Anakin Skywalker, from
 * Birth of Luke (19 BBY), under a year old". The target side of a one-way
 * relationship reads "Leia Organa: Sister of", since its label is written
 * from the other side.
 */
export function relationshipLine(rel: RelationshipFromSide): string {
  const head =
    rel.label !== null
      ? `${rel.label} ${rel.other.name}`
      : `${rel.other.name}: ${rel.otherSideLabel}`;
  const from = rel.start && boundText(rel.start);
  return `- ${head}${from ? `, from ${from}` : ""}${rel.ageText ? `, ${rel.ageText}` : ""}`;
}
