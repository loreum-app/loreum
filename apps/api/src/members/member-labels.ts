import type { MemberRole, WorldKind } from "../../generated/prisma/client";

/**
 * What a role is called in a world: an Author/GM is a GM in a game and an
 * Author in a story; a player is a Player in a game and a Reader in a story.
 */
export function roleLabel(kind: WorldKind, role: MemberRole): string {
  if (role === "AUTHOR") return kind === "GAME" ? "GM" : "Author";
  return kind === "GAME" ? "Player" : "Reader";
}

/** "a GM", "an Author", "a Player", "a Reader". */
export function withArticle(label: string): string {
  return /^[AEIOU]/.test(label) ? `an ${label}` : `a ${label}`;
}
