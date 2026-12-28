import type { ReferenceSource } from "../references";

/** What the consistency check looks for. */
export type WorldProblemKind =
  | "before-birth"
  | "after-death"
  | "ends-before-start"
  | "outside-era"
  | "age"
  | "two-places"
  | "relationships"
  | "shared-name"
  | "names-hidden"
  | "dead-link";

/** Something in a world's data that may be a mistake. */
export interface WorldProblem {
  /** Changes with the facts the problem rests on, so a dismissal ends then. */
  key: string;
  kind: WorldProblemKind;
  /**
   * The facts can't all be true as entered. False for what may be intended,
   * such as two people with one name.
   */
  likely: boolean;
  message: string;
  /** Where to look, the record to fix first. */
  records: ReferenceSource[];
  dismissed: boolean;
}

/** GET /projects/:slug/consistency, for authors only. */
export interface WorldCheckResult {
  problems: WorldProblem[];
  entityCount: number;
  eventCount: number;
  /** There are more problems than the list holds. */
  cutShort: boolean;
  /**
   * The kinds this answer says nothing about, because other searches took the
   * server's turns. The next check can include them.
   */
  unchecked: WorldProblemKind[];
}

/** POST /projects/:slug/consistency/dismissals */
export interface DismissProblemRequest {
  key: string;
}
