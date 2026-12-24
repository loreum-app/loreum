import { ConflictException } from "@nestjs/common";
import {
  factNameKey,
  factValueText,
  valueReadings,
  type FactRef,
  type PhraseReading,
} from "@loreum/references";
import type { LedgerWriter } from "../audit/audit-ledger.service";
import {
  expandStored,
  type StoredRestore,
  type Tx,
} from "../audit/record-snapshot";
import {
  factRef,
  refreshWordsOf,
  tidied,
  type StoredUse,
  type StoredUses,
} from "./fact-uses";
import { assertReadsApart, formerNames, makeFact } from "./fact-writes";

/** What undoing a change of the story facts and their uses has to look after. */

/** The words of a card, path, or line in an entry the previous release wrote. */
export interface RowInWords {
  id: string;
  onlyIf: readonly string[];
  makesTrue: readonly string[];
}

/** What is needed to know which words a fact had at some time. */
interface NamedFact {
  id: string;
  name: string;
  nameKey: string;
  formerNameKeys: string[];
  exportKey: string;
  mergedExportKeys: string[];
  saidNo: boolean;
  type: FactRef["type"];
  startValue: string;
  createdAt: Date;
}

/**
 * The conditions and outcomes that words recorded at `recordedAt` stand for.
 * Facts may have been renamed, merged, or deleted since:
 *
 * - A fact that existed by then could have had any of its names, and those of
 *   the facts merged into it.
 * - A fact made later, as the upgrade made them from the words of the time,
 *   is meant by its first name only, or by that of a fact merged into it.
 *
 * Refuses the undo when that leaves two facts, or one that was deleted. Words
 * that never had a fact make a yes/no fact, as its own history entry.
 */
export async function usesFromEarlierWords(
  tx: Tx,
  ledger: LedgerWriter,
  projectId: string,
  recordedAt: Date,
  rows: readonly RowInWords[],
): Promise<({ id: string } & StoredUses)[]> {
  if (!rows.some((row) => row.onlyIf.length + row.makesTrue.length > 0)) {
    return rows.map(({ id }) => ({ id, conditions: [], outcomes: [] }));
  }
  const facts: NamedFact[] = await tx.storyFact.findMany({
    where: { projectId },
  });
  const byName = factsByNameThen(facts, recordedAt);
  let deletedByName: ReturnType<typeof factsByNameThen> | null = null;
  const made = new Map<string, string>();

  const read = async (
    phrase: string,
    part: "condition" | "outcome",
  ): Promise<StoredUse> => {
    const found = readingsThen(byName, phrase, part, recordedAt);
    if (found.length > 1) throw ambiguous(phrase, found);
    if (found[0]) return found[0].use;

    deletedByName ??= factsByNameThen(
      await deletedFacts(tx, projectId),
      recordedAt,
    );
    const [deleted] = readingsThen(deletedByName, phrase, part, recordedAt);
    if (deleted) {
      throw new ConflictException(
        `This change can't be undone: it depends on the story fact "${deleted.fact.name}", which no longer exists. Restore it first.`,
      );
    }

    const name = phrase.trim();
    const key = factNameKey(name);
    const id =
      made.get(key) ??
      (await makeFact(tx, ledger, projectId, {
        name,
        type: "BOOLEAN",
        description: null,
        startValue: "false",
      }));
    if (!id) {
      // A fact that was made since then has the name.
      throw new ConflictException(
        `This change can't be undone: "${name}" was no story fact then, and another fact has that name now. Rename it first.`,
      );
    }
    made.set(key, id);
    return yesNoUse(id, part, true);
  };
  const readAll = async (
    phrases: readonly string[],
    part: "condition" | "outcome",
  ) => {
    const uses: StoredUse[] = [];
    for (const phrase of phrases) {
      if (phrase.trim()) uses.push(await read(phrase, part));
    }
    return tidied(uses);
  };

  const result: ({ id: string } & StoredUses)[] = [];
  for (const { id, onlyIf, makesTrue } of rows) {
    result.push({
      id,
      conditions: await readAll(onlyIf, "condition"),
      outcomes: await readAll(makesTrue, "outcome"),
    });
  }
  return result;
}

const yesNoUse = (
  factId: string,
  part: "condition" | "outcome",
  value: boolean,
): StoredUse => ({
  factId,
  operator: part === "condition" ? "EQUALS" : "SET",
  value: factValueText(value),
});

