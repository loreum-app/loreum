"use client";

import { useAuth } from "@/lib/auth-context";
import { useProject } from "@/lib/project-context";
import {
  membershipCanAuthor,
  playerCharacterIds,
  useMembership,
} from "@/lib/membership-context";
import {
  WORLD_KIND_RULES,
  type WorldKind,
  type WorldRole,
} from "@loreum/types";

/** What a role is called in a world of this type. */
export function roleLabel(kind: WorldKind, role: WorldRole): string {
  if (role === "OWNER") return "Owner";
  const rules = WORLD_KIND_RULES[kind];
  return role === "AUTHOR" ? rules.author : rules.player;
}

/** The world types, in the order pickers list them. */
export const WORLD_KINDS: { value: WorldKind; name: string }[] = [
  { value: "STORY", name: "Story" },
  { value: "TABLETOP", name: "Tabletop game" },
  { value: "VIDEO_GAME", name: "Video game" },
];

/** Whether people play this world at a table; see WorldKindRules. */
export function playedAtTable(kind: WorldKind): boolean {
  return WORLD_KIND_RULES[kind].playedAtTable;
}

/** What the page that sets up players (or readers) is called. */
export function setupLabel(kind: WorldKind): string {
  return playedAtTable(kind) ? "Game setup" : "Reader setup";
}

/** Everyone a world is shown to, as "players" or "readers". */
export function audienceLabel(kind: WorldKind): string {
  return `${WORLD_KIND_RULES[kind].player.toLowerCase()}s`;
}

/** "a GM", "an Author", "a Player", "a Reader". */
export function withArticle(label: string): string {
  return /^[AEIOU]/.test(label) ? `an ${label}` : `a ${label}`;
}

export const INVITE_EXPIRY_DAYS = [1, 7, 30] as const;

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
    return {
      isOwner: membership.role === "OWNER",
      isAdmin: membership.isAdmin,
      readOnly: membership.status === "READ_ONLY",
      viewingAs: membership.viewingAs,
      canAuthor: worldWritable && membershipCanAuthor(membership),
      playerCharacterIds: worldWritable ? playerCharacterIds(membership) : [],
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
 * them (see the character page). An author viewing as a player gets that
 * player's answer, and the API refuses the save.
 */
export function canEditCharacter(
  access: WorldAccess,
  characterId: string,
): boolean {
  return access.canAuthor || access.playerCharacterIds.includes(characterId);
}
