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
  StoryFactType,
  StoryFactValue,
  StoryOutcome,
  UpdateStoryFactRequest,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import {
  AuditLedgerService,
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
  refreshWordsOf,
  storedUses,
  storedUsesSelect,
  tidied,
  writeUses,
  type UseOwner,
} from "./fact-uses";
import { assertHoldersLocked, lockHolders } from "./fact-holders";
import { byPlace, namedPlaces, placeOf, usePlaceSelect } from "./fact-places";
import {
  assertReadsApart,
  formerNames,
  lockFactNames,
  makeFact,
} from "./fact-writes";

const useWithPlaceSelect = {
  ...usePlaceSelect,
  operator: true,
  value: true,
  fact: { select: factRefSelect },
} satisfies Prisma.StoryFactUseSelect;

type UseWithPlace = Prisma.StoryFactUseGetPayload<{
  select: typeof useWithPlaceSelect;
}>;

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
      const found = await this.found(tx, projectId, factId);
      // A new name is written into everything that uses the fact.
      const holders =
        request.name === undefined || request.name.trim() === found.name
          ? []
          : await lockHolders(tx, projectId, [factId]);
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
        if (name !== current.name) {
          await lockFactNames(tx, projectId);
          await assertHoldersLocked(tx, [factId], holders);
        }
        // A fact the previous release made can have a name that this one
        // wouldn't take. Its other parts can still be changed.
        if (factNameKey(name) !== current.nameKey) {
          await assertNameFree(tx, projectId, { id: factId, name, type });
          await assertReadsApart(tx, projectId, { id: factId, name, type });
        }
        try {
          await tx.storyFact.update({
            where: { id: factId },
            data: {
              ...wanted,
              nameKey: factNameKey(name),
              formerNameKeys: formerNames(current, factNameKey(name)),
            },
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
      // A save that is about to use the fact holds this lock.
      await lockFactNames(tx, projectId);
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

      // The locks a save takes, in its order (see lockFactNames). No save can
      // start to use the facts from here on.
      const holders = await lockHolders(tx, projectId, [factId]);
      for (const targetId of [factId, intoFactId].sort()) {
        await lockRecord(tx, { projectId, model: "StoryFact", targetId });
      }
      await lockFactNames(tx, projectId);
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
      const now = await assertHoldersLocked(tx, [factId], holders);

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
          formerNameKeys: [
            ...new Set([
              ...into.formerNameKeys,
              from.nameKey,
              ...from.formerNameKeys,
            ]),
          ].filter((key) => key !== into.nameKey),
          saidNo: into.saidNo || from.saidNo,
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

      await moveUses(tx, projectId, factId, intoFactId);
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

/**
 * Moves a fact's uses to another fact of the same type. The lists that had
 * both may then repeat something, so each is tidied like a saved one.
 */
async function moveUses(
  tx: Tx,
  projectId: string,
  factId: string,
  intoFactId: string,
): Promise<void> {
  const owned = { factUses: { some: { factId } } };
  const select = { id: true, factUses: storedUsesSelect };
  const rows = {
    nodeId: await tx.questNode.findMany({ where: owned, select }),
    pathId: await tx.questPath.findMany({ where: owned, select }),
    lineId: await tx.conversationLine.findMany({ where: owned, select }),
  };
  for (const [owner, holders] of Object.entries(rows)) {
    await writeUses(
      tx,
      projectId,
      owner as UseOwner,
      holders.map(({ id, factUses }) => {
        const { conditions, outcomes } = storedUses(
          factUses.map((use) =>
            use.factId === factId ? { ...use, factId: intoFactId } : use,
          ),
        );
        return {
          id,
          conditions: tidied(conditions),
          outcomes: tidied(outcomes),
        };
      }),
    );
  }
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
