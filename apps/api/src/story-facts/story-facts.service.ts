import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  defaultStartValue,
  factNameKey,
  factPhrase,
  factValueProblem,
  factValueText,
  isConditionOperator,
} from "@loreum/references";
import type {
  CreateStoryFactRequest,
  QuestPhrase,
  StoryCondition,
  StoryFact,
  StoryFactConditionUse,
  StoryFactOutcomeUse,
  StoryFactPlace,
  StoryFactType,
  StoryFactValue,
  StoryOutcome,
  UpdateStoryFactRequest,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import {
  AuditLedgerService,
  compareLockOrder,
  type LedgerWriter,
} from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import {
  lockRecord,
  type RecordSnapshot,
  type Tx,
} from "../audit/record-snapshot";
import { PrismaService } from "../prisma/prisma.service";
import { assertWorldHasQuests } from "../quests/linked-records";
import { changesRow } from "../quests/row-changes";
import {
  factRef,
  factRefSelect,
  readUse,
  refreshWords,
  refreshWordsOf,
} from "./fact-uses";
import { makeFact } from "./fact-writes";

/** The quest or conversation that holds a use. */
type Holder = { targetModel: "Quest" | "Conversation"; targetId: string };

const recordSelect = { select: { id: true, name: true, slug: true } };

const useWithPlaceSelect = {
  id: true,
  operator: true,
  value: true,
  fact: { select: factRefSelect },
  node: {
    select: {
      id: true,
      title: true,
      y: true,
      quest: recordSelect,
      conversation: { select: { name: true } },
    },
  },
  path: {
    select: {
      id: true,
      label: true,
      sortOrder: true,
      quest: recordSelect,
      from: { select: { y: true } },
    },
  },
  line: {
    select: {
      id: true,
      text: true,
      sortOrder: true,
      conversation: recordSelect,
    },
  },
} satisfies Prisma.StoryFactUseSelect;

type UseWithPlace = Prisma.StoryFactUseGetPayload<{
  select: typeof useWithPlaceSelect;
}>;

/** Where a use is. The database gives each exactly one card, path, or line. */
function placeOf({ node, path, line }: UseWithPlace): StoryFactPlace {
  if (node) {
    const text = node.conversation?.name ?? node.title;
    return { kind: "quest", ...node.quest, part: { id: node.id, text } };
  }
  if (path) {
    return {
      kind: "quest",
      ...path.quest,
      part: { id: path.id, text: path.label },
    };
  }
  return {
    kind: "conversation",
    ...line!.conversation,
    part: { id: line!.id, text: line!.text },
  };
}

/** Quests before conversations, by name, and then as they are laid out. */
function byPlace(a: UseWithPlace, b: UseWithPlace): number {
  const key = (use: UseWithPlace): [number, string, number, number, string] => {
    const { kind, name } = placeOf(use);
    return [
      kind === "quest" ? 0 : 1,
      name,
      use.node?.y ?? use.path?.from.y ?? 0,
      (use.path ?? use.line)?.sortOrder ?? -1,
      use.id,
    ];
  };
  const [kindA, nameA, yA, orderA, idA] = key(a);
  const [kindB, nameB, yB, orderB, idB] = key(b);
  return (
    kindA - kindB ||
    nameA.localeCompare(nameB) ||
    yA - yB ||
    orderA - orderB ||
    idA.localeCompare(idB)
  );
}

/**
 * A world's story facts, which only its authors may read. The conditions and
 * outcomes that use a fact belong to quests and conversations, so a merge,
 * which moves them, records a change of each of those too.
 */
@Injectable()
export class StoryFactsService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  /** Every fact by name, with the places that use it. */
  async list(projectId: string): Promise<StoryFact[]> {
    return this.read(this.prisma, { projectId });
  }

  async create(
    projectId: string,
    request: CreateStoryFactRequest,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      const type = request.type ?? "BOOLEAN";
      const name = request.name.trim();
      await assertNameFree(tx, projectId, { name, type });
      const id = await makeFact(tx, ledger, projectId, {
        name,
        type,
        description: request.description?.trim() || null,
        startValue: startValueText(type, request.startValue),
      });
      if (!id) throw nameTaken(name);
      return this.written(tx, ledger, id);
    });
  }

  /** Changes a fact; a change that alters nothing writes nothing. */
  async update(
    projectId: string,
    factId: string,
    request: UpdateStoryFactRequest,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      await this.found(tx, projectId, factId);
      const before = await ledger.capture(
        projectId,
        "StoryFact",
        factId,
        "update",
      );
      const current = await this.found(tx, projectId, factId);
      const { type } = current;
      const wanted = {
        ...(request.name !== undefined && { name: request.name.trim() }),
        ...(request.description !== undefined && {
          description: request.description?.trim() || null,
        }),
        ...(request.startValue !== undefined && {
          startValue: startValueText(type, request.startValue),
        }),
      };
      if (changesRow(current, wanted)) {
        const { name = current.name } = wanted;
        await assertNameFree(tx, projectId, { id: factId, name, type });
        try {
          await tx.storyFact.update({
            where: { id: factId },
            data: { ...wanted, nameKey: factNameKey(name) },
          });
        } catch (error) {
          if (isTaken(error)) throw nameTaken(name);
          throw error;
        }
        if (name !== current.name) await refreshWordsOf(tx, factId);
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: "StoryFact",
          targetId: factId,
          before,
        });
      }
      return this.written(tx, ledger, factId);
    });
  }

  /** Deletes a fact, unless a condition or outcome uses it. */
  async delete(projectId: string, factId: string, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      await this.found(tx, projectId, factId);
      const before = await ledger.capture(
        projectId,
        "StoryFact",
        factId,
        "delete",
      );
      // A save that is about to use the fact holds a share of this lock.
      await tx.$queryRaw`
        SELECT 1 FROM "story_facts" WHERE "id" = ${factId} FOR UPDATE`;
      const { name } = await this.found(tx, projectId, factId);
      const uses = await tx.storyFactUse.findMany({
        where: { factId },
        select: useWithPlaceSelect,
      });
      if (uses.length) {
        throw new ConflictException(
          `"${name}" is used by ${namedPlaces(uses)}. Remove it there first, or merge it into another fact.`,
        );
      }
      await tx.storyFact.delete({ where: { id: factId } });
      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "StoryFact",
        targetId: factId,
        before,
      });
      return {
        historyEntryId: ledger.entryIdFor("StoryFact", factId) ?? null,
      };
    });
  }

  /**
   * Moves every use of a fact to another one of the same type and deletes the
   * first, as one operation in the history.
   */
  async merge(
    projectId: string,
    factId: string,
    intoFactId: string,
    audit?: AuditContext,
  ) {
    if (factId === intoFactId) {
      throw new BadRequestException("A fact can't be merged into itself.");
    }
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      await this.found(tx, projectId, factId);
      await this.found(tx, projectId, intoFactId, "intoFactId");

      // The locks a save takes, in its order: quests and conversations first,
      // and then the facts, which no save can start to use from here on.
      const holders = await holdersOf(tx, factId);
      for (const { targetModel, targetId } of holders) {
        await lockRecord(tx, { projectId, model: targetModel, targetId });
      }
      for (const targetId of [factId, intoFactId].sort()) {
        await lockRecord(tx, { projectId, model: "StoryFact", targetId });
      }
      await tx.$queryRaw`
        SELECT 1 FROM "story_facts" WHERE "id" IN (${factId}, ${intoFactId})
        ORDER BY "id" FOR UPDATE`;
      const from = await this.found(tx, projectId, factId);
      const into = await this.found(tx, projectId, intoFactId, "intoFactId");
      if (from.type !== into.type) {
        throw new BadRequestException(
          `"${from.name}" and "${into.name}" have different types, so they can't be merged.`,
        );
      }
      const locked = new Set(holders.map(({ targetId }) => targetId));
      const now = await holdersOf(tx, factId);
      if (now.some(({ targetId }) => !locked.has(targetId))) {
        throw new ConflictException(
          "This fact was put to use somewhere else just now. Try again.",
        );
      }

      const before = new Map<string, RecordSnapshot | null>();
      for (const { targetModel, targetId } of now) {
        before.set(
          targetId,
          await ledger.capture(projectId, targetModel, targetId, "update"),
        );
      }
      const intoBefore = await ledger.capture(
        projectId,
        "StoryFact",
        intoFactId,
        "update",
      );
      await tx.storyFact.update({
        where: { id: intoFactId },
        data: {
          mergedExportKeys: [
            ...into.mergedExportKeys,
            from.exportKey,
            ...from.mergedExportKeys,
          ],
        },
      });
      const operationId = await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "StoryFact",
        targetId: intoFactId,
        before: intoBefore,
        opensOperation: true,
      });

      await moveUses(tx, factId, intoFactId);
      for (const { targetModel, targetId } of now) {
        const touched = {
          where: { id: targetId },
          data: { updatedAt: new Date() },
        };
        await (targetModel === "Quest"
          ? tx.quest.update(touched)
          : tx.conversation.update(touched));
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: targetModel,
          targetId,
          before: before.get(targetId) ?? null,
          operationId,
        });
      }

      // Recorded last, so that undoing the merge starts with putting the
      // fact back for the uses to return to.
      const fromBefore = await ledger.capture(
        projectId,
        "StoryFact",
        factId,
        "delete",
      );
      await tx.storyFact.delete({ where: { id: factId } });
      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "StoryFact",
        targetId: factId,
        before: fromBefore,
        operationId,
      });
      return this.written(tx, ledger, intoFactId);
    });
  }

  /**
   * Every condition and outcome in words, alphabetically, with the places that
   * use it: what the API gave before facts were records.
   */
  async phrases(projectId: string): Promise<QuestPhrase[]> {
    const phrases = new Map<string, QuestPhrase>();
    for (const use of await usesWhere(this.prisma, { projectId })) {
      const read = readUse(use);
      const text = factPhrase(read as StoryCondition | StoryOutcome);
      const key = factNameKey(text);
      const phrase = phrases.get(key) ?? {
        text,
        madeTrueBy: [],
        neededBy: [],
      };
      phrases.set(key, phrase);
      phrase[
        isConditionOperator(read.operator) ? "neededBy" : "madeTrueBy"
      ].push(placeOf(use));
    }
    return [...phrases.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, phrase]) => phrase);
  }

  private async found(
    db: Tx,
    projectId: string,
    factId: string,
    intoFactId?: "intoFactId",
  ) {
    const fact = await db.storyFact.findFirst({
      where: { projectId, id: factId },
    });
    if (fact) return fact;
    throw intoFactId
      ? new BadRequestException(
          `intoFactId "${factId}" is not a story fact in this world.`,
        )
      : new NotFoundException("Story fact not found");
  }

  private async read(
    db: Tx,
    where: { projectId: string } | { id: string },
  ): Promise<StoryFact[]> {
    const facts = await db.storyFact.findMany({
      where,
      orderBy: [{ nameKey: "asc" }, { id: "asc" }],
      select: { ...factRefSelect, description: true, updatedAt: true },
    });
    const checkedBy = new Map<string, StoryFactConditionUse[]>();
    const changedBy = new Map<string, StoryFactOutcomeUse[]>();
    for (const { id } of facts) {
      checkedBy.set(id, []);
      changedBy.set(id, []);
    }
    const uses = await usesWhere(
      db,
      "projectId" in where ? where : { factId: where.id },
    );
    for (const use of uses) {
      const { fact, operator, value } = readUse(use);
      const place = placeOf(use);
      if (isConditionOperator(operator)) {
        checkedBy.get(fact.id)?.push({ ...place, operator, value });
      } else {
        changedBy.get(fact.id)?.push({ ...place, operator, value });
      }
    }
    return facts.map(({ description, updatedAt, ...fact }) => ({
      ...factRef(fact),
      description,
      checkedBy: checkedBy.get(fact.id)!,
      changedBy: changedBy.get(fact.id)!,
      updatedAt: updatedAt.toISOString(),
    }));
  }

  private async written(tx: Tx, ledger: LedgerWriter, id: string) {
    const [fact] = await this.read(tx, { id });
    return {
      fact: fact!,
      historyEntryId: ledger.entryIdFor("StoryFact", id) ?? null,
    };
  }
}

