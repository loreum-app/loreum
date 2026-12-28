import { compareLockOrder } from "../audit/audit-ledger.service";
import { lockRecords, type Tx } from "../audit/record-snapshot";
import { ChangedMeanwhile } from "../common/database-conflicts";

/** A quest or conversation with conditions or outcomes on a fact. */
export type Holder = {
  targetModel: "Quest" | "Conversation";
  targetId: string;
};

/** The quests and conversations that use these facts, in the order of locks. */
export async function holdersOf(
  tx: Tx,
  factIds: readonly string[],
): Promise<Holder[]> {
  if (!factIds.length) return [];
  const uses = { some: { factId: { in: [...factIds] } } };
  const quests = await tx.quest.findMany({
    where: {
      OR: [
        { nodes: { some: { factUses: uses } } },
        { paths: { some: { factUses: uses } } },
      ],
    },
    select: { id: true },
  });
  const conversations = await tx.conversation.findMany({
    where: { lines: { some: { factUses: uses } } },
    select: { id: true },
  });
  return [
    ...quests.map(({ id }): Holder => ({ targetModel: "Quest", targetId: id })),
    ...conversations.map(({ id }): Holder => ({
      targetModel: "Conversation",
      targetId: id,
    })),
  ].sort(compareLockOrder);
}

/** Locks everything that uses these facts, before the facts themselves. */
export async function lockHolders(
  tx: Tx,
  projectId: string,
  factIds: readonly string[],
): Promise<Holder[]> {
  const holders = await holdersOf(tx, factIds);
  await lockRecords(
    tx,
    holders.map(({ targetModel: model, targetId }) => ({
      projectId,
      model,
      targetId,
    })),
  );
  return holders;
}

/**
 * What uses these facts now, all of which has to be among `locked`. The caller
 * holds lockFactNames, so nothing else starts to use them.
 */
export async function assertHoldersLocked(
  tx: Tx,
  factIds: readonly string[],
  locked: readonly { targetId: string }[],
): Promise<Holder[]> {
  const ids = new Set(locked.map(({ targetId }) => targetId));
  const holders = await holdersOf(tx, factIds);
  if (holders.some(({ targetId }) => !ids.has(targetId))) {
    throw new ChangedMeanwhile(
      "This fact was put to use somewhere else just now. Try again.",
    );
  }
  return holders;
}
