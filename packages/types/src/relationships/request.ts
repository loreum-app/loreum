import type { EntityNameBoundInput } from "../entities/request";
import type { RelationshipKind } from "./types";

export interface CreateRelationshipRequest {
  sourceEntitySlug: string;
  targetEntitySlug: string;
  label: string;
  /** The label read from the target side; empty or null for a one-way relationship. */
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
