import { z } from "zod";
import { AuditLedgerService } from "../../audit/audit-ledger.service";
import { auditContextFromMcp } from "../../audit/audit.types";
import { McpAuthContext } from "../../oauth/oauth.types";
import { ToolRegistrar, idArg, limitArg } from "../tool-utils";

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
    actor: { type: entry.actorType, label: entry.actorLabel },
    operationId: entry.operationId,
    batch: entry.batch,
    reversible: entry.reversible,
    undoneByEntryId: entry.undoneByEntryId,
    undoOfEntryId: entry.undoOfEntryId,
  };
}

/**
 * The world's change history and undo. Registered for read-write credentials
 * only: history snapshots hold secrets and author notes, which the change
 * history design keeps from read-only credentials.
 */
export function registerHistoryTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  ledger: AuditLedgerService,
) {
  if (!reg.canWrite) return;

  reg.tool(
    "list_history",
    {
      title: "List change history",
      description:
        "Recent changes to this world, newest first, from people in the web app and from AI connections alike: when (at), who (actor), what (operation, record, summary, and the field changes). Filter to one record with targetModel and targetId (e.g. Entity and an entity's id). Entries one action wrote share an operationId (a batch, a rename and the links it rewrote, or an era move); the entry whose id equals its operationId opens the action, and undo_change on it undoes the whole action. batch: true marks the entry that opens a batch. undoneByEntryId is set once an entry has been undone. Page with offset; total counts every matching entry.",
      access: "read",
      input: z.object({
        targetModel: z
          .string()
          .max(50)
          .optional()
          .describe(
            "Only entries for this kind of record: Entity, Relationship, LoreArticle, LoreCategory, TimelineEvent, Era, Plotline, PlotPoint, Work, Chapter, Scene, ItemType, Tag, StyleGuide, EntityFieldSchema, or Project",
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
      });
      return { entries: entries.map(shapeEntry), total };
    },
  );

  reg.tool(
    "undo_change",
    {
      title: "Undo a change",
      description:
        "Undo one entry of the world's history (an id from list_history, or the historyEntryId a batch returns), as the web app's history page does. Undoing a delete restores the record with its links; undoing a create deletes the record; undoing an update puts the earlier values back. Undoing the entry that opens an action (its id equals its operationId, such as a batch) undoes every change in it. The undo is refused when the record changed after the entry (undo the later change first), when it was already undone, or when the entry can't be undone. The undo is itself recorded in history and returned; it can't be undone in turn. Confirm with the user before undoing changes you didn't make in this conversation.",
      access: "write",
      destructive: true,
      // The undo appends history entries and must not join a batch.
      batchable: false,
      input: z.object({ entryId: idArg("history entry (from list_history)") }),
    },
    async ({ entryId }) => {
      const undo = await ledger.undo(
        ctx.projectId,
        entryId,
        auditContextFromMcp(ctx),
      );
      return shapeEntry(await ledger.findById(ctx.projectId, undo.id));
    },
  );
}
