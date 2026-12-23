import type { WorldPerson, WorldRole } from "@loreum/types";
import type { PrismaService } from "../prisma/prisma.service";
import { displayName } from "./member-abilities";

/** How a deleted account is credited. */
export const FORMER_ACCOUNT: WorldPerson = {
  userId: null,
  name: "Former member",
  avatarUrl: null,
  role: null,
};

/**
 * The people behind these user ids as one world credits them: their name,
 * and their role there now. Someone who left the world keeps the credit for
 * what they wrote, with a null role.
 */
export async function worldPeople(
  prisma: PrismaService,
  project: { id: string; ownerId: string },
  userIds: Iterable<string | null>,
): Promise<Map<string, WorldPerson>> {
  const ids = [...new Set([...userIds].filter((id): id is string => !!id))];
  if (ids.length === 0) return new Map();
  const [users, members] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, username: true, avatarUrl: true },
    }),
    prisma.worldMember.findMany({
      where: { projectId: project.id, userId: { in: ids } },
      select: { userId: true, role: true, status: true },
    }),
  ]);
  const roles = new Map<string, WorldRole>(
    members
      .filter((m) => m.status !== "REMOVED")
      .map((m) => [m.userId, m.role]),
  );
  roles.set(project.ownerId, "OWNER");
  return new Map(
    users.map((user) => [
      user.id,
      {
        userId: user.id,
        name: displayName(user),
        avatarUrl: user.avatarUrl,
        role: roles.get(user.id) ?? null,
      },
    ]),
  );
}

export function personOf(
  people: Map<string, WorldPerson>,
  userId: string | null,
): WorldPerson {
  return (userId && people.get(userId)) || FORMER_ACCOUNT;
}
