import type { EntityNameBound } from "../entities/types";

export type RelationshipKind = "general" | "membership";

/** One end of a relationship's period, shaped like an other name's. */
export interface RelationshipBound extends EntityNameBound {
  /** True when the end's event was deleted; the date is the one it kept. */
  needsEvent: boolean;
}

export interface Relationship {
  id: string;
  projectId: string;
  sourceEntityId: string;
  targetEntityId: string;
  kind: RelationshipKind;
  /** The label read from the source side. */
  label: string;
  /** The label read from the target side; null for a one-way relationship. */
  targetLabel: string | null;
  /**
   * Deprecated, read-only: true when both labels match, ignoring case. Use
   * `targetLabel`.
   */
  bidirectional: boolean;
  description: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  /** Null when the relationship is open at the start. */
  start: RelationshipBound | null;
  /** Null when the relationship is open at the end. */
  end: RelationshipBound | null;
  /**
   * Where each end falls on the world's timeline, as the calendar's number.
   * Null when the end is open or can't be placed in this calendar.
   */
  period: { start: number | null; end: number | null };
  /** The source entity's age at the start, when it can be worked out. */
  sourceAge: string | null;
  /** The target entity's age at the start, when it can be worked out. */
  targetAge: string | null;
  sourceEntity: {
    id: string;
    name: string;
    slug: string;
    type: string;
  };
  targetEntity: {
    id: string;
    name: string;
    slug: string;
    type: string;
  };
}
