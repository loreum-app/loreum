import { BadRequestException, ConflictException } from "@nestjs/common";
import {
  CONDITION_OPERATORS,
  applyOutcome,
  factNameKey,
  factPhrase,
  factValueProblem,
  factValueText,
  isConditionOperator,
  newFactName,
  OUTCOME_OPERATORS,
  readFactValue,
  readPhrase,
  type FactOperator,
} from "@loreum/references";
import {
  QUEST_LIMITS,
  type StoryCondition,
  type StoryConditionInput,
  type StoryFactRef,
  type StoryFactType,
  type StoryOutcome,
  type StoryOutcomeInput,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import type { LedgerWriter } from "../audit/audit-ledger.service";
import type { Tx } from "../audit/record-snapshot";
import { omit } from "../common/utils/omit";
import { namedPart, type NamedPart, type UsesHolder } from "./fact-places";
import { lockFactNames, makeYesNoFacts } from "./fact-writes";

/**
 * The conditions and outcomes of a quest's cards and paths and of a
 * conversation's lines: how they are read, checked, and stored.
 */

export const factRefSelect = {
  id: true,
  name: true,
  type: true,
  startValue: true,
} satisfies Prisma.StoryFactSelect;

type FactRefRow = Prisma.StoryFactGetPayload<{ select: typeof factRefSelect }>;

export const factRef = (row: FactRefRow): StoryFactRef => ({
  ...row,
  startValue: readFactValue(row.type, row.startValue),
});

/** For the factUses of a card, a path, or a line. */
export const factUsesSelect = {
  orderBy: [{ sortOrder: "asc" as const }, { id: "asc" as const }],
  select: { operator: true, value: true, fact: { select: factRefSelect } },
} satisfies Prisma.QuestNode$factUsesArgs;

type FactUseRow = Prisma.StoryFactUseGetPayload<{
  select: typeof factUsesSelect.select;
}>;

/** What a condition or outcome says, from a stored row. */
export const readUse = ({ fact, operator, value }: FactUseRow) => ({
  fact: factRef(fact),
  operator,
  value: readFactValue(fact.type, value),
});

const isCondition = (use: ReturnType<typeof readUse>): use is StoryCondition =>
  isConditionOperator(use.operator);
const isOutcome = (use: ReturnType<typeof readUse>): use is StoryOutcome =>
  !isConditionOperator(use.operator);

export const conditionsOf = (rows: readonly FactUseRow[]): StoryCondition[] =>
  rows.map(readUse).filter(isCondition);
export const outcomesOf = (rows: readonly FactUseRow[]): StoryOutcome[] =>
  rows.map(readUse).filter(isOutcome);

/** The conditions and outcomes of a response, in both forms. */
export function usesView(rows: readonly FactUseRow[]) {
  const conditions = conditionsOf(rows);
  const outcomes = outcomesOf(rows);
  return {
    conditions,
    outcomes,
    onlyIf: conditions.map(factPhrase),
    makesTrue: outcomes.map(factPhrase),
  };
}

// ── Stored form ───────────────────────────────────────────────────────────

/** A condition or outcome as stored. */
export interface StoredUse {
  factId: string;
  operator: FactOperator;
  value: string;
}

export interface StoredUses {
  conditions: StoredUse[];
  outcomes: StoredUse[];
}

/** A row without its uses, which are stored in a table of their own. */
export function withoutUses<T extends Partial<StoredUses>>(
  row: T,
): Omit<T, keyof StoredUses> {
  return omit(row, "conditions", "outcomes");
}

/** For reading rows whose uses are compared with StoredUses. */
export const storedUsesSelect = {
  orderBy: [{ sortOrder: "asc" as const }, { id: "asc" as const }],
  select: { factId: true, operator: true, value: true },
} satisfies Prisma.QuestNode$factUsesArgs;

export function storedUses(rows: readonly StoredUse[]): StoredUses {
  const uses = rows.map(({ factId, operator, value }) => ({
    factId,
    operator,
    value,
  }));
  return {
    conditions: uses.filter((use) => isConditionOperator(use.operator)),
    outcomes: uses.filter((use) => !isConditionOperator(use.operator)),
  };
}

/** The rows of a change whose conditions or outcomes are to be written. */
export function changedUses<T extends { id: string } & StoredUses>(
  before: readonly T[],
  { created, updated }: { created: readonly T[]; updated: readonly T[] },
): T[] {
  const content = ({ conditions, outcomes }: StoredUses) =>
    JSON.stringify([conditions, outcomes]);
  const earlier = new Map(before.map((row) => [row.id, content(row)]));
  return [
    ...created.filter((row) => row.conditions.length + row.outcomes.length > 0),
    ...updated.filter((row) => content(row) !== earlier.get(row.id)),
  ];
}

/** The columns of StoryFactUse that name a use's card, path, or line. */
export type UseOwner = "nodeId" | "pathId" | "lineId";

/**
 * Replaces the uses of these cards, paths, or lines, and their words. The
 * rows exist by now.
 */
export async function writeUses(
  tx: Tx,
  projectId: string,
  owner: UseOwner,
  rows: readonly ({ id: string } & StoredUses)[],
): Promise<void> {
  if (!rows.length) return;
  const ids = rows.map((row) => row.id);
  await tx.storyFactUse.deleteMany({
    where: { projectId, [owner]: { in: ids } },
  });
  await tx.storyFactUse.createMany({
    data: rows.flatMap(({ id, conditions, outcomes }) =>
      [conditions, outcomes].flatMap((list) =>
        list.map((use, sortOrder) => ({
          ...use,
          projectId,
          sortOrder,
          [owner]: id,
        })),
      ),
    ),
  });
  await refreshWords(tx, { [owner]: { projectId, id: { in: ids } } });
}

/**
 * Writes onlyIf and makesTrue, the conditions and outcomes in words, again
 * for the cards, paths, and lines that match. The previous release reads and
 * shows them. Goes away with those columns.
 */
export async function refreshWords(
  tx: Tx,
  where: {
    nodeId?: Prisma.QuestNodeWhereInput;
    pathId?: Prisma.QuestPathWhereInput;
    lineId?: Prisma.ConversationLineWhereInput;
  },
): Promise<void> {
  const columns = { id: true, makesTrue: true, factUses: factUsesSelect };
  const nodeSelect = { ...columns, questId: true };
  const select = { ...columns, onlyIf: true };
  if (where.nodeId) {
    const nodes = await tx.questNode.findMany({
      where: where.nodeId,
      select: nodeSelect,
    });
    await updateWords(
      tx,
      "quest_nodes",
      Prisma.sql`"makesTrue" = said."makesTrue"`,
      nodes,
    );
  }
  const both = Prisma.sql`"onlyIf" = said."onlyIf", "makesTrue" = said."makesTrue"`;
  if (where.pathId) {
    const paths = await tx.questPath.findMany({
      where: where.pathId,
      select: { ...select, questId: true },
    });
    await updateWords(tx, "quest_paths", both, paths);
  }
  if (where.lineId) {
    const lines = await tx.conversationLine.findMany({
      where: where.lineId,
      select: { ...select, conversationId: true },
    });
    await updateWords(tx, "conversation_lines", both, lines);
  }
}

/** Writes the words of everything that uses a fact again. */
export async function refreshWordsOf(tx: Tx, factId: string): Promise<void> {
  const uses = { factUses: { some: { factId } } };
  await refreshWords(tx, { nodeId: uses, pathId: uses, lineId: uses });
}

/** A card, path, or line with its uses. */
type RowWithUses = UsesHolder & { id: string; factUses: FactUseRow[] };

async function updateWords(
  tx: Tx,
  table: "quest_nodes" | "quest_paths" | "conversation_lines",
  assignment: Prisma.Sql,
  rows: readonly (RowWithUses & { onlyIf?: string[]; makesTrue: string[] })[],
): Promise<void> {
  const changed = rows.flatMap(({ id, factUses, ...stored }) => {
    const { onlyIf, makesTrue } = usesView(factUses);
    const same =
      JSON.stringify([onlyIf, makesTrue]) ===
      JSON.stringify([stored.onlyIf ?? [], stored.makesTrue]);
    return same ? [] : [{ id, onlyIf, makesTrue }];
  });
  await assertWordsSayIt(tx, rows);
  if (!changed.length) return;
  const name = Prisma.raw(`"${table}"`);
  await tx.$executeRaw`
    UPDATE ${name} SET ${assignment}
    FROM jsonb_to_recordset(${JSON.stringify(changed)}::jsonb)
      AS said ("id" TEXT, "onlyIf" TEXT[], "makesTrue" TEXT[])
    WHERE ${name}."id" = said."id"`;
}

/**
 * Refuses conditions and outcomes that their words can't say to the previous
 * release, or to a client that sends the words back: a phrase that is too
 * long, two that are equal ignoring case (it keeps one of them), and "Met: no"
 * while another fact has that name.
 */
async function assertWordsSayIt(
  tx: Tx,
  rows: readonly RowWithUses[],
): Promise<void> {
  const denied = new Map<string, FactUseRow["fact"]>();
  for (const row of rows) {
    const { factUses } = row;
    const { onlyIf, makesTrue } = usesView(factUses);
    for (const phrases of [onlyIf, makesTrue]) {
      const seen = new Map<string, string>();
      for (const phrase of phrases) {
        if (phrase.length > QUEST_LIMITS.phraseLength) {
          throw await tooLong(tx, row, row, phrase);
        }
        const key = factNameKey(phrase);
        const same = seen.get(key);
        if (same !== undefined) {
          throw new BadRequestException(
            `In ${await namedPart(tx, row, row)}, "${same}" and "${phrase}" differ only in capital letters. Keep one of them there.`,
          );
        }
        seen.set(key, phrase);
      }
    }
    for (const { fact, value } of factUses) {
      if (fact.type === "BOOLEAN" && value === "false") {
        denied.set(factNameKey(denialOf(fact.name)), fact);
      }
    }
  }
  const [first] = denied.values();
  if (!first) return;
  const { projectId } = await tx.storyFact.findUniqueOrThrow({
    where: { id: first.id },
    select: { projectId: true },
  });
  await lockFactNames(tx, projectId);
  const other = await tx.storyFact.findFirst({
    where: { projectId, nameKey: { in: [...denied.keys()] } },
    select: { name: true, nameKey: true },
  });
  if (other) {
    throw new ConflictException(
      `"${other.name}" is the name of another fact, so a condition or outcome can't say it about "${denied.get(other.nameKey)!.name}". Rename the fact "${other.name}" on the Story facts page first.`,
    );
  }
}

async function tooLong(
  tx: Tx,
  holder: UsesHolder,
  part: NamedPart,
  phrase: string,
) {
  return new BadRequestException(
    `In ${await namedPart(tx, holder, part)}, "${phrase.slice(0, 60)}…" is too long. A condition or outcome can have at most ${QUEST_LIMITS.phraseLength} characters with its fact's name and value. Shorten the value there, or the fact's name on the Story facts page.`,
  );
}

/** What a condition says when a yes/no fact must be no. */
const denialOf = (name: string) =>
  factPhrase({
    fact: { id: "", name, type: "BOOLEAN", startValue: false },
    operator: "EQUALS",
    value: false,
  });

// ── Requests ──────────────────────────────────────────────────────────────

/** Conditions and outcomes as a request sends them, in either form. */
export interface UsesInput {
  conditions?: StoryConditionInput[];
  outcomes?: StoryOutcomeInput[];
  onlyIf?: string[];
  makesTrue?: string[];
}

/** A request's row with its conditions and outcomes as they are stored. */
export type WithStoredUses<T> = Omit<T, keyof UsesInput> & Partial<StoredUses>;

const TYPE_NOUN: Record<StoryFactType, string> = {
  BOOLEAN: "a yes/no fact",
  NUMBER: "a number",
  TEXT: "a text",
};

/**
 * Checks the conditions and outcomes of a request's rows, and gives a function
 * that turns each row into the one to store. Words that name no fact make a
 * new yes/no fact, as its own history entry.
 *
 * The facts are locked until the transaction ends, so that none is deleted or
 * renamed before the uses and their words are stored. The caller has locked
 * the quest or conversation (see lockFactNames for the order).
 */
export async function resolveUses(
  tx: Tx,
  ledger: LedgerWriter,
  projectId: string,
  holder: UsesHolder,
  rows: readonly (UsesInput & NamedPart)[],
): Promise<<T extends UsesInput>(row: T) => WithStoredUses<T>> {
  for (const row of rows) {
    assertOneForm(row);
    const long = [...(row.onlyIf ?? []), ...(row.makesTrue ?? [])].find(
      (phrase) => phrase.trim().length > QUEST_LIMITS.phraseLength,
    );
    if (long) throw await tooLong(tx, holder, row, long.trim());
  }
  const lists = rows.flatMap((row) => [
    row.conditions,
    row.outcomes,
    row.onlyIf,
    row.makesTrue,
  ]);
  if (lists.some((list) => list?.length)) await lockFactNames(tx, projectId);
  const readWords = await wordsReader(tx, ledger, projectId, rows);
  const named = rows.flatMap((row) => [
    ...(row.conditions ?? readWords(row.onlyIf, "condition") ?? []),
    ...(row.outcomes ?? readWords(row.makesTrue, "outcome") ?? []),
  ]);
  const facts = await lockFacts(
    tx,
    projectId,
    named.map((use) => use.factId),
  );

  return (row) => {
    const { conditions, outcomes, onlyIf, makesTrue, ...rest } = row;
    const wantedConditions = conditions ?? readWords(onlyIf, "condition");
    const wantedOutcomes = outcomes ?? readWords(makesTrue, "outcome");
    return {
      ...rest,
      ...(wantedConditions && {
        conditions: tidied(
          wantedConditions.map((use) => stored(use, facts, "condition")),
        ),
      }),
      ...(wantedOutcomes && {
        outcomes: tidied(
          wantedOutcomes.map((use) => stored(use, facts, "outcome")),
        ),
      }),
    };
  };
}

function assertOneForm(row: UsesInput): void {
  if (row.conditions && row.onlyIf) {
    throw new BadRequestException("Send either conditions or onlyIf.");
  }
  if (row.outcomes && row.makesTrue) {
    throw new BadRequestException("Send either outcomes or makesTrue.");
  }
}

type NamedUse = {
  factId: string;
  operator: FactOperator;
  value: boolean | number | string;
};
type WordsReader = (
  phrases: readonly string[] | undefined,
  part: "condition" | "outcome",
) => NamedUse[] | undefined;

async function wordsReader(
  tx: Tx,
  ledger: LedgerWriter,
  projectId: string,
  rows: readonly UsesInput[],
): Promise<WordsReader> {
  const said = rows.flatMap((row) => [
    ...(row.onlyIf ?? []).map((phrase) => ({
      phrase: phrase.trim(),
      part: "condition" as const,
    })),
    ...(row.makesTrue ?? []).map((phrase) => ({
      phrase: phrase.trim(),
      part: "outcome" as const,
    })),
  ]);
  const facts = new Map<string, StoryFactRef>();
  const load = async () => {
    const found = await tx.storyFact.findMany({
      where: { projectId },
      select: factRefSelect,
    });
    for (const row of found) facts.set(factNameKey(row.name), factRef(row));
  };
  if (said.some(({ phrase }) => phrase)) {
    await load();
    const unknown = new Map<string, string>();
    for (const { phrase, part } of said) {
      if (!phrase || readPhrase(facts, phrase, part)) continue;
      const name = newFactName(phrase);
      const key = factNameKey(name);
      const sameName = facts.get(key);
      if (sameName) {
        throw new BadRequestException(
          `"${sameName.name}" is ${TYPE_NOUN[sameName.type]}, so a condition or outcome also needs a value, such as "${factPhrase(exampleUse(sameName, part))}".`,
        );
      }
      if (!unknown.has(key)) unknown.set(key, name);
    }
    if (unknown.size) {
      await makeYesNoFacts(tx, ledger, projectId, [...unknown.values()]);
      await load();
    }
  }
  return (phrases, part) =>
    phrases
      ?.filter((phrase) => phrase.trim())
      .map((phrase) => {
        const reading = readPhrase(facts, phrase, part);
        if (!reading) {
          // Someone made a number or text fact of this name just now.
          throw new ConflictException(
            `The fact "${phrase.trim()}" was changed by someone else just now. Try again.`,
          );
        }
        const { fact, operator, value } = reading;
        return { factId: fact.id, operator, value };
      });
}

function exampleUse(fact: StoryFactRef, part: "condition" | "outcome") {
  const value = fact.type === "NUMBER" ? 5 : "a word";
  return part === "condition"
    ? { fact, operator: "EQUALS" as const, value }
    : { fact, operator: "SET" as const, value };
}

/** The facts with these ids, locked in the order of their ids. */
async function lockFacts(
  tx: Tx,
  projectId: string,
  ids: readonly string[],
): Promise<ReadonlyMap<string, FactRefRow>> {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return new Map();
  const rows = await tx.$queryRaw<FactRefRow[]>`
    SELECT "id", "name", "type"::text AS "type", "startValue"
    FROM "story_facts"
    WHERE "projectId" = ${projectId} AND "id" = ANY (${wanted})
    ORDER BY "id"
    FOR SHARE`;
  return new Map(rows.map((row) => [row.id, row]));
}

/** A condition or outcome as stored, once it suits its fact. */
function stored(
  { factId, operator, value }: NamedUse,
  facts: ReadonlyMap<string, FactRefRow>,
  part: "condition" | "outcome",
): StoredUse {
  const fact = facts.get(factId);
  if (!fact) {
    throw new BadRequestException(
      `factId "${factId}" is not a story fact in this world.`,
    );
  }
  const operators: readonly FactOperator[] =
    part === "condition"
      ? CONDITION_OPERATORS[fact.type]
      : OUTCOME_OPERATORS[fact.type];
  if (!operators.includes(operator)) {
    const what = part === "condition" ? "a condition" : "an outcome";
    throw new BadRequestException(
      `"${fact.name}" is ${TYPE_NOUN[fact.type]}, so ${what} on it can use ${operators.join(", ")}, not ${operator}.`,
    );
  }
  const problem =
    factValueProblem(fact.type, value) ??
    // A text without words would read as a mistake.
    (value === "" ? "can't be empty" : null);
  if (problem) {
    throw new BadRequestException(
      `The value for "${fact.name}" ${problem}, because it is ${TYPE_NOUN[fact.type]}.`,
    );
  }
  return { factId, operator, value: factValueText(value) };
}

/**
 * A list without conditions it already has, and with at most one new value and
 * one addition or subtraction for each fact: a new value replaces what came
 * before it, and additions are put together. The previous release drops a
 * phrase that a list repeats.
 */
export function tidied(uses: readonly StoredUse[]): StoredUse[] {
  const kept: StoredUse[] = [];
  for (const use of uses) {
    const onFact = kept.filter((other) => other.factId === use.factId);
    if (isConditionOperator(use.operator)) {
      const repeats = onFact.some(
        ({ operator, value }) =>
          operator === use.operator && value === use.value,
      );
      if (!repeats) kept.push(use);
      continue;
    }
    if (use.operator === "SET") {
      for (const before of onFact) kept.splice(kept.indexOf(before), 1);
      kept.push(use);
      continue;
    }
    const before = onFact.find(({ operator }) => operator !== "SET");
    const total = applyOutcome(before ? signed(before) : 0, {
      operator: "ADD",
      value: signed(use),
    }) as number;
    const sum: StoredUse = {
      factId: use.factId,
      operator: total < 0 ? "SUBTRACT" : "ADD",
      value: factValueText(Math.abs(total)),
    };
    if (factValueProblem("NUMBER", total)) {
      throw new BadRequestException(
        "The additions to a number in one list come to more than it can hold.",
      );
    }
    if (!before) kept.push(sum);
    else kept.splice(kept.indexOf(before), 1, ...(total === 0 ? [] : [sum]));
  }
  if (kept.length > QUEST_LIMITS.phrases) {
    throw new BadRequestException(
      `A list holds at most ${QUEST_LIMITS.phrases} conditions or outcomes.`,
    );
  }
  return kept;
}

/** What an addition or subtraction adds. */
const signed = ({ operator, value }: StoredUse) =>
  operator === "SUBTRACT" ? -Number(value) : Number(value);
