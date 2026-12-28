import { ConflictException } from "@nestjs/common";
import {
  factNameKey,
  factValueText,
  readPhrase,
  type FactRef,
  type PhraseReading,
} from "@loreum/references";
import type { Prisma } from "../../generated/prisma/client";
import type { LedgerWriter } from "../audit/audit-ledger.service";
import {
  expandStored,
  type StoredRestore,
  type Tx,
} from "../audit/record-snapshot";
import { namedPlaces, usePlaceSelect } from "./fact-places";
import {
  refreshWordsOf,
  tidied,
  type StoredUse,
  type StoredUses,
} from "./fact-uses";
import {
  factThatReadsAs,
  formerNames,
  makeFact,
  type NameAndType,
} from "./fact-writes";

/** What undoing a change of the story facts and their uses has to look after. */

/** The words of a card, path, or line in an entry the previous release wrote. */
export interface RowInWords {
  id: string;
  onlyIf: readonly string[];
  makesTrue: readonly string[];
}

/** A fact as it was when some words were recorded. */
interface FactThen {
  /** What the words stand for now; null when that was deleted. */
  id: string | null;
  /** Its latest name, for a message. */
  latestName: string;
  /** For a fact made later, its first name. */
  nameKey: string;
  /** The names it had had by then. */
  formerNameKeys: string[];
  saidNo: boolean;
  type: FactRef["type"];
  /**
   * When it was made, or brought back after a deletion, if that was later.
   * The upgrade made facts from words later.
   */
  madeLater: Date | null;
}

/**
 * The conditions and outcomes that words recorded at `recordedAt` stand for.
 * Facts may have been renamed, merged, or deleted since, so the history says
 * which fact had each name then. A fact that was merged into another stands
 * for that one, and the undo is refused when a fact was deleted.
 *
 * Words that name no fact of that time are those of a fact made later with
 * this name, as the upgrade made them. Without one, they make a yes/no fact,
 * as its own history entry.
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
  const facts = await factsThen(tx, projectId, recordedAt);
  const readThen = wordsThen(facts);
  const made = new Map<string, string>();

  const read = async (
    phrase: string,
    part: "condition" | "outcome",
  ): Promise<StoredUse> => {
    const reading = readThen(phrase, part);
    if (reading) {
      const { fact, operator, value } = reading;
      if (fact.id === null) {
        throw refusal(
          `it depends on the story fact "${fact.latestName}", which no longer exists. Undo the deletion of that fact first.`,
        );
      }
      return { factId: fact.id, operator, value: factValueText(value) };
    }

    const name = phrase.trim();
    const key = factNameKey(name);
    let id = made.get(key);
    if (!id) {
      const fact = { name, type: "BOOLEAN" as const };
      await assertSaysOneThing(tx, projectId, fact);
      const newId = await makeFact(tx, ledger, projectId, {
        ...fact,
        description: null,
        startValue: "false",
      });
      if (!newId) {
        throw refusal(
          `"${name}" wasn't a story fact then, and another fact has that name now. Rename that fact on the Story facts page first.`,
        );
      }
      id = newId;
      made.set(key, id);
    }
    return {
      factId: id,
      operator: part === "condition" ? "EQUALS" : "SET",
      value: factValueText(true),
    };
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

const refusal = (reason: string) =>
  new ConflictException(`This change can't be undone: ${reason}`);

type ReadingThen = PhraseReading<FactRef & { then: FactThen }>;

/** Reads words as they were read when they were recorded. */
function wordsThen(facts: readonly FactThen[]) {
  const asRef = (fact: FactThen) => ({
    id: fact.nameKey,
    name: fact.latestName,
    type: fact.type,
    startValue: false,
    then: fact,
  });
  type Ref = ReturnType<typeof asRef>;
  const existed = facts.filter((fact) => !fact.madeLater);
  const names = new Map<string, Ref>(
    existed.map((fact) => [fact.nameKey, asRef(fact)]),
  );
  // An open page of the previous release could still send a name that a fact
  // had before (see story_facts_read_phrase).
  const formerNames = new Map<string, Ref>();
  const shared = new Set<string>();
  for (const fact of existed) {
    for (const key of fact.formerNameKeys) {
      if (formerNames.has(key)) shared.add(key);
      formerNames.set(key, asRef(fact));
    }
  }
  for (const key of shared) formerNames.delete(key);
  // The first one made with a name is the one the upgrade made.
  const later = new Map<string, Ref>();
  for (const fact of facts
    .filter((fact) => fact.madeLater)
    .sort((a, b) => b.madeLater!.getTime() - a.madeLater!.getTime())) {
    later.set(fact.nameKey, asRef(fact));
  }
  const laterThatExist = new Map(
    [...later].filter(([, { then }]) => then.id !== null),
  );

  return (
    phrase: string,
    part: "condition" | "outcome",
  ): {
    fact: FactThen;
    operator: ReadingThen["operator"];
    value: ReadingThen["value"];
  } | null => {
    const among = (known: ReadonlyMap<string, Ref>) => {
      const reading = readPhrase(known, phrase, part);
      if (!reading) return null;
      const { fact, operator, value } = reading;
      return { fact: fact.then, operator, value };
    };
    // Before the upgrade, ": no" was part of a phrase like any other, and to
    // the previous release it still was until something said so.
    const saidThen = (known: ReadonlyMap<string, Ref>) => {
      const reading = among(known);
      const denies =
        reading?.fact.type === "BOOLEAN" && reading.value === false;
      return denies && !reading.fact.saidNo ? null : reading;
    };
    const found = saidThen(names) ?? saidThen(formerNames);
    if (found && found.fact.id !== null) return found;
    // A deleted fact can have been made again under its name.
    if (found) return among(laterThatExist) ?? found;
    const named = later.get(factNameKey(phrase))?.then;
    if (named?.type !== "BOOLEAN") return null;
    return {
      fact: named,
      operator: part === "condition" ? "EQUALS" : "SET",
      value: true,
    };
  };
}

