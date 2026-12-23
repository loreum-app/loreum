import type { Prisma, WorldKind } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { PLAN_LIMIT_REASON } from "../world-access/world-viewer";
import type { AccountPlan } from "./account-plan";
import { PLAN_LIMITS } from "./entitlements.service";

/**
 * One limit the owner's plan sets on members. `authors` is every Author/GM
 * across the owner's worlds, one entry per person, because a seat is a
 * person. Each world's players are a group of their own, one entry per
 * member.
 */
export interface MemberLimitGroup {
  limit: number;
  entries: MemberLimitEntry[];
}

export interface MemberLimitEntry {
  /** The person's user id (authors) or the member's id (players). */
  key: string;
  /** The member rows the entry stands for; an Author/GM has one per world. */
  memberIds: string[];
  /** The owner chose to keep them active (WorldMember.keptOverLimit). */
  kept: boolean;
  /** When they joined; for an Author/GM, their first world. */
  joinedAt: Date;
}

export interface MemberLimitWorld {
  id: string;
  slug: string;
  name: string;
  kind: WorldKind;
}

/** Every member group of one owner, as their plan counts them now. */
export interface MemberLimits {
  authors: MemberLimitGroup;
  /** The worlds the owner's Authors/GMs are in, by name. */
  authorWorlds: MemberLimitWorld[];
  /** Players the plan allows in each world. */
  playerLimit: number;
  /** Players per world, for each of the owner's worlds that has any. */
  players: { world: MemberLimitWorld; group: MemberLimitGroup }[];
}

/**
 * Members a plan's limits apply to: active ones, and those the limits made
 * read-only, who become active again when there is room. Members who joined
 * while billing was off are grandfathered and never count.
 */
export function limitedMembersWhere(
  ownerId: string,
): Prisma.WorldMemberWhereInput {
  return {
    project: { ownerId },
    grandfathered: false,
    OR: [
      { status: "ACTIVE" },
      { status: "READ_ONLY", statusReason: PLAN_LIMIT_REASON },
    ],
  };
}

/**
 * Reads the owner's members and the limits their plan sets: Authors/GMs at
 * most the paid seats minus the owner's own (none on a plan without
 * Authors/GMs), and players per world at most the plan's per-seat limit
 * times the seats.
 */
export async function readMemberLimits(
  db: Tx,
  ownerId: string,
  account: Pick<AccountPlan, "plan" | "seats">,
): Promise<MemberLimits> {
  const limits = PLAN_LIMITS[account.plan];
  const rows = await db.worldMember.findMany({
    where: limitedMembersWhere(ownerId),
    select: {
      id: true,
      userId: true,
      role: true,
      keptOverLimit: true,
      createdAt: true,
      project: { select: { id: true, slug: true, name: true, kind: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const authors = new Map<string, MemberLimitEntry>();
  const authorWorlds = new Map<string, MemberLimitWorld>();
  const players = new Map<
    string,
    { world: MemberLimitWorld; group: MemberLimitGroup }
  >();
  const playerLimit = limits.playersPerWorldPerSeat * account.seats;
  for (const row of rows) {
    if (row.role === "AUTHOR") {
      authorWorlds.set(row.project.id, row.project);
      const entry = authors.get(row.userId);
      if (entry) {
        // Rows come oldest first, so the first one is when they joined.
        entry.memberIds.push(row.id);
        entry.kept ||= row.keptOverLimit;
      } else {
        authors.set(row.userId, {
          key: row.userId,
          memberIds: [row.id],
          kept: row.keptOverLimit,
          joinedAt: row.createdAt,
        });
      }
      continue;
    }
    let world = players.get(row.project.id);
    if (!world) {
      world = {
        world: row.project,
        group: { limit: playerLimit, entries: [] },
      };
      players.set(row.project.id, world);
    }
    world.group.entries.push({
      key: row.id,
      memberIds: [row.id],
      kept: row.keptOverLimit,
      joinedAt: row.createdAt,
    });
  }

  return {
    authors: {
      limit: limits.includesAuthors ? account.seats - 1 : 0,
      entries: [...authors.values()],
    },
    authorWorlds: [...authorWorlds.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    playerLimit,
    players: [...players.values()],
  };
}

export function isOverLimit(group: MemberLimitGroup): boolean {
  return group.entries.length > group.limit;
}

/**
 * The keys of the entries that stay active: the ones the owner kept, then
 * those who joined earliest, up to the limit. The people who joined most
 * recently become read-only first, so the default is the same every time
 * and the owner can see it during the notice.
 */
export function stayingKeys(group: MemberLimitGroup): Set<string> {
  const ordered = [...group.entries].sort(
    (a, b) =>
      Number(b.kept) - Number(a.kept) ||
      a.joinedAt.getTime() - b.joinedAt.getTime() ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  return new Set(ordered.slice(0, group.limit).map((entry) => entry.key));
}