async function usesWhere(
  db: Tx,
  where: Prisma.StoryFactUseWhereInput,
): Promise<UseWithPlace[]> {
  const uses = await db.storyFactUse.findMany({
    where,
    select: useWithPlaceSelect,
  });
  return uses.sort(byPlace);
}

/** The quests and conversations that use a fact, in the order of locks. */
async function holdersOf(tx: Tx, factId: string): Promise<Holder[]> {
  const uses = { some: { factId } };
  const [quests, conversations] = await Promise.all([
    tx.quest.findMany({
      where: {
        OR: [
          { nodes: { some: { factUses: uses } } },
          { paths: { some: { factUses: uses } } },
        ],
      },
      select: { id: true },
    }),
    tx.conversation.findMany({
      where: { lines: { some: { factUses: uses } } },
      select: { id: true },
    }),
  ]);
  return [
    ...quests.map(({ id }): Holder => ({ targetModel: "Quest", targetId: id })),
    ...conversations.map(({ id }): Holder => ({
      targetModel: "Conversation",
      targetId: id,
    })),
  ].sort(compareLockOrder);
}

/**
 * Moves a fact's uses to another fact. A condition that its card, path, or
 * line already has on the other fact goes, and so does setting the fact to
 * the value it was set to just before.
 */
async function moveUses(
  tx: Tx,
  factId: string,
  intoFactId: string,
): Promise<void> {
  const uses = { factUses: { some: { factId } } };
  const either = await tx.storyFactUse.findMany({
    where: {
      factId: { in: [factId, intoFactId] },
      OR: [{ node: uses }, { path: uses }, { line: uses }],
    },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });
  const repeated: string[] = [];
  const conditions = new Set<string>();
  const lastOutcome = new Map<string, string>();
  for (const { id, operator, value, nodeId, pathId, lineId } of either) {
    const owner = String(nodeId ?? pathId ?? lineId);
    const says = JSON.stringify([owner, operator, value]);
    if (isConditionOperator(operator)) {
      if (conditions.has(says)) repeated.push(id);
      conditions.add(says);
    } else {
      if (operator === "SET" && lastOutcome.get(owner) === says) {
        repeated.push(id);
      }
      lastOutcome.set(owner, says);
    }
  }
  const owned = await ownersOf(tx, factId);
  await tx.storyFactUse.deleteMany({ where: { id: { in: repeated } } });
  await tx.storyFactUse.updateMany({
    where: { factId },
    data: { factId: intoFactId },
  });
  await refreshWords(tx, owned);
}

