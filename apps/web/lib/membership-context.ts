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

/**
 * The characters a player may edit: their assigned characters while they are
 * active. An author viewing the world as the player gets the same ones, to
 * see the controls the player sees; the API refuses to save. Empty for
 * authors, who may edit every character. The world's own read-only state is
 * checked separately.
 */
export function playerCharacterIds(membership: MyWorldMembership): string[] {
  return membership.role === "PLAYER" && membership.status === "ACTIVE"
    ? membership.characters.map((c) => c.id)
    : [];
}
