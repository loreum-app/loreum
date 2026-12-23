import { BadRequestException } from "@nestjs/common";
import { WORLD_KIND_RULES, type QuestEntityRef } from "@loreum/types";
import type { EntityType, Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";

export const entityRefSelect = {
  id: true,
  name: true,
  slug: true,
  imageUrl: true,
} satisfies Prisma.EntitySelect;

type EntityRefRow = Prisma.EntityGetPayload<{ select: typeof entityRefSelect }>;

/**
 * A linked entity in a response. EntityImageUrls.resolve replaces the image
 * with the one the entity shows and adds its crop.
 */
export function entityRef(row: EntityRefRow): QuestEntityRef;
export function entityRef(row: EntityRefRow | null): QuestEntityRef | null;
export function entityRef(row: EntityRefRow | null): QuestEntityRef | null {
  return row && { ...row, imageCrop: null };
}

/** Refuses writes to quests and conversations in a world that has none. */
export async function assertWorldHasQuests(
  db: Tx,
  projectId: string,
): Promise<void> {
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { kind: true },
  });
  if (!WORLD_KIND_RULES[project.kind].hasQuests) {
    throw new BadRequestException(
      "A Story world has no quests or conversations. Change the world to a tabletop game or a video game to use them.",
    );
  }
}

/** Refuses ids that name no entity of the type in this world. */
export async function assertEntitiesOfType(
  db: Tx,
  projectId: string,
  ids: readonly (string | null | undefined)[],
  type: EntityType,
  field: string,
): Promise<void> {
  const wanted = [...new Set(ids.filter((id) => id != null))];
  if (!wanted.length) return;
  const found = await db.entity.findMany({
    where: { projectId, id: { in: wanted }, type },
    select: { id: true },
  });
  const known = new Set(found.map((entity) => entity.id));
  const missing = wanted.find((id) => !known.has(id));
  if (missing !== undefined) {
    throw new BadRequestException(
      `${field} "${missing}" is not a ${type.toLowerCase()} in this world.`,
    );
  }
}
