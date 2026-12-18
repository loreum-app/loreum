import { ForbiddenException } from "@nestjs/common";
import type { MemberAbilities } from "@loreum/types";
import {
  WORLD_READ_ONLY_MESSAGE,
  type EntitlementsService,
} from "../billing/entitlements.service";
import type { PrismaService } from "../prisma/prisma.service";
import { canConnectMcp, type WorldViewer } from "../world-access/world-viewer";

/** What the viewer may do with comments and notes right now. */
export interface ViewerAbilities extends MemberAbilities {
  /**
   * Write anything at all: private notes, and editing or deleting their own
   * comments. False while the world or the membership is read-only.
   */
  write: boolean;
  /** Why the viewer can't write, as a refusal says it; null while they can. */
  readOnlyReason: string | null;
}

const MEMBER_READ_ONLY_MESSAGE =
  "Your membership is read-only while the world's owner is over their plan's limits.";

/**
 * The viewer's abilities. The owner and Authors/GMs have them all; a player
 * has the switches the world's admins set. Nobody writes in a world its
 * owner's plan made read-only, the rule the audit ledger applies to every
 * other write (see EntitlementsService.isReadOnly), and a read-only member
 * (over the owner's plan limits) reads and writes nothing, as the spec's
 * Billing section says.
 */
export async function abilitiesOf(
  prisma: PrismaService,
  entitlements: Pick<EntitlementsService, "isReadOnly">,
  viewer: WorldViewer,
): Promise<ViewerAbilities> {
  const readOnlyReason = entitlements.isReadOnly(viewer.project)
    ? WORLD_READ_ONLY_MESSAGE
    : viewer.member?.status === "READ_ONLY"
      ? MEMBER_READ_ONLY_MESSAGE
      : null;
  const write = readOnlyReason === null;
  // A read-only member still connects, with read-only access.
  const connectAi = canConnectMcp(viewer);
  if (viewer.role !== "PLAYER" || !viewer.member) {
    return {
      write,
      readOnlyReason,
      comment: write,
      partyNotes: write,
      connectAi,
    };
  }
  const switches = await prisma.worldMember.findUniqueOrThrow({
    where: { id: viewer.member.id },
    select: { canComment: true, canPartyNotes: true },
  });
  return {
    write,
    readOnlyReason,
    comment: write && switches.canComment,
    partyNotes: write && switches.canPartyNotes,
    connectAi,
  };
}

/** Refuses any write by a viewer who can't write (see abilitiesOf). */
export function assertWritable(abilities: ViewerAbilities): void {
  if (abilities.readOnlyReason !== null) {
    throw new ForbiddenException(abilities.readOnlyReason);
  }
}

/** The owner and Authors/GMs, who read GM-only comments and notes. */
export function isAuthorRole(viewer: WorldViewer): boolean {
  return viewer.role === "OWNER" || viewer.role === "AUTHOR";
}

/** A person's name as the world shows it. */
export function displayName(user: {
  name: string | null;
  username: string;
}): string {
  return user.name?.trim() || user.username;
}

/*
 * Rules the owner hasn't settled yet. Each is kept here, in one place, so
 * changing it is a one-line edit.
 */

/**
 * Who deletes other people's comments and shared notes: the owner and
 * Authors/GMs with admin rights.
 */
export function canModerate(viewer: WorldViewer): boolean {
  return viewer.isAdmin;
}

/**
 * Whether anyone who may write party notes may edit another member's party
 * note, which is how players help write session notes. When false, only the
 * writer edits it.
 */
export const PARTY_EDITS_PARTY_NOTES = true;