/** The cards, paths, and lines that use a fact now, by id. */
async function ownersOf(tx: Tx, factId: string) {
  const uses = await tx.storyFactUse.findMany({
    where: { factId },
    select: { nodeId: true, pathId: true, lineId: true },
  });
  const ids = (column: "nodeId" | "pathId" | "lineId") => ({
    id: { in: uses.flatMap((use) => use[column] ?? []) },
  });
  return {
    nodeId: ids("nodeId"),
    pathId: ids("pathId"),
    lineId: ids("lineId"),
  };
}

function startValueText(
  type: StoryFactType,
  value: StoryFactValue = defaultStartValue(type),
): string {
  const problem = factValueProblem(type, value);
  if (problem) {
    throw new BadRequestException(`The starting value ${problem}.`);
  }
  return factValueText(value);
}

const nameTaken = (name: string) =>
  new ConflictException(`This world already has a fact called "${name}".`);

const isTaken = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2002";

/**
 * Refuses a name another fact has. ": no" after a yes/no fact's name says that
 * it doesn't hold, so no name ends with it.
 */
async function assertNameFree(
  tx: Tx,
  projectId: string,
  { id, name, type }: { id?: string; name: string; type: StoryFactType },
): Promise<void> {
  if (!name) throw new BadRequestException("A fact needs a name.");
  const nameKey = factNameKey(name);
  if (nameKey.endsWith(": no")) {
    throw new BadRequestException(
      "The name of a fact can't end with \": no\", which says that a yes/no fact doesn't hold.",
    );
  }
  const clash = await tx.storyFact.findFirst({
    where: {
      projectId,
      ...(id && { id: { not: id } }),
      nameKey: {
        in: [nameKey, ...(type === "BOOLEAN" ? [`${nameKey}: no`] : [])],
      },
    },
    select: { name: true },
  });
  if (clash) throw nameTaken(clash.name);
}

/** "the quest "A" and the conversation "B"", with a count past a few. */
function namedPlaces(uses: readonly UseWithPlace[]): string {
  const names = [
    ...new Set(
      [...uses].sort(byPlace).map((use) => {
        const { kind, name } = placeOf(use);
        return `the ${kind} "${name}"`;
      }),
    ),
  ];
  const shown = names.length > 6 ? names.slice(0, 5) : names;
  const all =
    names.length > shown.length
      ? [...shown, `${names.length - shown.length} more`]
      : shown;
  return all.length === 1
    ? all[0]!
    : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}
