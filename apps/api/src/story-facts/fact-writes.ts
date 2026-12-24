import { ConflictException } from "@nestjs/common";
import { factNameKey } from "@loreum/references";
import { randomUUID } from "crypto";
import type { StoryFactType } from "@loreum/types";
import type { LedgerWriter } from "../audit/audit-ledger.service";
import type { Tx } from "../audit/record-snapshot";

export interface NewFact {
  name: string;
  type: StoryFactType;
  description: string | null;
  /** As stored (see factValueText). */
  startValue: string;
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
