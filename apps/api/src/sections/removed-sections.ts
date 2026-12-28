import type { SecretSectionInput } from "@loreum/types";
import type { KnowledgeGrant, Prisma } from "../../generated/prisma/client";
import { isAuthorsOnlyText, type SectionModel } from "./section-text";

/*
 * Who could read the secret sections that were removed. Deleting a section
 * deletes its grants, but it can come back under its id: through an undo in a
 * text that authors edit together, a cut and paste between two texts of the
 * record, or a browser that was offline. Its readers then come back only with
 * the words they could read. In every other case nobody can read the section,
 * and its authors are told.
 *
 * Each function runs in the transaction that changes the sections, once the
 * record is locked.
 */

type Db = Prisma.TransactionClient;

export interface SectionRecord {
  projectId: string;
  model: SectionModel;
  recordId: string;
}

/**
 * Remembers who can read these sections, which are about to be deleted. With
 * `restorable` false, or for a section of a text that only authors read, only
 * that someone could.
 */
export async function rememberReaders(
  db: Db,
  { projectId, model, recordId }: SectionRecord,
  sections: readonly { id: string; field: string; body: string }[],
  restorable: boolean,
): Promise<void> {
  if (!sections.length) return;
  const ids = sections.map(({ id }) => id);
  const grants = await db.knowledgeGrant.findMany({
    where: { projectId, sectionId: { in: ids } },
  });
  // What an earlier removal left would give back readers taken away since.
  await db.removedSection.deleteMany({ where: { projectId, id: { in: ids } } });
  await db.removedSection.createMany({
    data: sections.flatMap(({ id, field, body }) => {
      const own = grants.filter((grant) => grant.sectionId === id);
      if (!own.length) return [];
      const keeps = restorable && !isAuthorsOnlyText(model, field);
      return {
        id,
        projectId,
        model,
        recordId,
        body: keeps ? body : "",
        grants: (keeps ? own : []) as unknown as Prisma.InputJsonArray,
      };
    }),
    // A row of another world stays.
    skipDuplicates: true,
  });
}

/**
 * Gives sections that were just created their readers back, if they were
 * removed from this record before. With `restore` false, or when the words
 * are others, or no reader is left, the authors are told of the section
 * instead.
 */
export async function recallReaders(
  db: Db,
  record: SectionRecord,
  created: readonly SecretSectionInput[],
  restore: boolean,
): Promise<void> {
  if (!created.length) return;
  const { projectId, model, recordId } = record;
  const removed = await db.removedSection.findMany({
    where: {
      projectId,
      id: { in: created.map(({ id }) => id) },
      model,
      recordId,
    },
  });
  if (!removed.length) return;
  await db.removedSection.deleteMany({
    where: { projectId, id: { in: removed.map(({ id }) => id) } },
  });

  const bodyOf = new Map(created.map(({ id, body }) => [id, body]));
  const kept: KeptGrant[] = removed.flatMap(
    ({ id, body, grants, removedAt }) =>
      restore && bodyOf.get(id) === body
        ? // Written only by rememberReaders.
          (grants as unknown as KnowledgeGrant[]).map((grant) => ({
            grant,
            removedAt,
          }))
        : [],
  );
  const returning = await stillGiven(db, projectId, kept);
  if (returning.length) {
    await db.knowledgeGrant.createMany({
      data: returning.map((grant) => ({ ...grant, projectId })),
    });
  }
  const shared = new Set(returning.map((grant) => grant.sectionId));
  await reportUnshared(
    db,
    record,
    created.filter(
      ({ id }) => !shared.has(id) && removed.some((row) => row.id === id),
    ),
  );
}

/**
 * Lists sections that nobody can read in the shared document of their text,
 * for its authors to be told (see TextDocument.unsharedSectionIds). A text
 * without a document was never edited together.
 */
export async function reportUnshared(
  db: Db,
  { model, recordId }: SectionRecord,
  sections: readonly { id: string; field: string }[],
): Promise<void> {
  for (const field of new Set(sections.map((section) => section.field))) {
    const where = {
      model_targetId_field: { model, targetId: recordId, field },
    };
    const text = await db.textDocument.findUnique({
      where,
      select: { unsharedSectionIds: true },
    });
    if (!text) continue;
    const ids = sections
      .filter((section) => section.field === field)
      .map(({ id }) => id);
    await db.textDocument.update({
      where,
      data: {
        unsharedSectionIds: [...new Set([...text.unsharedSectionIds, ...ids])],
      },
      select: { id: true },
    });
  }
}

/** Those of these sections that were removed from this record before. */
export async function removedBefore(
  db: Db,
  { projectId, model, recordId }: SectionRecord,
  ids: readonly string[],
): Promise<string[]> {
  const rows = await db.removedSection.findMany({
    where: { projectId, id: { in: [...ids] }, model, recordId },
    select: { id: true },
  });
  return rows.map(({ id }) => id);
}

/** Lists those of these sections that exist and that nobody can read. */
export async function reportWithoutReaders(
  db: Db,
  record: SectionRecord,
  ids: readonly string[],
): Promise<void> {
  if (!ids.length) return;
  await reportUnshared(
    db,
    record,
    await db.textSection.findMany({
      where: {
        projectId: record.projectId,
        id: { in: [...ids] },
        knowledgeGrants: { none: {} },
      },
      select: { id: true, field: true },
    }),
  );
}

/** A grant of a removed section, and when that was removed. */
interface KeptGrant {
  grant: KnowledgeGrant;
  removedAt: Date;
}

/**
 * The grants that can still be given: a player who left since the section was
 * removed stays without it, even when they were invited again, and a
 * character or a starting event that is gone can't be granted to.
 */
async function stillGiven(
  db: Db,
  projectId: string,
  kept: readonly KeptGrant[],
): Promise<KnowledgeGrant[]> {
  if (!kept.length) return [];
  const idsOf = (column: "memberId" | "characterId" | "fromEventId") =>
    kept.map(({ grant }) => grant[column]).filter((id) => id !== null);
  const members = await db.worldMember.findMany({
    where: {
      projectId,
      id: { in: idsOf("memberId") },
      status: { not: "REMOVED" },
    },
    select: { id: true, rejoinedAt: true },
  });
  const characters = await db.entity.findMany({
    where: { projectId, id: { in: idsOf("characterId") } },
    select: { id: true },
  });
  const events = await db.timelineEvent.findMany({
    where: { projectId, id: { in: idsOf("fromEventId") } },
    select: { id: true },
  });
  const records = new Set([...characters, ...events].map(({ id }) => id));
  return kept
    .filter(({ grant, removedAt }) => {
      const { memberId, characterId, fromEventId } = grant;
      const member = members.find(({ id }) => id === memberId);
      return (
        (memberId === null ||
          (member !== undefined &&
            (member.rejoinedAt === null || member.rejoinedAt <= removedAt))) &&
        [characterId, fromEventId].every((id) => id === null || records.has(id))
      );
    })
    .map(({ grant }) => grant);
}
