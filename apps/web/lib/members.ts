"use client";

import { createContext, useContext } from "react";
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
