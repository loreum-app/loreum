import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  Conversation,
  ConversationLineChange,
  ConversationSummary,
  CreateConversationRequest,
  QuestOutcomeInput,
  UpdateConversationRequest,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import {
  AuditLedgerService,
  type LedgerWriter,
} from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import type { Tx } from "../audit/record-snapshot";
import { generateUniqueSlug } from "../common/utils/slug";
import {
  changedUses,
  factUsesSelect,
  resolveUses,
  storedUses,
  storedUsesSelect,
  usesView,
  withoutUses,
  writeUses,
} from "../story-facts/fact-uses";
import { EntityImageUrls } from "../images/entity-image-urls";
import { PrismaService } from "../prisma/prisma.service";
import {
  applyLineChange,
  inReadingOrder,
  outcomeLines,
  type TreeLine,
} from "./line-rules";
import {
  assertCharacters,
  assertWorldHasQuests,
  entityRef,
  inWorld,
  scopedRefSelect,
} from "./linked-records";
import {
  conversationOutlines,
  speakersOf,
  type ConversationOutline,
} from "./conversation-outlines";
import {
  assertIdsUnused,
  changesRow,
  hasChanges,
  rowChanges,
  type RowChanges,
} from "./row-changes";

const summarySelect = {
  id: true,
  name: true,
  slug: true,
  updatedAt: true,
  nodes: {
    distinct: ["questId"],
    orderBy: [{ quest: { name: "asc" } }, { questId: "asc" }],
    select: { quest: { select: { id: true, name: true, slug: true } } },
  },
} satisfies Prisma.ConversationSelect;

function summary(
  {
    nodes,
    updatedAt,
    ...conversation
  }: Prisma.ConversationGetPayload<{ select: typeof summarySelect }>,
  { speakers, lineCount }: Pick<ConversationOutline, "speakers" | "lineCount">,
): ConversationSummary {
  return {
    ...conversation,
    speakers,
    lineCount,
    quests: nodes.map(({ quest }) => quest),
    updatedAt: updatedAt.toISOString(),
  };
}

/**
 * A world's conversations, which only its authors may read. A conversation
 * owns its lines, so every edit of them is one update of the conversation in
 * the world's history.
 */
