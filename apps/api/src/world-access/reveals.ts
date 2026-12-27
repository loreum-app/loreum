import type { Tx } from "../audit/record-snapshot";
import type { WorldRecordRevealed } from "../notifications/world-activity";
import { loadPlayerReadings, type Visibility } from "./visibility";
import { loadWorldKnowledge } from "./world-knowledge";

/** One history entry a transaction wrote. */
export interface WrittenEntry {
  projectId: string;
  targetModel: string;
  targetId: string;
  operation: string;
}

type Reveal = Pick<
  WorldRecordRevealed,
  "recipientUserIds" | "recordIds" | "revealedIds"
>;

/**
 * What a transaction makes readable to players who couldn't read it before:
 * something revealed to them, no longer secret, shown (a quest), or reached
 * by the players' present or the story cutoff. Compares how each player
 * reads the world as committed (`committed`) with how the transaction leaves
 * it (`tx`), so any way of saving the change is found, an undo included. A
 * new record that was never kept from players isn't a reveal.
 *
 * Another name, a status change, and a section count as the record they
 * belong to, once the player can read that record. Players to whom the same
 * things were revealed share one item. `hidingChanged` tells whether the
 * transaction changed something that decides what is hidden
 * (changesWhatIsHidden).
 */
export async function findReveals(
  tx: Tx,
  committed: Tx,
  projectId: string,
  entries: readonly WrittenEntry[],
  hidingChanged: boolean,
): Promise<Reveal[]> {
  const players = await tx.worldMember.findMany({
    where: { projectId, role: "PLAYER", status: { not: "REMOVED" } },
    select: {
      id: true,
      userId: true,
      characters: { select: { entityId: true } },
    },
    orderBy: { id: "asc" },
  });
  if (!players.length) return [];
  // Creating or deleting a record reveals nothing without a grant.
  const mayUncover =
    hidingChanged &&
    entries.some(({ operation }) => ["UPDATE", "UNDO"].includes(operation));
  if (!mayUncover) {
    // Without a grant in the world, only uncovering a record reveals anything.
    const granted = await tx.knowledgeGrant.findFirst({
      where: { projectId },
      select: { id: true },
    });
    if (!granted) return [];
    const [before, after] = await Promise.all([
      loadWorldKnowledge(committed, projectId),
      loadWorldKnowledge(tx, projectId),
    ]);
    if (comparable(before) === comparable(after)) return [];
  }

  // One comparison at a time per world, under the lock the ledger compares
  // pictures with: of two changes that together reveal something, the second
  // to commit then sees the first. That is why what was compared above is
  // read again here.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`public-hidden:${projectId}`}))`;
  const [readBefore, readAfter] = await Promise.all([
    loadPlayerReadings(committed, projectId),
    loadPlayerReadings(tx, projectId),
  ]);
  const candidates = players.map(({ id, userId, characters }) => {
    const player = {
      memberId: id,
      characterIds: characters.map(({ entityId }) => entityId),
    };
    const before = readBefore(player);
    const after = readAfter(player);
    return {
      userId,
      after,
      uncovered: [...before.withheld].filter((id) => !after.hides(id)),
      newlyGranted: [...after.granted].filter(
        (id) =>
          !before.granted.has(id) &&
          !before.withheld.has(id) &&
          !after.hides(id),
      ),
    };
  });
  const recordOf = await loadRecords(
    tx,
    candidates.flatMap(({ uncovered }) => uncovered),
  );
  const newlyReadable = await loadNewlyReadable(
    tx,
    committed,
    candidates.flatMap(({ newlyGranted }) => newlyGranted),
  );

  const groups = new Map<string, Reveal>();
  for (const { userId, after, uncovered, newlyGranted } of candidates) {
    const revealed = [
      ...uncovered.map((id) => [id, recordOf.get(id)] as const),
      ...newlyGranted.map((id) => [id, newlyReadable.get(id)] as const),
    ].filter(
      (pair): pair is [string, string] =>
        pair[1] !== undefined && !after.hides(pair[1]),
    );
    if (!revealed.length) continue;
    const revealedIds = distinct(revealed.map(([id]) => id));
    const recordIds = distinct(revealed.map(([, recordId]) => recordId));
    const key = revealedIds.join();
    const group = groups.get(key);
    if (group) group.recipientUserIds.push(userId);
    else {
      groups.set(key, { recipientUserIds: [userId], recordIds, revealedIds });
    }
  }
  return [...groups.values()];
}

