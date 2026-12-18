"use client";

import { createContext, useContext } from "react";
import type { MyWorldMembership } from "@loreum/types";

/*
 * The membership context and the rule for who may author. It is separate from
 * lib/members.ts so that lib/project-context.tsx can read it: members.ts
 * imports project-context, and project-context's useWorldReadOnly needs the
 * membership.
 */

/**
 * The signed-in person's membership of the open world, or null while
 * collaboration is off (the API hides the members routes then). While an
 * author views the world as a player it describes that player.
 */
const MembershipContext = createContext<MyWorldMembership | null>(null);

export const MembershipProvider = MembershipContext.Provider;

export function useMembership(): MyWorldMembership | null {
  return useContext(MembershipContext);
}

/**
 * Whether a membership may create and edit the world's records: the owner or
 * an active Author/GM, and not while viewing the world as a player. The
 * world's own read-only state is checked separately.
 */
export function membershipCanAuthor(membership: MyWorldMembership): boolean {
  return (
    membership.viewingAs === null &&
    membership.status === "ACTIVE" &&
    (membership.role === "OWNER" || membership.role === "AUTHOR")
  );
}
