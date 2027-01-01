import { BadRequestException } from "@nestjs/common";
import { WORLD_KIND_RULES, type QuestEntityRef } from "@loreum/types";
import type { EntityType, Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { omit } from "../common/utils/omit";

export const entityRefSelect = {
  id: true,
  name: true,
  slug: true,
  imageUrl: true,
} satisfies Prisma.EntitySelect;

/** For a link that the database doesn't keep within one world; see inWorld. */
export const scopedRefSelect = {
  ...entityRefSelect,
  projectId: true,
} satisfies Prisma.EntitySelect;

/** The linked record without its world, or null when it is of another world. */
export function inWorld<T extends { projectId: string }>(
  projectId: string,
  row: T | null,
): Omit<T, "projectId"> | null {
  if (row?.projectId !== projectId) return null;
  return omit(row, "projectId");
}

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

/**
 * The ids that name a character in this world: a Character, or a record whose
 * type the world marks as characters.
 */
export async function charactersAmong(
  db: Tx,
  projectId: string,
  ids: string[],
  { orOrganization = false }: { orOrganization?: boolean } = {},
): Promise<Set<string>> {
  const found = await db.entity.findMany({
    where: {
      projectId,
      id: { in: ids },
      OR: [
        { type: "CHARACTER" },
        { item: { is: { itemType: { is: { actsAsCharacter: true } } } } },
        ...(orOrganization ? [{ type: "ORGANIZATION" as const }] : []),
      ],
    },
    select: { id: true },
  });
  return new Set(found.map((entity) => entity.id));
}

/** Refuses ids that name no character in this world. */
export async function assertCharacters(
  db: Tx,
  projectId: string,
  ids: readonly (string | null | undefined)[],
  field: string,
  {
    orOrganization = false,
    linked = [],
  }: {
    orOrganization?: boolean;
    /** Linked already, so they stay when their type stops being characters. */
    linked?: readonly (string | null)[];
  } = {},
): Promise<void> {
  const added = [...new Set(ids.filter((id) => id != null))].filter(
    (id) => !linked.includes(id),
  );
  if (!added.length) return;
  const known = await charactersAmong(db, projectId, added, { orOrganization });
  const missing = added.find((id) => !known.has(id));
  if (missing !== undefined) {
    throw new BadRequestException(
      `${field} "${missing}" is not a character${orOrganization ? " or an organization" : ""} in this world.`,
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
