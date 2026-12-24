import { useMembership } from "@/lib/members";

/**
 * Whether conversations, story facts, and the story checker show here.
 * Players and readers never see them, nor does an author who views the world
 * as one. A read-only author can look at them.
 */
export function useReadsStories(): boolean {
  const membership = useMembership();
  return (
    membership === null ||
    (membership.role !== "PLAYER" && membership.viewingAs === null)
  );
}
