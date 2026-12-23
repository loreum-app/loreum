import { WORLD_KIND_RULES } from "@loreum/types";
import type { MemberRole, WorldKind } from "../../generated/prisma/client";

/** What a role is called in a world of this type. */
export function roleLabel(kind: WorldKind, role: MemberRole): string {
  const rules = WORLD_KIND_RULES[kind];
  return role === "AUTHOR" ? rules.author : rules.player;
}

/** "a GM", "an Author", "a Player", "a Reader". */
export function withArticle(label: string): string {
  return /^[AEIOU]/.test(label) ? `an ${label}` : `a ${label}`;
}
