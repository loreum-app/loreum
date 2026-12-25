import type { EntityNameBoundInput } from "../entities/request";
import type { RecordKnowledgeChange } from "../knowledge";
import type { RelationshipFamily, RelationshipKind } from "./types";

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

export interface UpdateRelationshipRequest {
  /** Hide it from players and the public wiki. Defaults to false. */
  secret?: boolean;
  label?: string;
  /**
   * The label read from the target side. A change to either label must leave
   * both non-empty; null is accepted only where the stored one is null too.
   */
  targetLabel?: string | null;
  kind?: RelationshipKind;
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
}
