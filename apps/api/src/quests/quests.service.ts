import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  CreateQuestRequest,
  PlayerQuest,
  Quest,
  QuestFlowChange,
  QuestOutcomeInput,
  QuestSummary,
  UpdateQuestRequest,
} from "@loreum/types";
import { omit } from "../common/utils/omit";
import { Prisma } from "../../generated/prisma/client";
import {
  AuditLedgerService,
  type LedgerWriter,
} from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import { lockRecord, type Tx } from "../audit/record-snapshot";
import {
  assertChapterInProject,
  assertTimelineEventInProject,
} from "../common/utils/project-refs";
import { generateUniqueSlug } from "../common/utils/slug";
import { EntityImageUrls } from "../images/entity-image-urls";
import { PrismaService } from "../prisma/prisma.service";
import type { Visibility } from "../world-access/visibility";
import {
  changedUses,
  resolveUses,
  storedUses,
  storedUsesSelect,
  withoutUses,
  writeUses,
} from "../story-facts/fact-uses";
import { ConversationsService } from "./conversations.service";
import {
  applyFlowChange,
  type Flow,
  type FlowNode,
  type FlowPath,
} from "./flow-rules";
import {
  assertCharacters,
  assertEntitiesOfType,
  assertWorldHasQuests,
} from "./linked-records";
import {
  pathPoints,
  playerQuest,
  playerQuestSelect,
  questSelect,
  withinWorld,
  questSummaries,
  questSummarySelect,
  questView,
} from "./quest-view";
import {
  assertIdsUnused,
  changesRow,
  hasChanges,
  rowChanges,
  type RowChanges,
} from "./row-changes";

/**
 * Slugs the web app and the API use for their own pages and routes beside a
 * quest's: /quests/conversations, /quests/phrases, and /quests/import.
 */
const RESERVED_QUEST_SLUGS: ReadonlySet<string> = new Set([
  "conversations",
  "phrases",
  "import",
]);

const BY_NAME = [{ name: "asc" as const }, { id: "asc" as const }];

/**
 * A world's quests. A quest owns its flowchart, so every edit of its cards
 * and paths is one update of the quest in the world's history.
 */