type FactRow = Pick<
  Prisma.StoryFactGetPayload<object>,
  | "id"
  | "name"
  | "formerNameKeys"
  | "exportKey"
  | "mergedExportKeys"
  | "saidNo"
  | "type"
  | "createdAt"
>;

/** Every fact that exists or was deleted since, as it was at that time. */
async function factsThen(
  tx: Tx,
  projectId: string,
  recordedAt: Date,
): Promise<FactThen[]> {
  const present: FactRow[] = await tx.storyFact.findMany({
    where: { projectId },
  });
  const since = await tx.ledgerEntry.findMany({
    where: {
      projectId,
      targetModel: "StoryFact",
      createdAt: { gt: recordedAt },
    },
    orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
    select: {
      targetId: true,
      operation: true,
      createdAt: true,
      undoneByEntryId: true,
      restoreData: true,
      beforeData: true,
      afterData: true,
    },
  });
  /** What the first change since then found, or made. */
  const firstSeen = new Map<
    string,
    { name?: string; formerNameKeys?: string[] }
  >();
  /** When a fact that was deleted at that time was brought back. */
  const broughtBack = new Map<string, Date>();
  const deleted = new Map<string, FactRow>();
  for (const entry of since) {
    const view = entry.beforeData as Record<string, unknown> | null;
    if (!firstSeen.has(entry.targetId)) {
      firstSeen.set(entry.targetId, view ?? (entry.afterData as object) ?? {});
      if (!view) broughtBack.set(entry.targetId, entry.createdAt);
    }
    if (entry.operation !== "DELETE" || entry.undoneByEntryId) continue;
    const stored = entry.restoreData as unknown as StoredRestore | null;
    const [row] = (stored && expandStored(stored, view).rows.storyFact) ?? [];
    if (!row) continue;
    const fact = row as unknown as FactRow;
    deleted.set(fact.id, { ...fact, createdAt: new Date(fact.createdAt) });
  }
  const mergedInto = (exportKey: string) =>
    present.find((fact) => fact.mergedExportKeys.includes(exportKey))?.id;
  for (const { id } of present) deleted.delete(id);

  const then = (fact: FactRow, id: string | null): FactThen => {
    const seen = firstSeen.get(fact.id);
    return {
      id,
      latestName: fact.name,
      nameKey: factNameKey(seen?.name ?? fact.name),
      formerNameKeys: seen?.formerNameKeys ?? fact.formerNameKeys,
      saidNo: fact.saidNo,
      type: fact.type,
      madeLater:
        fact.createdAt > recordedAt
          ? fact.createdAt
          : (broughtBack.get(fact.id) ?? null),
    };
  };
  return [
    ...present.map((fact) => then(fact, fact.id)),
    ...[...deleted.values()].map((fact) =>
      then(fact, mergedInto(fact.exportKey) ?? null),
    ),
  ];
}

const NO = ": no";

/**
 * Refuses an undo that would give two facts the same words: those of a number
 * or a text, or ": no" after the name of a yes/no fact that something says is
 * no. Its words would change their meaning when they are sent back.
 */
async function assertSaysOneThing(
  tx: Tx,
  projectId: string,
  fact: NameAndType,
): Promise<void> {
  const other = await factThatReadsAs(tx, projectId, fact);
  if (other) {
    throw refusal(
      `conditions or outcomes on "${fact.name}" would read the same as those on "${other.name}". Rename "${other.name}" on the Story facts page first.`,
    );
  }
  const nameKey = factNameKey(fact.name);
  if (!nameKey.endsWith(NO)) return;
  const denied = await tx.storyFact.findFirst({
    where: {
      projectId,
      type: "BOOLEAN",
      nameKey: nameKey.slice(0, -NO.length),
      uses: { some: { value: "false" } },
    },
    select: {
      name: true,
      uses: { where: { value: "false" }, select: usePlaceSelect },
    },
  });
  if (denied) {
    throw refusal(
      `conditions or outcomes in ${namedPlaces(denied.uses)} already use "${fact.name}" to say that "${denied.name}" is no. Rename "${denied.name}" on the Story facts page first.`,
    );
  }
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
  await assertSaysOneThing(tx, projectId, fact);
  if (left && left.nameKey !== fact.nameKey) {
    await tx.storyFact.update({
      where: { id: factId },
      data: { formerNameKeys: formerNames(left, fact.nameKey) },
    });
  }
  await refreshWordsOf(tx, factId);
}
