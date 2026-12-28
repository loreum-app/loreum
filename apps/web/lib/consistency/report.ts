import type { WorldProblemKind } from "@loreum/types";
import { ApiError } from "@/lib/api";

/** What each kind of problem is called, in the order they are listed. */
export const PROBLEM_KINDS: { kind: WorldProblemKind; label: string }[] = [
  { kind: "before-birth", label: "Before they were born" },
  { kind: "after-death", label: "After they died" },
  { kind: "ends-before-start", label: "Ends before it starts" },
  { kind: "outside-era", label: "Outside its era" },
  { kind: "age", label: "Ages that don't fit" },
  { kind: "two-places", label: "In two places at once" },
  { kind: "relationships", label: "Relationships that don't fit together" },
  { kind: "shared-name", label: "Names that two records share" },
  { kind: "names-hidden", label: "Events that name what readers can't see" },
  { kind: "dead-link", label: "Links that lead nowhere" },
];

/** What to tell someone whose request failed. `otherwise` is for a lost connection. */
export function requestProblem(err: unknown, otherwise: string): string {
  if (!(err instanceof ApiError)) return otherwise;
  return err.status === 429
    ? "Too many requests in a short time. Wait a minute and try again."
    : err.message;
}
