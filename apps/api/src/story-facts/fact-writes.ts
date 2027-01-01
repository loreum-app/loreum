import { ConflictException } from "@nestjs/common";
import { factNameKey, readsAs } from "@loreum/references";
import { randomUUID } from "crypto";
import type { StoryFactType } from "@loreum/types";
import type { LedgerWriter } from "../audit/audit-ledger.service";
import type { Tx } from "../audit/record-snapshot";
import { lockCalendar } from "../timeline/calendar-lock";

export interface NewFact {
  name: string;
  type: StoryFactType;
  description: string | null;
  /** As stored (see factValueText). */
  startValue: string;
}

const VALUED_NOUN = { NUMBER: "number", TEXT: "text" } as const;

/**
 * Has this world's names checked and changed by one transaction at a time. The
 * database takes the same lock to make facts from the previous release's words.
 *
 * Whatever reads or writes facts for conditions and outcomes takes its locks in
 * one order, so that no two wait for each other: quests and conversations, then
 * facts (compareLockOrder), then this one, and then rows.
 */
export async function lockFactNames(tx: Tx, projectId: string): Promise<void> {
  await lockCalendar(tx, projectId, "shared");
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`story_facts:${projectId}`}, 0))`;
}

/** A fact by its name, before or after it is stored. */
export interface NameAndType {
  id?: string;
  name: string;
  type: StoryFactType;
}

/**
 * The other fact whose conditions or outcomes would have the same words (see
 * readsAs), if there is one. Takes lockFactNames, so the answer holds until the
 * transaction ends.
 */
export async function factThatReadsAs(
  tx: Tx,
  projectId: string,
  fact: NameAndType,
): Promise<{ name: string; type: StoryFactType } | null> {
  await lockFactNames(tx, projectId);
  const others = await tx.storyFact.findMany({
    where: {
      projectId,
      ...(fact.id && { id: { not: fact.id } }),
      // Two yes/no facts never clash this way.
      ...(fact.type === "BOOLEAN" && { type: { not: "BOOLEAN" } }),
    },
    orderBy: { nameKey: "asc" },
    select: { name: true, type: true },
  });
  return others.find((candidate) => readsAs(fact, candidate)) ?? null;
}

/**
 * Refuses a name that would make words mean two things (see factThatReadsAs).
 */
export async function assertReadsApart(
  tx: Tx,
  projectId: string,
  fact: NameAndType,
): Promise<void> {
  const other = await factThatReadsAs(tx, projectId, fact);
  if (!other) return;
  if (other.type === "BOOLEAN" && fact.type !== "BOOLEAN") {
    throw new ConflictException(
      `The yes/no fact "${other.name}" reads the same as a condition or outcome on a ${VALUED_NOUN[fact.type]} called "${fact.name}". Rename that fact first.`,
    );
  }
  if (fact.type === "BOOLEAN" && other.type !== "BOOLEAN") {
    throw new ConflictException(
      `"${fact.name}" reads the same as a condition or outcome on the ${VALUED_NOUN[other.type]} "${other.name}". Choose another name.`,
    );
  }
  throw new ConflictException(
    `Conditions on "${fact.name}" would read the same as conditions on the text "${other.name}". Choose another name.`,
  );
}

/**
 * Makes a fact and records it. Null when the world already has one with its
 * name, also when somebody made it at the same moment.
 */
export async function makeFact(
  tx: Tx,
  ledger: LedgerWriter,
  projectId: string,
  fact: NewFact,
): Promise<string | null> {
  const nameKey = factNameKey(fact.name);
  await assertReadsApart(tx, projectId, fact);
  // Someone else's new fact can take the export key between the check and the
  // insert, so there is a second try. No name is refused for that.
  for (let attempt = 0; attempt < 3; attempt++) {
    const taken = await tx.storyFact.findFirst({
      where: { projectId, nameKey },
      select: { id: true },
    });
    if (taken) return null;
    const [made] = await tx.storyFact.createManyAndReturn({
      data: [
        {
          ...fact,
          projectId,
          nameKey,
          exportKey: await freeExportKey(tx, projectId, nameKey),
        },
      ],
      skipDuplicates: true,
      select: { id: true },
    });
    if (!made) continue;
    await ledger.record({
      projectId,
      operation: "CREATE",
      model: "StoryFact",
      targetId: made.id,
    });
    return made.id;
  }
  throw new ConflictException(
    `The fact "${fact.name}" couldn't be made because of another change to this world's facts. Try again.`,
  );
}

/**
 * The words a new fact's id in the game data export is made from: its name,
 * with a short code when a renamed or merged fact has that name's id.
 */
async function freeExportKey(
  tx: Tx,
  projectId: string,
  nameKey: string,
): Promise<string> {
  const holder = await tx.storyFact.findFirst({
    where: {
      projectId,
      OR: [{ exportKey: nameKey }, { mergedExportKeys: { has: nameKey } }],
    },
    select: { id: true },
  });
  return holder ? `${nameKey} ${randomUUID().slice(0, 8)}` : nameKey;
}

/** Makes yes/no facts with these names, leaving out those that exist. */
export async function makeYesNoFacts(
  tx: Tx,
  ledger: LedgerWriter,
  projectId: string,
  names: readonly string[],
): Promise<void> {
  // In a fixed order, so that two requests that make the same facts don't
  // wait for each other in a circle.
  for (const name of [...names].sort()) {
    await makeFact(tx, ledger, projectId, {
      name,
      type: "BOOLEAN",
      description: null,
      startValue: "false",
    });
  }
}

/** The names a fact had before this one, by their keys. */
export function formerNames(
  { nameKey, formerNameKeys }: { nameKey: string; formerNameKeys: string[] },
  newKey: string,
): string[] {
  return [...new Set([...formerNameKeys, nameKey])].filter(
    (key) => key !== newKey,
  );
}