/** The facts that could have had each name at that time. */
function factsByNameThen(
  facts: readonly NamedFact[],
  recordedAt: Date,
): Map<string, NamedFact[]> {
  const byName = new Map<string, NamedFact[]>();
  for (const fact of facts) {
    const names = new Set(
      fact.createdAt > recordedAt
        ? [fact.exportKey, ...fact.mergedExportKeys]
        : [fact.nameKey, ...fact.formerNameKeys],
    );
    for (const name of names) {
      const others = byName.get(name);
      if (others) others.push(fact);
      else byName.set(name, [fact]);
    }
  }
  return byName;
}

interface Reading {
  fact: NamedFact;
  use: StoredUse;
}

/** Everything a phrase could have meant, each once. */
function readingsThen(
  byName: ReadonlyMap<string, readonly NamedFact[]>,
  phrase: string,
  part: "condition" | "outcome",
  recordedAt: Date,
): Reading[] {
  const key = factNameKey(phrase);
  const yesNo = (name: string, value: boolean): Reading[] =>
    (byName.get(name) ?? [])
      .filter(({ type }) => type === "BOOLEAN")
      .map((fact) => ({ fact, use: yesNoUse(fact.id, part, value) }));
  const readings = yesNo(key, true);
  // Before the upgrade, ": no" was part of a phrase like any other, and to the
  // previous release it still was (see story_facts_read_phrase).
  if (key.endsWith(NO)) {
    readings.push(
      ...yesNo(key.slice(0, -NO.length), false).filter(
        ({ fact }) => fact.saidNo && fact.createdAt <= recordedAt,
      ),
    );
  }
  const valued = [...byName.values()]
    .flat()
    .filter((fact) => fact.type !== "BOOLEAN" && fact.createdAt <= recordedAt);
  for (const fact of new Set(valued)) {
    const names = new Set([fact.nameKey, ...fact.formerNameKeys]);
    const [reading]: PhraseReading<FactRef>[] = valueReadings(
      (name) => (names.has(name) ? factRef(fact) : null),
      phrase,
      part,
    );
    if (!reading) continue;
    const { operator, value } = reading;
    readings.push({
      fact,
      use: { factId: fact.id, operator, value: factValueText(value) },
    });
  }
  return readings;
}

const NO = ": no";

function ambiguous(phrase: string, found: readonly Reading[]) {
  const names = found.map(({ fact }) => `the fact "${fact.name}"`).sort();
  return new ConflictException(
    `This change can't be undone: "${phrase.trim()}" could mean ${names.join(" or ")}, because ${names.length > 2 ? "all" : "both"} had that name.`,
  );
}

/** The facts whose delete is in the history and wasn't undone, latest first. */
async function deletedFacts(tx: Tx, projectId: string): Promise<NamedFact[]> {
  const entries = await tx.ledgerEntry.findMany({
    where: {
      projectId,
      targetModel: "StoryFact",
      operation: "DELETE",
      undoneByEntryId: null,
    },
    orderBy: { sequence: "desc" },
    select: { restoreData: true, beforeData: true },
  });
  return entries.flatMap(({ restoreData, beforeData }) => {
    const stored = restoreData as unknown as StoredRestore | null;
    const view = beforeData as Record<string, unknown> | null;
    const [row] = (stored && expandStored(stored, view).rows.storyFact) ?? [];
    if (!row) return [];
    const fact = row as unknown as NamedFact;
    return [{ ...fact, createdAt: new Date(fact.createdAt) }];
  });
}

/**
 * Finishes putting a fact back as it was before a change or a delete. `left`
 * is the fact as the undo found it, or null when it was deleted. Refuses when
 * its words mean something else by now.
 */
export async function finishRestoredFact(
  tx: Tx,
  projectId: string,
  factId: string,
  left: { nameKey: string; formerNameKeys: string[] } | null,
): Promise<void> {
  const fact = await tx.storyFact.findUniqueOrThrow({ where: { id: factId } });
  const refuse = (reason: string) =>
    new ConflictException(`This change can't be undone: ${reason}`);
  try {
    await assertReadsApart(tx, projectId, fact);
  } catch (error) {
    throw error instanceof ConflictException ? refuse(error.message) : error;
  }
  if (fact.nameKey.endsWith(NO)) {
    const denied = await tx.storyFact.findFirst({
      where: {
        projectId,
        type: "BOOLEAN",
        nameKey: fact.nameKey.slice(0, -NO.length),
        uses: { some: { value: "false" } },
      },
      select: { name: true },
    });
    if (denied) {
      throw refuse(
        `conditions or outcomes already use "${fact.name}" to say that "${denied.name}" is no. Change them first.`,
      );
    }
  }
  if (left && left.nameKey !== fact.nameKey) {
    await tx.storyFact.update({
      where: { id: factId },
      data: { formerNameKeys: formerNames(left, fact.nameKey) },
    });
  }
  await refreshWordsOf(tx, factId);
}