const distinct = (ids: string[]) => [...new Set(ids)].sort();

/**
 * The records of those revealed things (WorldRecordRevealed.revealedIds) that
 * still exist and that the reader may still see. One taken back, hidden, or
 * deleted since has none.
 */
export async function recordsStillRevealed(
  db: Tx,
  reader: Visibility,
  revealedIds: readonly string[],
): Promise<Set<string>> {
  const [records, sections] = await Promise.all([
    loadRecords(db, revealedIds),
    loadSectionRecords(db, revealedIds),
  ]);
  return new Set(
    [
      ...[...records].filter(([id]) => !reader.hides(id)),
      ...[...sections].filter(
        ([id]) => !reader.restricted || reader.granted.has(id),
      ),
    ].flatMap(([, recordId]) => (reader.hides(recordId) ? [] : [recordId])),
  );
}

/** Grants in an order of their own, so only a real difference differs. */
function comparable({
  playersNow,
  grants,
}: Awaited<ReturnType<typeof loadWorldKnowledge>>): string {
  return JSON.stringify([
    playersNow,
    grants.map((grant) => JSON.stringify(grant)).sort(),
  ]);
}

/**
 * The record each id is or belongs to. An id that names no such row any more,
 * or names something players never read, such as a conversation, has none.
 */
async function loadRecords(
  db: Tx,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const query = { where: { id: { in: [...new Set(ids)] } } };
  const self = { ...query, select: { id: true } } as const;
  const owned = { ...query, select: { id: true, entityId: true } } as const;
  const [records, parts] = await Promise.all([
    Promise.all([
      db.entity.findMany(self),
      db.loreArticle.findMany(self),
      db.timelineEvent.findMany(self),
      db.era.findMany(self),
      db.relationship.findMany(self),
      db.quest.findMany(self),
    ]),
    Promise.all([
      db.entityName.findMany(owned),
      db.entityStatus.findMany(owned),
    ]),
  ]);
  return new Map([
    ...records.flat().map(({ id }) => [id, id] as const),
    ...parts.flat().map(({ id, entityId }) => [id, entityId] as const),
  ]);
}

/**
 * The record each of these secret sections is in; other ids have none, and
 * so does a section in an entity's notes, which no player reads.
 */
async function loadSectionRecords(
  db: Tx,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const sections = await db.textSection.findMany({
    where: {
      id: { in: [...new Set(ids)] },
      NOT: { entityId: { not: null }, field: "notes" },
    },
    select: {
      id: true,
      entityId: true,
      loreArticleId: true,
      timelineEventId: true,
    },
  });
  return new Map(
    sections.flatMap(({ id, entityId, loreArticleId, timelineEventId }) => {
      const recordId = entityId ?? loreArticleId ?? timelineEventId;
      return recordId === null ? [] : [[id, recordId] as const];
    }),
  );
}

/**
 * The records of newly granted things the player wasn't kept from before.
 * Those are sections, which show nothing without a grant, and secret things
 * the transaction created; anything else could be read already.
 */
async function loadNewlyReadable(
  tx: Tx,
  committed: Tx,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const [now, before, sections] = await Promise.all([
    loadRecords(tx, ids),
    loadRecords(committed, ids),
    loadSectionRecords(tx, ids),
  ]);
  return new Map([...[...now].filter(([id]) => !before.has(id)), ...sections]);
}