@Injectable()
export class QuestsService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private imageUrls: EntityImageUrls,
    private conversations: ConversationsService,
  ) {}

  /** Every quest for an author; for anyone else, the quests shown to them. */
  async list(
    projectId: string,
    reader: Visibility,
  ): Promise<QuestSummary[] | PlayerQuest[]> {
    if (reader.restricted) {
      const rows = await this.prisma.quest.findMany({
        where: { projectId, ...reader.where.quest() },
        orderBy: BY_NAME,
        select: playerQuestSelect,
      });
      return reader.redact(await this.imageUrls.resolve(rows.map(playerQuest)));
    }
    const rows = await this.prisma.quest.findMany({
      where: { projectId },
      orderBy: BY_NAME,
      select: questSummarySelect,
    });
    return this.imageUrls.resolve(await questSummaries(this.prisma, rows));
  }

  /** One quest; a hidden one is missing to anyone but an author. */
  async findBySlug(
    projectId: string,
    slug: string,
    reader: Visibility,
  ): Promise<Quest | PlayerQuest> {
    if (!reader.restricted) return this.read(this.prisma, projectId, { slug });
    const row = await this.prisma.quest.findFirst({
      where: { projectId, slug, ...reader.where.quest() },
      select: playerQuestSelect,
    });
    if (!row) throw new NotFoundException("Quest not found");
    return reader.redact(await this.imageUrls.resolve(playerQuest(row)));
  }

  async create(
    projectId: string,
    request: CreateQuestRequest,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      await assertLinksInWorld(tx, projectId, request);
      const slug = await generateUniqueSlug(
        tx,
        "quest",
        request.name,
        projectId,
        undefined,
        RESERVED_QUEST_SLUGS,
      );
      const { id } = await tx.quest.create({
        data: {
          projectId,
          slug,
          name: request.name,
          ...detailsOf(request),
        },
        select: { id: true },
      });
      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Quest",
        targetId: id,
      });
      return this.written(tx, ledger, projectId, id);
    });
  }

  /** Changes a quest's details; a change that alters none writes nothing. */
  async update(
    projectId: string,
    slug: string,
    request: UpdateQuestRequest,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      const quest = await this.idOf(tx, projectId, slug);
      const before = await ledger.capture(
        projectId,
        "Quest",
        quest.id,
        "update",
        { newName: request.name },
      );
      const current = await tx.quest.findUniqueOrThrow({
        where: { id: quest.id },
        select: detailSelect,
      });
      await assertLinksInWorld(tx, projectId, request, current.giverId);
      const wanted = {
        ...(request.name !== undefined && { name: request.name }),
        ...detailsOf(request),
      };
      if (changesRow(current, wanted)) {
        const renamed =
          wanted.name !== undefined && wanted.name !== current.name;
        await tx.quest.update({
          where: { id: quest.id },
          data: {
            ...wanted,
            ...(renamed && {
              slug: await generateUniqueSlug(
                tx,
                "quest",
                wanted.name!,
                projectId,
                quest.id,
                RESERVED_QUEST_SLUGS,
              ),
            }),
          },
        });
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: "Quest",
          targetId: quest.id,
          before,
        });
      }
      return this.written(tx, ledger, projectId, quest.id);
    });
  }

  /** Deletes a quest with its flowchart; its conversations stay. */
  async delete(projectId: string, slug: string, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      const quest = await this.idOf(tx, projectId, slug);
      const before = await ledger.capture(
        projectId,
        "Quest",
        quest.id,
        "delete",
      );
      await tx.quest.delete({ where: { id: quest.id } });
      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Quest",
        targetId: quest.id,
        before,
      });
      return { historyEntryId: ledger.entryIdFor("Quest", quest.id) ?? null };
    });
  }

  /**
   * Applies changes to a quest's flowchart as one update of the quest. A
   * change that leaves the flowchart as it was writes nothing. New outcomes
   * also update their conversations; undoing the returned entry undoes both.
   */
  async changeFlow(
    projectId: string,
    slug: string,
    change: QuestFlowChange,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      const quest = await this.idOf(tx, projectId, slug);
      const locked = await lockConversations(tx, projectId, quest.id, change);
      // Locks the quest, so the flowchart read next can't change under it.
      const before = await ledger.capture(
        projectId,
        "Quest",
        quest.id,
        "update",
      );
      const current = await flowOf(tx, quest.id);
      const operationId = await this.addOutcomes(
        tx,
        ledger,
        projectId,
        outcomesByConversation(current, change.newOutcomes ?? [], locked),
      );
      const read = await resolveUses(
        tx,
        ledger,
        projectId,
        { questId: quest.id },
        [...(change.nodes ?? []), ...(change.paths ?? [])],
      );
      const wanted = applyFlowChange(
        current,
        {
          ...change,
          nodes: change.nodes?.map(read),
          paths: change.paths?.map(read),
        },
        await endingsUsed(tx, projectId, current, change),
      );
      const nodes = rowChanges(current.nodes, wanted.nodes);
      const paths = rowChanges(current.paths, wanted.paths);
      if (hasChanges(nodes) || hasChanges(paths)) {
        await assertNodeLinksInWorld(tx, projectId, current, change);
        await writeFlow(
          tx,
          { projectId, questId: quest.id },
          current,
          nodes,
          paths,
        );
        await tx.quest.update({
          where: { id: quest.id },
          data: { updatedAt: new Date() },
        });
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: "Quest",
          targetId: quest.id,
          before,
          operationId,
        });
      }
      return this.written(tx, ledger, projectId, quest.id, operationId);
    });
  }

  /** Returns the operation of the entries, when there are any. */
  private async addOutcomes(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    outcomes: ReadonlyMap<string, readonly QuestOutcomeInput[]>,
  ): Promise<string | undefined> {
    let operationId: string | undefined;
    for (const [conversationId, added] of outcomes) {
      operationId = await this.conversations.addOutcomes(
        tx,
        ledger,
        projectId,
        conversationId,
        added,
        operationId,
      );
    }
    return operationId;
  }

  private async idOf(db: Tx, projectId: string, slug: string) {
    const quest = await db.quest.findUnique({
      where: { projectId_slug: { projectId, slug } },
      select: { id: true },
    });
    if (!quest) throw new NotFoundException("Quest not found");
    return quest;
  }

  private async read(
    db: Tx,
    projectId: string,
    quest: { slug: string } | { id: string },
  ): Promise<Quest> {
    const row = await db.quest.findFirst({
      where: { projectId, ...quest },
      select: questSelect,
    });
    if (!row) throw new NotFoundException("Quest not found");
    return this.imageUrls.resolve(
      await questView(db, projectId, withinWorld(row)),
      db,
    );
  }

  private async written(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    id: string,
    /** The operation the change opened, named by its first entry. */
    operationId?: string,
  ) {
    return {
      quest: await this.read(tx, projectId, { id }),
      historyEntryId: operationId ?? ledger.entryIdFor("Quest", id) ?? null,
    };
  }
}

/** The fields a quest's own update writes. */
const detailSelect = {
  name: true,
  summary: true,
  notes: true,
  status: true,
  giverId: true,
  locationId: true,
  reward: true,
  recommendedLevel: true,
  chapterId: true,
  shownToPlayers: true,
} satisfies Prisma.QuestSelect;

