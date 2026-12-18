"use client";

import { useAuth } from "@/lib/auth-context";
import { useProject } from "@/lib/project-context";
import { membershipCanAuthor, useMembership } from "@/lib/membership-context";
import type { WorldKind, WorldRole } from "@loreum/types";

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

export { MembershipProvider, useMembership } from "@/lib/membership-context";

/** What the signed-in person may do in the open world. */
export interface WorldAccess {
  isOwner: boolean;
  /** The owner, or an active Author/GM with admin rights. */
  isAdmin: boolean;
  /** A member over the owner's plan limits: reads, edits nothing. */
  readOnly: boolean;
  /** Set while an author views the world as one of its players. */
  viewingAs: { memberId: string; name: string } | null;
  /**
   * May create and edit the world's records: the owner or an active
   * Author/GM, not viewing as a player, in a world that accepts writes.
   */
  canAuthor: boolean;
  /**
   * The ids of the characters a player may edit: their assigned characters
   * while they are active and the world accepts writes. Empty for authors,
   * who may edit every character; see canEditCharacter.
   */
  playerCharacterIds: string[];
}

const NO_ACCESS: WorldAccess = {
  isOwner: false,
  isAdmin: false,
  readOnly: true,
  viewingAs: null,
  canAuthor: false,
  playerCharacterIds: [],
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
  const worldWritable = project.readOnlySince === null;
  if (membership) {
    const active =
      membership.status === "ACTIVE" && membership.viewingAs === null;
    return {
      isOwner: membership.role === "OWNER",
      isAdmin: membership.isAdmin,
      readOnly: membership.status === "READ_ONLY",
      viewingAs: membership.viewingAs,
      canAuthor: worldWritable && membershipCanAuthor(membership),
      playerCharacterIds:
        worldWritable && active && membership.role === "PLAYER"
          ? membership.characters.map((c) => c.id)
          : [],
    };
  }
  if (user && user.id === project.ownerId) {
    return {
      isOwner: true,
      isAdmin: true,
      readOnly: false,
      viewingAs: null,
      canAuthor: worldWritable,
      playerCharacterIds: [],
    };
  }
  return NO_ACCESS;
}

/**
 * Whether the signed-in person may edit a character: an author may edit any,
 * and a player their assigned characters, in the parts the API accepts from
 * them (see the character page). Nobody may while viewing as a player.
 */
export function canEditCharacter(
  access: WorldAccess,
  characterId: string,
): boolean {
  return access.canAuthor || access.playerCharacterIds.includes(characterId);
}
