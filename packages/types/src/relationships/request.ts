import type { ExpectsValues } from "../api/types";
import type {
  CreateEntityRequest,
  EntityNameBoundInput,
} from "../entities/request";
import type { RecordKnowledgeChange } from "../knowledge";
import type {
  RelationshipFamily,
  RelationshipKind,
  RelationshipMeaning,
  TreeDirection,
  TreeLevelPlace,
  TreePlace,
  TreeView,
} from "./types";

export interface CreateRelationshipRequest {
  /** Hide it from players and the public wiki. Defaults to false. */
  secret?: boolean;
  sourceEntitySlug: string;
  targetEntitySlug: string;
  label: string;
  /**
   * The label read from the target side. Required: the API refuses a create
   * without it, unless the deprecated `bidirectional` is true.
   */
  targetLabel?: string | null;
  kind?: RelationshipKind;
  /** What the source needs or is strong against; not for a membership. */
  meaning?: RelationshipMeaning | null;
  /** Between two characters only. Null leaves it to the labels. */
  family?: RelationshipFamily | null;
  description?: string | null;
  metadata?: Record<string, any>;
  /** Deprecated: true sets `targetLabel` to `label` when it is not given. */
  bidirectional?: boolean;
  start?: EntityNameBoundInput | null;
  end?: EntityNameBoundInput | null;
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
}

/** A new entity and its first relationship, saved together. */
export interface CreateLinkedEntityRequest {
  entity: CreateEntityRequest;
  /** The entity that the new one is related to. */
  otherEntitySlug: string;
  /** Which end of the relationship the new entity is. */
  newEntityIs: "source" | "target";
  label: string;
  /** The label read from the target side. */
  targetLabel: string;
  meaning?: RelationshipMeaning;
  /** Where its card goes in the tree it was added to. */
  place?: NewCardPlace;
}

/** The place of a new card, and where the tree's other cards are shown. */
export interface NewCardPlace extends TreeView {
  forward: number;
  side: number;
  others: TreePlace[];
}

/** Puts cards of a tree somewhere else. */
export interface ArrangeTreeRequest extends TreeView {
  moved: TreePlace[];
  /**
   * Where the other cards are shown. Those without a stored place keep this
   * one, so that a move never makes them shift.
   */
  others: TreePlace[];
  /**
   * Every stored place that the change was worked out from. The change is
   * refused when the stored places are no longer these.
   */
  seen?: TreePlace[];
  /** Level lines that move along with the cards. */
  levels?: TreeLevelPlace[];
  /** Every level line the change was worked out from, like `seen`. */
  seenLevels?: TreeLevelPlace[];
}

/** Draws a line across a tree, with either a level or a name. */
export interface AddTreeLevelRequest extends TreeView {
  level?: number | null;
  name?: string | null;
  forward: number;
  /** Where the tree's cards are shown; see ArrangeTreeRequest. */
  others: TreePlace[];
}

/** Moves a level line, or gives it another level or name. */
export interface UpdateTreeLevelRequest extends TreeView {
  level?: number | null;
  name?: string | null;
  forward?: number;
  /** Where the tree's cards are shown; see ArrangeTreeRequest. */
  others?: TreePlace[];
}

/** Chooses which way a tree reads, for everyone. */
export interface TreeDirectionRequest extends TreeView {
  direction: TreeDirection;
}

export interface UpdateRelationshipRequest extends ExpectsValues {
  /** Hide it from players and the public wiki. Defaults to false. */
  secret?: boolean;
  /** True swaps the source and the target, and keeps everything else. */
  swapEnds?: boolean;
  label?: string;
  /**
   * The label read from the target side. A change to either label must leave
   * both non-empty; null is accepted only where the stored one is null too.
   */
  targetLabel?: string | null;
  kind?: RelationshipKind;
  /** What the source needs or is strong against; not for a membership. */
  meaning?: RelationshipMeaning | null;
  /** Between two characters only. Null leaves it to the labels. */
  family?: RelationshipFamily | null;
  description?: string | null;
  metadata?: Record<string, any>;
  /** Deprecated: true sets `targetLabel` to `label` when it is not given. */
  bidirectional?: boolean;
  start?: EntityNameBoundInput | null;
  end?: EntityNameBoundInput | null;
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
}

/** Sets what several relationships mean for the family tree at once. */
export interface SetRelationshipFamiliesRequest {
  changes: { id: string; family: RelationshipFamily | null }[];
}

/** How many relationships one SetRelationshipFamiliesRequest can change. */
export const MAX_FAMILY_CHANGES = 100;

export interface RelationshipFilterParams {
  entity?: string;
  source?: string;
  target?: string;
  /** Only those with this meaning, or with "any". */
  meaning?: RelationshipMeaning | "any";
}