/** The fields of a request besides the name, which also sets the slug. */
function detailsOf(request: UpdateQuestRequest) {
  // An emptied text field is stored as none.
  const text = (value: string | null) => value?.trim() || null;
  return {
    ...(request.summary !== undefined && { summary: text(request.summary) }),
    ...(request.notes !== undefined && { notes: text(request.notes) }),
    ...(request.status !== undefined && { status: request.status }),
    ...(request.giverId !== undefined && { giverId: request.giverId }),
    ...(request.locationId !== undefined && {
      locationId: request.locationId,
    }),
    ...(request.reward !== undefined && { reward: text(request.reward) }),
    ...(request.recommendedLevel !== undefined && {
      recommendedLevel: text(request.recommendedLevel),
    }),
    ...(request.chapterId !== undefined && { chapterId: request.chapterId }),
    ...(request.shownToPlayers !== undefined && {
      shownToPlayers: request.shownToPlayers,
    }),
  };
}

async function assertLinksInWorld(
  tx: Tx,
  projectId: string,
  { giverId, locationId, chapterId }: UpdateQuestRequest,
  currentGiverId: string | null = null,
): Promise<void> {
  await assertCharacters(tx, projectId, [giverId], "giverId", {
    orOrganization: true,
    linked: [currentGiverId],
  });
  await assertEntitiesOfType(
    tx,
    projectId,
    [locationId],
    "LOCATION",
    "locationId",
  );
  await assertChapterInProject(tx, projectId, chapterId);
}

async function assertNodeLinksInWorld(
  tx: Tx,
  projectId: string,
  current: Flow,
  { nodes = [] }: QuestFlowChange,
): Promise<void> {
  await assertEntitiesOfType(
    tx,
    projectId,
    nodes.map((node) => node.locationId),
    "LOCATION",
    "locationId",
  );
  await assertCharacters(
    tx,
    projectId,
    nodes.flatMap((node) => node.characterIds ?? []),
    "characterIds",
    { linked: current.nodes.flatMap((node) => node.characterIds) },
  );
  for (const { timelineEventId } of nodes) {
    await assertTimelineEventInProject(tx, projectId, timelineEventId);
  }
}

/** The flowchart as stored; characters sorted by id, as FlowNode states. */
async function flowOf(tx: Tx, questId: string): Promise<Flow> {
  const rows = await tx.questNode.findMany({
    where: { questId },
    orderBy: { id: "asc" },
    omit: { projectId: true, questId: true, makesTrue: true },
    include: {
      factUses: storedUsesSelect,
      characters: { orderBy: { entityId: "asc" }, select: { entityId: true } },
    },
  });
  const paths = await tx.questPath.findMany({
    where: { questId },
    orderBy: { id: "asc" },
    omit: { projectId: true, questId: true, onlyIf: true, makesTrue: true },
    include: { factUses: storedUsesSelect },
  });
  return {
    nodes: rows.map(({ characters, factUses, ...node }) => ({
      ...node,
      outcomes: storedUses(factUses).outcomes,
      characterIds: characters.map(({ entityId }) => entityId).sort(),
    })),
    paths: paths.map(({ factUses, points, ...path }) => ({
      ...path,
      points: points === null ? null : pathPoints(points),
      ...storedUses(factUses),
    })),
  };
}

/**
 * Locks the conversations a change gives cards or adds outcomes to, and
 * returns their ids. One that is being deleted is then gone before the change
 * looks for it, and one that a card is about to use is not deleted. Taken
 * before the quest's lock and by id, the order in which every write that locks
 * several records takes them (see compareLockOrder).
 */
async function lockConversations(
  tx: Tx,
  projectId: string,
  questId: string,
  { nodes = [], newOutcomes = [] }: QuestFlowChange,
): Promise<ReadonlySet<string>> {
  const cards = newOutcomes.length
    ? await tx.questNode.findMany({
        where: { questId, id: { in: newOutcomes.map((o) => o.nodeId) } },
        select: { conversationId: true },
      })
    : [];
  const ids = new Set(
    [...nodes, ...cards].flatMap((node) => node.conversationId ?? []),
  );
  for (const targetId of [...ids].sort()) {
    await lockRecord(tx, { projectId, model: "Conversation", targetId });
  }
  return ids;
}

