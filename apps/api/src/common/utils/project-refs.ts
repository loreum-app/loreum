import { BadRequestException } from "@nestjs/common";
import { Prisma } from "../../../generated/prisma/client";
import type { Visibility } from "../../world-access/visibility";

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

export async function assertChapterInProject(
  prisma: Prisma.TransactionClient,
  projectId: string,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  const row = await prisma.chapter.findFirst({
    where: { id, work: { projectId } },
    select: { id: true },
  });
  if (!row) reject("chapterId");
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

/**
 * Maps entity references, each an entity id or the slug the writer knows it
 * by, to ids. A reference that matches neither is left out, so the caller's
 * own check reports it as unknown. That includes an entity the writer may
 * not see, and the current slug of one that goes by another name at the
 * story cutoff (see Visibility.reachesEntityAt): a match would confirm it.
 */
export async function resolveEntityRefs(
  prisma: Prisma.TransactionClient,
  projectId: string,
  refs: string[],
  writer: Visibility,
): Promise<Map<string, string>> {
  const wanted = [...new Set(refs)];
  if (!wanted.length) return new Map();
  const asOf = writer.hidden?.asOf ?? new Map<string, { slug: string }>();
  const renamed = [...asOf]
    .filter(([, { slug }]) => wanted.includes(slug))
    .map(([id]) => id);
  const found = await prisma.entity.findMany({
    where: {
      projectId,
      OR: [{ id: { in: [...wanted, ...renamed] } }, { slug: { in: wanted } }],
    },
    select: { id: true, slug: true },
  });
  const known = found
    .filter(({ id }) => !writer.hides(id))
    .map(({ id, slug }) => ({ id, slug: asOf.get(id)?.slug ?? slug }));
  // A current slug wins over a cutoff name's, as in resolveEntityAddress.
  known.sort((a, b) => Number(asOf.has(b.id)) - Number(asOf.has(a.id)));
  return idsByRef(wanted, known);
}

/** Maps quest references, each an id or a current slug, as resolveEntityRefs does. */
export async function resolveQuestRefs(
  prisma: Prisma.TransactionClient,
  projectId: string,
  refs: string[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(refs)];
  if (!wanted.length) return new Map();
  const found = await prisma.quest.findMany({
    where: {
      projectId,
      OR: [{ id: { in: wanted } }, { slug: { in: wanted } }],
    },
    select: { id: true, slug: true },
  });
  return idsByRef(wanted, found);
}

/** Each reference that is a found record's id or slug, with that record's id. */
function idsByRef(
  refs: readonly string[],
  found: readonly { id: string; slug: string }[],
): Map<string, string> {
  const ids = new Set(found.map((e) => e.id));
  const bySlug = new Map(found.map((e) => [e.slug, e.id]));
  const resolved = new Map<string, string>();
  for (const ref of refs) {
    const id = ids.has(ref) ? ref : bySlug.get(ref);
    if (id) resolved.set(ref, id);
  }
  return resolved;
}

/**
 * A custom type given by its id or current slug, as its id. A reference that
 * matches neither comes back as it was, so the caller's own check reports it.
 */
export async function resolveItemTypeRef(
  prisma: Prisma.TransactionClient,
  projectId: string,
  ref: string,
): Promise<string> {
  const found = await prisma.itemType.findMany({
    where: { projectId, OR: [{ id: ref }, { slug: ref }] },
    select: { id: true },
  });
  // An id match wins over a slug match, as it does for entity references.
  return (found.find((t) => t.id === ref) ?? found[0])?.id ?? ref;
}

/** Every id must name an entity in the project; used for entity_ref values. */
export async function assertEntitiesInProject(
  prisma: Prisma.TransactionClient,
  projectId: string,
  ids: string[],
  /** Records the writer may not see, which count as missing. */
  hidden: (id: string) => boolean = () => false,
): Promise<void> {
  if (!ids.length) return;
  const found = await prisma.entity.findMany({
    where: { id: { in: ids }, projectId },
    select: { id: true },
  });
  assertAllFound("entity", ids, found, hidden);
}

/** Every id must name a quest in the project; used for entity_ref values. */
export async function assertQuestsInProject(
  prisma: Prisma.TransactionClient,
  projectId: string,
  ids: string[],
  /** Quests the writer may not see, which count as missing. */
  hidden: (id: string) => boolean = () => false,
): Promise<void> {
  if (!ids.length) return;
  const found = await prisma.quest.findMany({
    where: { id: { in: ids }, projectId },
    select: { id: true },
  });
  assertAllFound("quest", ids, found, hidden);
}

function assertAllFound(
  noun: "entity" | "quest",
  ids: readonly string[],
  found: readonly { id: string }[],
  hidden: (id: string) => boolean,
): void {
  const known = new Set(found.map((e) => e.id).filter((id) => !hidden(id)));
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length) {
    throw new BadRequestException(
      `Invalid custom fields: no ${noun} in this world has the id or slug ${missing.map((id) => `"${id}"`).join(", ")}.`,
    );
  }
}
