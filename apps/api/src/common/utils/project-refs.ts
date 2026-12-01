import { BadRequestException } from "@nestjs/common";
import { Prisma } from "../../../generated/prisma/client";

/**
 * Guards against cross-project references. Several DTOs accept raw ids
 * (timeline events, scenes, item types, maps, parent organizations); without
 * these checks a caller could link their record to a row in someone else's
 * project and read its fields back through an include.
 */

function reject(field: string): never {
  throw new BadRequestException(`${field} does not belong to this project`);
}

export async function assertTimelineEventInProject(
  prisma: Prisma.TransactionClient,
  projectId: string,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  const row = await prisma.timelineEvent.findFirst({
    where: { id, projectId },
    select: { id: true },
  });
  if (!row) reject("timelineEventId");
}

export async function assertSceneInProject(
  prisma: Prisma.TransactionClient,
  projectId: string,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  const row = await prisma.scene.findFirst({
    where: { id, chapter: { work: { projectId } } },
    select: { id: true },
  });
  if (!row) reject("sceneId");
}

export async function assertItemTypeInProject(
  prisma: Prisma.TransactionClient,
  projectId: string,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  const row = await prisma.itemType.findFirst({
    where: { id, projectId },
    select: { id: true },
  });
  if (!row) reject("itemTypeId");
}

export async function assertMapInProject(
  prisma: Prisma.TransactionClient,
  projectId: string,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  const row = await prisma.map.findFirst({
    where: { id, projectId },
    select: { id: true },
  });
  if (!row) reject("mapId");
}

export async function assertOrganizationInProject(
  prisma: Prisma.TransactionClient,
  projectId: string,
  entityId: string | null | undefined,
): Promise<void> {
  if (!entityId) return;
  const row = await prisma.entity.findFirst({
    where: { id: entityId, projectId, type: "ORGANIZATION" },
    select: { id: true },
  });
  if (!row) reject("parentOrgId");
}

/** Every id must name an entity in the project; used for entity_ref values. */
export async function assertEntitiesInProject(
  prisma: Prisma.TransactionClient,
  projectId: string,
  ids: string[],
): Promise<void> {
  if (!ids.length) return;
  const found = await prisma.entity.findMany({
    where: { id: { in: ids }, projectId },
    select: { id: true },
  });
  const known = new Set(found.map((e) => e.id));
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length) {
    throw new BadRequestException(
      `Invalid custom fields: no entity in this world has the id ${missing.map((id) => `"${id}"`).join(", ")}.`,
    );
  }
}
