"use client";

import { createContext, useContext } from "react";
import { useAuth } from "@/lib/auth-context";
import { useProject } from "@/lib/project-context";
import type { MyWorldMembership, WorldKind, WorldRole } from "@loreum/types";

/**
 * What a role is called in a world: an Author/GM is a GM in a game and an
 * Author in a story; a player is a Player in a game and a Reader in a story.
 * Matches the API's roleLabel.
 */
export function roleLabel(kind: WorldKind, role: WorldRole): string {
  if (role === "OWNER") return "Owner";
  if (role === "AUTHOR") return kind === "GAME" ? "GM" : "Author";
  return kind === "GAME" ? "Player" : "Reader";
}

/** "a GM", "an Author", "a Player", "a Reader". */
export function withArticle(label: string): string {
  return /^[AEIOU]/.test(label) ? `an ${label}` : `a ${label}`;
}

export const INVITE_EXPIRY_DAYS = [1, 7, 30] as const;
/** The most people one player link can admit; the API refuses more. */
export const MAX_INVITE_USES = 10;

/**
 * The signed-in person's membership of the open world, or null while
 * collaboration is off (the API hides the members routes then).
 */
const MembershipContext = createContext<MyWorldMembership | null>(null);

export const MembershipProvider = MembershipContext.Provider;

export function useMembership(): MyWorldMembership | null {
  return useContext(MembershipContext);
}

/** What the signed-in person may manage in the open world. */
export interface WorldAccess {
  isOwner: boolean;
  /** The owner, or an active Author/GM with admin rights. */
  isAdmin: boolean;
  /** A member over the owner's plan limits: reads, edits nothing. */
  readOnly: boolean;
}

const NO_ACCESS: WorldAccess = {
  isOwner: false,
  isAdmin: false,
  readOnly: true,
};

/**
 * The signed-in person's access to the open world, for hiding controls the
 * API would refuse. Without a membership (collaboration is off, or it
 * couldn't load) only the world's owner gets owner access; anyone else gets
 * none, so a failed load hides controls instead of showing them.
 */
export function useWorldAccess(): WorldAccess {
  const membership = useMembership();
  const { project } = useProject();
  const { user } = useAuth();
  if (membership) {
    return {
      isOwner: membership.role === "OWNER",
      isAdmin: membership.isAdmin,
      readOnly: membership.status === "READ_ONLY",
    };
  }
  if (user && user.id === project.ownerId) {
    return { isOwner: true, isAdmin: true, readOnly: false };
  }
  return NO_ACCESS;
}
