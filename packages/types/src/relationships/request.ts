import type { ExpectsValues } from "../api/types";
import type { EntityNameBoundInput } from "../entities/request";
import type { RecordKnowledgeChange } from "../knowledge";
import type {
  RelationshipFamily,
  RelationshipKind,
  RelationshipMeaning,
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