/** New outcomes by the conversation of their card, in the order of locking. */
function outcomesByConversation(
  flow: Flow,
  outcomes: readonly QuestOutcomeInput[],
  locked: ReadonlySet<string>,
): Map<string, QuestOutcomeInput[]> {
  const byConversation = new Map<string, QuestOutcomeInput[]>();
  for (const outcome of outcomes) {
    const card = flow.nodes.find((node) => node.id === outcome.nodeId);
    if (!card?.conversationId) {
      throw new BadRequestException(
        `The outcome "${outcome.name}" needs the nodeId of a conversation card of this quest.`,
      );
    }
    // The card was given another conversation before the quest was locked.
    if (!locked.has(card.conversationId)) {
      throw new ConflictException(
        "The card's conversation was changed. Try again.",
      );
    }
    const others = byConversation.get(card.conversationId) ?? [];
    byConversation.set(card.conversationId, [...others, outcome]);
  }
  return new Map(
    [...byConversation].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/**
 * The endings of every conversation the flowchart has a card for, or would
 * have after the change. Refuses one that isn't in this world.
 */
async function endingsUsed(
  tx: Tx,
  projectId: string,
  flow: Flow,
  change: QuestFlowChange,
): Promise<Map<string, Set<string>>> {
  const ids = [
    ...new Set(
      [...flow.nodes, ...(change.nodes ?? [])].flatMap(
        ({ conversationId }) => conversationId ?? [],
      ),
    ),
  ];
  const conversations = await tx.conversation.findMany({
    where: { projectId, id: { in: ids } },
    select: {
      id: true,
      lines: { where: { kind: "ENDING" }, select: { id: true } },
    },
  });
  const endings = new Map(
    conversations.map(({ id, lines }) => [
      id,
      new Set(lines.map((line) => line.id)),
    ]),
  );
  const missing = ids.find((id) => !endings.has(id));
  if (missing !== undefined) {
    throw new BadRequestException(
      `conversationId "${missing}" is not a conversation in this world.`,
    );
  }
  return endings;
}

/** A path as Prisma writes it. */
function pathRow(path: FlowPath) {
  const { points, ...row } = withoutUses(path);
  return {
    ...row,
    points: points?.map(({ x, y }) => ({ x, y })) ?? Prisma.DbNull,
  };
}

/**
 * Writes a flowchart's changes. Paths are deleted or led elsewhere before the
 * cards they led to are deleted, because the database refuses to delete a
 * card that a path leads to, and new cards come before the paths to them.
 */
async function writeFlow(
  tx: Tx,
  owner: { projectId: string; questId: string },
  before: Flow,
  nodes: RowChanges<FlowNode>,
  paths: RowChanges<FlowPath>,
): Promise<void> {
  const { questId } = owner;
  assertIdsUnused(
    "card",
    await tx.questNode.findMany({
      where: { id: { in: nodes.created.map((node) => node.id) } },
      select: { id: true },
    }),
  );
  assertIdsUnused(
    "path",
    await tx.questPath.findMany({
      where: { id: { in: paths.created.map((path) => path.id) } },
      select: { id: true },
    }),
  );

  await tx.questPath.deleteMany({
    where: { questId, id: { in: paths.deletedIds } },
  });
  await tx.questPath.updateMany({
    where: { questId, toNodeId: { in: nodes.deletedIds } },
    data: { toNodeId: null },
  });
  await tx.questNode.deleteMany({
    where: { questId, id: { in: nodes.deletedIds } },
  });

  await tx.questNode.createMany({
    data: nodes.created.map((node) => ({
      ...omit(withoutUses(node), "characterIds"),
      ...owner,
    })),
  });
  for (const node of nodes.updated) {
    const { id, ...data } = omit(withoutUses(node), "characterIds");
    await tx.questNode.update({ where: { id, ...owner }, data });
  }
  const written = [...nodes.created, ...nodes.updated];
  await tx.questNodeCharacter.deleteMany({
    where: {
      projectId: owner.projectId,
      nodeId: { in: nodes.updated.map((node) => node.id) },
    },
  });
  await tx.questNodeCharacter.createMany({
    data: written.flatMap(({ id, characterIds }) =>
      characterIds.map((entityId) => ({
        projectId: owner.projectId,
        nodeId: id,
        entityId,
      })),
    ),
  });

  await tx.questPath.createMany({
    data: paths.created.map((path) => ({ ...pathRow(path), ...owner })),
  });
  for (const path of paths.updated) {
    const { id, ...data } = pathRow(path);
    await tx.questPath.update({ where: { id, ...owner }, data });
  }

  const nodeUses = ({ id, outcomes }: FlowNode) => ({
    id,
    conditions: [],
    outcomes,
  });
  await writeUses(
    tx,
    owner.projectId,
    "nodeId",
    changedUses(before.nodes.map(nodeUses), {
      created: nodes.created.map(nodeUses),
      updated: nodes.updated.map(nodeUses),
    }),
  );
  await writeUses(
    tx,
    owner.projectId,
    "pathId",
    changedUses(before.paths, paths),
  );
}