@Injectable()
export class ConversationsService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private imageUrls: EntityImageUrls,
  ) {}

  async list(projectId: string): Promise<ConversationSummary[]> {
    const rows = await this.prisma.conversation.findMany({
      where: { projectId },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: summarySelect,
    });
    const outlines = await conversationOutlines(
      this.prisma,
      projectId,
      rows.map((row) => row.id),
    );
    return this.imageUrls.resolve(
      rows.map((row) => summary(row, outlines.get(row.id)!)),
    );
  }

  async findBySlug(projectId: string, slug: string): Promise<Conversation> {
    return this.read(this.prisma, projectId, { slug });
  }

  async create(
    projectId: string,
    request: CreateConversationRequest,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      const { id } = await tx.conversation.create({
        data: {
          projectId,
          name: request.name,
          slug: await generateUniqueSlug(
            tx,
            "conversation",
            request.name,
            projectId,
          ),
          notes: request.notes?.trim() || null,
        },
        select: { id: true },
      });
      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Conversation",
        targetId: id,
      });
      return this.written(tx, ledger, projectId, id);
    });
  }

  /** Changes the name or notes; one that changes neither writes nothing. */
  async update(
    projectId: string,
    slug: string,
    request: UpdateConversationRequest,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      const { id } = await this.idOf(tx, projectId, slug);
      const before = await ledger.capture(
        projectId,
        "Conversation",
        id,
        "update",
      );
      const current = await tx.conversation.findUniqueOrThrow({
        where: { id },
        select: { name: true, notes: true },
      });
      const wanted = {
        ...(request.name !== undefined && { name: request.name }),
        ...(request.notes !== undefined && {
          notes: request.notes?.trim() || null,
        }),
      };
      if (changesRow(current, wanted)) {
        const renamed =
          wanted.name !== undefined && wanted.name !== current.name;
        await tx.conversation.update({
          where: { id },
          data: {
            ...wanted,
            ...(renamed && {
              slug: await generateUniqueSlug(
                tx,
                "conversation",
                wanted.name!,
                projectId,
                id,
              ),
            }),
          },
        });
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: "Conversation",
          targetId: id,
          before,
        });
      }
      return this.written(tx, ledger, projectId, id);
    });
  }

  /** Deletes a conversation with its lines, unless a quest uses it. */
  async delete(projectId: string, slug: string, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      const { id } = await this.idOf(tx, projectId, slug);
      // Locks the conversation: a quest can't start using it after the check.
      const before = await ledger.capture(
        projectId,
        "Conversation",
        id,
        "delete",
      );
      const quests = await tx.quest.findMany({
        where: { projectId, nodes: { some: { conversationId: id } } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { name: true },
      });
      if (quests.length) {
        const names = quests.map(({ name }) => `"${name}"`).join(", ");
        throw new ConflictException(
          `This conversation is used by ${names}. Remove it from ${quests.length === 1 ? "that quest" : "those quests"} first.`,
        );
      }
      await tx.conversation.delete({ where: { id } });
      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Conversation",
        targetId: id,
        before,
      });
      return { historyEntryId: ledger.entryIdFor("Conversation", id) ?? null };
    });
  }

  /**
   * Applies changes to a conversation's lines as one update of the
   * conversation. A change that leaves the lines as they were writes nothing.
   */
  async changeLines(
    projectId: string,
    slug: string,
    change: ConversationLineChange,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      await assertWorldHasQuests(tx, projectId);
      const { id } = await this.idOf(tx, projectId, slug);
      // Locks the conversation, so the lines read next can't change under it.
      const before = await ledger.capture(
        projectId,
        "Conversation",
        id,
        "update",
      );
      const current = await linesOf(tx, id);
      const read = await resolveUses(
        tx,
        ledger,
        projectId,
        { conversationId: id },
        change.lines ?? [],
      );
      const lines = rowChanges(
        current,
        applyLineChange(current, { ...change, lines: change.lines?.map(read) }),
      );
      if (hasChanges(lines)) {
        await assertCharacters(
          tx,
          projectId,
          (change.lines ?? []).map((line) => line.speakerId),
          "speakerId",
          { linked: current.map((line) => line.speakerId) },
        );
        await writeLines(tx, { projectId, conversationId: id }, current, lines);
        await tx.conversation.update({
          where: { id },
          data: { updatedAt: new Date() },
        });
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: "Conversation",
          targetId: id,
          before,
        });
      }
      return this.written(tx, ledger, projectId, id);
    });
  }

  /**
   * Adds outcomes to a conversation as part of a change to a quest that shows
   * it, in that change's transaction. Returns the operation the entry is in,
   * which it opens when none is given.
   */
  async addOutcomes(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    id: string,
    outcomes: readonly QuestOutcomeInput[],
    operationId?: string,
  ): Promise<string | undefined> {
    const before = await ledger.capture(
      projectId,
      "Conversation",
      id,
      "update",
    );
    const current = await linesOf(tx, id);
    const lines = rowChanges(
      current,
      applyLineChange(current, outcomeLines(current, outcomes)),
    );
    await writeLines(tx, { projectId, conversationId: id }, current, lines);
    await tx.conversation.update({
      where: { id },
      data: { updatedAt: new Date() },
    });
    return ledger.record({
      projectId,
      operation: "UPDATE",
      model: "Conversation",
      targetId: id,
      before,
      operationId,
      opensOperation: operationId === undefined,
    });
  }

  private async idOf(db: Tx, projectId: string, slug: string) {
    const conversation = await db.conversation.findUnique({
      where: { projectId_slug: { projectId, slug } },
      select: { id: true },
    });
    if (!conversation) throw new NotFoundException("Conversation not found");
    return conversation;
  }

  private async read(
    db: Tx,
    projectId: string,
    conversation: { slug: string } | { id: string },
  ): Promise<Conversation> {
    const row = await db.conversation.findFirst({
      where: { projectId, ...conversation },
      select: {
        ...summarySelect,
        notes: true,
        lines: {
          select: {
            id: true,
            parentId: true,
            sortOrder: true,
            kind: true,
            text: true,
            direction: true,
            factUses: factUsesSelect,
            goesToId: true,
            difficulty: true,
            outcome: true,
            speaker: { select: scopedRefSelect },
          },
        },
      },
    });
    if (!row) throw new NotFoundException("Conversation not found");
    const { notes, lines: rows, ...rest } = row;
    const lines = inReadingOrder(rows).map((line) => ({
      ...line,
      speaker: inWorld(projectId, line.speaker),
    }));
    return this.imageUrls.resolve(
      {
        ...summary(rest, {
          speakers: speakersOf(lines),
          lineCount: lines.length,
        }),
        notes,
        lines: lines.map(({ factUses, ...line }) => ({
          ...line,
          ...usesView(factUses),
          speaker: entityRef(line.speaker),
        })),
      },
      db,
    );
  }

  private async written(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    id: string,
  ) {
    return {
      conversation: await this.read(tx, projectId, { id }),
      historyEntryId: ledger.entryIdFor("Conversation", id) ?? null,
    };
  }
}

/** A conversation's lines as stored. */
async function linesOf(tx: Tx, conversationId: string): Promise<TreeLine[]> {
  const rows = await tx.conversationLine.findMany({
    where: { conversationId },
    orderBy: { id: "asc" },
    omit: {
      projectId: true,
      conversationId: true,
      onlyIf: true,
      makesTrue: true,
    },
    include: { factUses: storedUsesSelect },
  });
  return rows.map(({ factUses, ...line }) => ({
    ...line,
    ...storedUses(factUses),
  }));
}

/**
 * Writes a conversation's changes. Every remaining line is moved before any
 * line is deleted, because deleting a line also deletes what is under it.
 */
async function writeLines(
  tx: Tx,
  owner: { projectId: string; conversationId: string },
  before: readonly TreeLine[],
  lines: RowChanges<TreeLine>,
): Promise<void> {
  assertIdsUnused(
    "line",
    await tx.conversationLine.findMany({
      where: { id: { in: lines.created.map((line) => line.id) } },
      select: { id: true },
    }),
  );
  // One statement, so new lines may refer to each other in any order.
  await tx.conversationLine.createMany({
    data: lines.created.map((line) => ({ ...withoutUses(line), ...owner })),
  });
  for (const line of lines.updated) {
    const { id, ...data } = withoutUses(line);
    await tx.conversationLine.update({ where: { id, ...owner }, data });
  }
  await tx.conversationLine.deleteMany({
    where: {
      conversationId: owner.conversationId,
      id: { in: lines.deletedIds },
    },
  });
  await writeUses(tx, owner.projectId, "lineId", changedUses(before, lines));
}
