import type { ExpectsValues } from "../api/types";
import type { EntityNameBoundInput } from "../entities/request";
import type { RecordKnowledgeChange } from "../knowledge";
import type { RelationshipKind } from "./types";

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
  label?: string;
  /**
   * The label read from the target side. A change to either label must leave
   * both non-empty; null is accepted only where the stored one is null too.
   */
  targetLabel?: string | null;
  kind?: RelationshipKind;
  description?: string | null;
  metadata?: Record<string, any>;
  /** Deprecated: true sets `targetLabel` to `label` when it is not given. */
  bidirectional?: boolean;
  start?: EntityNameBoundInput | null;
  end?: EntityNameBoundInput | null;
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
}

export interface RelationshipFilterParams {
  entity?: string;
  source?: string;
  target?: string;
}
