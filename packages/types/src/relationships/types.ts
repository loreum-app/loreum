import type { EntityNameBound } from "../entities/types";

export type RelationshipKind = "general" | "membership";

/**
 * What a relationship says of its source and target, for skill and tech
 * trees and the game data export: the source needs the target, or is strong against it.
 */
export const RELATIONSHIP_MEANINGS = ["needs", "strong_against"] as const;
export type RelationshipMeaning = (typeof RELATIONSHIP_MEANINGS)[number];

/**
 * What a relationship's source is to its target in the family tree, when an
 * author chose it. "none" keeps a relationship out of the tree whatever its
 * labels say.
 */
export const RELATIONSHIP_FAMILIES = [
  "parent",
  "adoptive_parent",
  "step_parent",
  "foster_parent",
  "other_parent",
  "child",
  "adoptive_child",
  "step_child",
  "foster_child",
  "other_child",
  "partner",
  "sibling",
  "none",
] as const;
export type RelationshipFamily = (typeof RELATIONSHIP_FAMILIES)[number];

/**
 * Which way a skill tree or tech tree reads: "down" has what is needed first
 * at the top, "up" at the bottom, and "across" on the left.
 */
export const TREE_DIRECTIONS = ["down", "up", "across"] as const;
export type TreeDirection = (typeof TREE_DIRECTIONS)[number];

export const TREE_LIMITS = {
  /** Cards that one request places. */
  cards: 5000,
  /** How far from the middle a card can be, in pixels. */
  position: 1_000_000,
  /** Level lines across one tree. */
  levels: 50,
  /** The highest level a line can ask for; the lowest is 1. */
  level: 1_000_000,
  /** Letters in the name of a level line. */
  levelName: 60,
} as const;

/** Which tree: each has a direction and an arrangement of its own. */
export interface TreeView {
  /** The slug of a custom type; null for everything that has a line. */
  type: string | null;
  /** Only the type's entries whose link field holds this record. */
  link: { field: string; entityId: string } | null;
}

/**
 * Where a card is in a tree, in whole pixels, whichever way the tree reads.
 * `forward` grows from what is needed first to what comes later: down, up, or
 * to the right. `side` grows to the right in a tree that reads down or up, and
 * downwards in one that reads across. A card is 144 by 144.
 */
export interface TreePlace {
  entityId: string;
  forward: number;
  side: number;
}

/** Where a level line is, like a place's `forward`. */
export interface TreeLevelPlace {
  id: string;
  forward: number;
}

/**
 * A line across a tree. Every card whose middle is past it needs its level or
 * its name, of which one is set. Levels rise in the direction the tree reads.
 */
export interface TreeLevel extends TreeLevelPlace {
  level: number | null;
  name: string | null;
}

/**
 * What a record needs because of level lines: the strictest of all the trees
 * it is in, and at least what the records it needs ask for.
 */
export interface LevelRequirement {
  level: number | null;
  name: string | null;
}

/** How a tree is laid out, as far as the reader can see its records. */
export interface TreeLayout {
  /**
   * The direction an author chose for this tree, or else for its whole type.
   * Null when neither has one.
   */
  direction: TreeDirection | null;
  /** The same for every direction; empty when the app arranges the tree. */
  places: TreePlace[];
  /** The level lines, in the direction the tree reads. */
  levels: TreeLevel[];
  /**
   * What records need, from the lines of all the world's trees. A record that
   * needs no level is not here.
   */
  requirements: ({ entityId: string } & LevelRequirement)[];
}

/** One end of a relationship's period, shaped like an other name's. */
export interface RelationshipBound extends EntityNameBound {
  /** True when the end's event was deleted; the date is the one it kept. */
  needsEvent: boolean;
}

/**
 * Where a period falls on the world's timeline: era years in standard
 * calendars, the world's own values in custom ones. null means open on that
 * side, or an end that can't be placed in this calendar.
 */
export interface TimelinePeriod {
  start: number | null;
  end: number | null;
}

/** An entity's age at a moment. Wording comes from ageText in @loreum/references. */
export interface EntityAge {
  /** "character" reads "age N"; "organization" reads "founded N years earlier". */
  kind: "character" | "organization";
  /** Whole years from the entity's start to the moment, or to its end when the moment is after it. */
  years: number;
  /** True when the moment is after the entity's end, so the age stopped there. */
  ended: boolean;
  /** When ended: the end's date as the world writes dates, e.g. "4 ABY". Otherwise null. */
  endDate: string | null;
  /** Set when endDate names a day, so a sentence says "on" it, not "in" it. */
  endsOnDay?: true;
  /**
   * Set when a date gives only a year, season, or month, so the last birthday
   * may not have passed yet.
   */
  approximate?: true;
}

/** Where an entity's existence starts and ends, from its status changes. */
export interface EntityLife {
  /** Position of its earliest life-start status change; null when none resolves. */
  start: number | null;
  /** Position of the life end that holds (one no later return undid); null when none. */
  end: number | null;
  /** The end's date as the world writes dates; null when end is null. */
  endDate: string | null;
  /**
   * Every life end after the start, in timeline order: where it is, its date
   * as the world writes dates, and `until`, where a later life-start change
   * (a return, such as "Alive" after "Deceased") undid it, or null for an
   * end that holds. The age stops at an end until its `until`, then counts
   * on from the start. `onDay` is set when the date names a day. Absent in
   * lives built before returns were read.
   */
  deaths?: {
    at: number;
    date: string | null;
    onDay?: true;
    until: number | null;
  }[];
}

/** Fields every relationship response carries. */
export interface RelationshipCore {
  /** Hidden from players and the public wiki. */
  secret: boolean;
  id: string;
  kind: RelationshipKind;
  /** Null when only the labels say what it is. */
  meaning: RelationshipMeaning | null;
  /** The label read from the source side ("Father of"). */
  label: string;
  /** The label read from the target side ("Son of"); null for a one-way relationship. */
  targetLabel: string | null;
  /**
   * Deprecated, read-only: true when both labels match, ignoring case. Use
   * `targetLabel`.
   */
  bidirectional: boolean;
  /**
   * The author's choice of what the source is to the target in the family
   * tree. Null leaves it to the labels: see familyMeaning in
   * @loreum/references.
   */
  family: RelationshipFamily | null;
  description: string | null;
  /** Null when the relationship is open at the start. */
  start: RelationshipBound | null;
  /** Null when the relationship is open at the end. */
  end: RelationshipBound | null;
  /** Where each end falls on the world's timeline. */
  period: TimelinePeriod;
  /** The source entity's age at period.start; null when no age applies. */
  sourceAge: EntityAge | null;
  /** The target entity's age at period.start; null when no age applies. */
  targetAge: EntityAge | null;
}

export interface Relationship extends RelationshipCore {
  projectId: string;
  sourceEntityId: string;
  targetEntityId: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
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
