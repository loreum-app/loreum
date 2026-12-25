import { ConflictException, HttpException } from "@nestjs/common";
import { z } from "zod";
import { PLAYER_UNDO_REFUSED } from "../../world-access/player-edits";
import { AuditLedgerService } from "../../audit/audit-ledger.service";
import { auditContextFromMcp } from "../../audit/audit.types";
import { McpAuthContext } from "../../oauth/oauth.types";
import { ToolRegistrar, idArg, limitArg, mcpViewer } from "../tool-utils";
import type { WorldAccessService } from "../../world-access/world-access.service";

type DescribedEntry = Awaited<ReturnType<AuditLedgerService["findById"]>>;

/** A history entry without its raw snapshots, which can be very large. */
function shapeEntry(entry: DescribedEntry) {
  return {
    id: entry.id,
    at: entry.createdAt.toISOString(),
    operation: entry.operation,
    summary: entry.summary,
    record: entry.record,
    targetModel: entry.targetModel,
    targetId: entry.targetId,
    changes: entry.changes,
    actor: {
      type: entry.actorType,
      label: entry.actorLabel,
      person: entry.person?.name ?? null,
    },
    operationId: entry.operationId,
    batch: entry.batch,
    reversible: entry.reversible,
    undoneByEntryId: entry.undoneByEntryId,
    undoOfEntryId: entry.undoOfEntryId,
  };
}

/**
 * The world's change history and undo. Any credential of the world's owner
 * can read its history, as `GET .../history` allows read-only API keys; only
 * read-write credentials can undo, as only they can write.
 */
export function registerHistoryTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  ledger: AuditLedgerService,
  worldAccess: WorldAccessService,
) {
  /** A player sees and undoes only their own entries; see FindOptions. */
  const playerScope = async () =>
    reg.isPlayer
      ? { userId: ctx.userId, visibility: await reg.visibility() }
      : undefined;

  reg.tool(
    "list_history",
    {
      title: "List change history",
      description:
        "Recent changes to this world, newest first, from people in the web app and from AI connections alike: when (at), who (actor), what (operation, record, summary, and the field changes). Filter to one record with targetModel and targetId (e.g. Entity and an entity's id). Entries one action wrote share an operationId (one write tool call, a rename and the links it rewrote, or an era move); the entry whose id equals its operationId opens the action, and undo_change on it undoes the whole action. batch: true marks the entry that opens a write tool call. undoneByEntryId is set once an entry has been undone. Page with offset; total counts every matching entry.",
      access: "read",
      input: z.object({
        targetModel: z
          .string()
          .max(50)
          .optional()
          .describe(
            "Only entries for this kind of record: Entity, Relationship, LoreArticle, LoreCategory, TimelineEvent, Era, Plotline, PlotPoint, PlotStructure, Work, Chapter, Scene, Quest, Conversation, ItemType, Tag, StyleGuide, EntityFieldSchema, or Project",
          ),
        targetId: z
          .string()
          .max(64)
          .optional()
          .describe("Only entries for the record with this id"),
        limit: limitArg(50, 200),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("How many entries to skip (default 0)"),
      }),
    },
    async ({ targetModel, targetId, limit, offset }) => {
      const { entries, total } = await ledger.findByProject(ctx.projectId, {
        targetModel,
        targetId,
        limit: limit ?? 50,
        offset: offset ?? 0,
        player: await playerScope(),
      });
      return { entries: entries.map(shapeEntry), total };
    },
  );

  reg.tool(
    "undo_change",
    {
      title: "Undo a change",
      description:
        "Undo one entry of the world's history (an id from list_history, or the historyEntryId a write tool returns), as the web app's history page does. Undoing a delete restores the record with its links; undoing a create deletes the record; undoing an update puts the earlier values back. A secret section, name, status change, or record that gets earlier words back, or comes back after it was deleted, is shared with nobody until an author shares it again; notices names what is no longer shared, so tell the user. Undoing the entry that opens an action (its id equals its operationId, such as a write tool call) undoes every change in it. The undo is refused when the record changed after the entry (undo the later change first), when it was already undone, or when the entry can't be undone. The undo is itself recorded in history and returned; it can't be undone in turn. The undo of a very large delete can take two minutes; if the connection ends before the answer, look in list_history for undoneByEntryId before trying again. Confirm with the user before undoing changes you didn't make in this conversation.",
      access: "write",
      // A player undoes their own changes to their characters.
      roles: "players",
      destructive: true,
      input: z.object({ entryId: idArg("history entry (from list_history)") }),
    },
    async ({ entryId }) => {
      const player = await playerScope();
      if (player) {
        await ledger.assertPlayerMayUndo(ctx.projectId, entryId, {
          userId: player.userId,
          ownCharacterIds: player.visibility.ownCharacters,
        });
      }
      const undo = await ledger
        .undo(
          await mcpViewer(worldAccess, ctx, "write"),
          entryId,
          auditContextFromMcp(ctx),
        )
        .catch((error: unknown) => {
          // A refusal can name a record the player can't see (a link their
          // rename rewrote); they get the same answer as on REST.
          if (player && error instanceof HttpException) {
            throw new ConflictException(PLAYER_UNDO_REFUSED);
          }
          throw error;
        });
      const entry = await ledger.findById(
        ctx.projectId,
        undo.id,
        await playerScope(),
      );
      return { ...shapeEntry(entry), notices: undo.notices };
    },
  );
}
