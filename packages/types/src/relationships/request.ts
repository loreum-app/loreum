import type { EntityNameBoundInput } from "../entities/request";
import type { RelationshipKind } from "./types";

export interface CreateRelationshipRequest {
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
}

export interface UpdateRelationshipRequest {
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
}

export interface RelationshipFilterParams {
  entity?: string;
  source?: string;
  target?: string;
}
