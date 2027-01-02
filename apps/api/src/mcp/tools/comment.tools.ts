import { z } from "zod";
import { BadRequestException } from "@nestjs/common";
import type { CommentTargetModel } from "@loreum/types";
import { CommentsService } from "../../comments/comments.service";
import { COMMENT_MAX } from "../../comments/dto/comment.dto";
import { PROSE_MAX } from "../../common/prose-limits";
import { NotesService } from "../../notes/notes.service";
import {
  NOTE_TITLE_MAX,
  NOTES_PAGE_DEFAULT,
  NOTES_PAGE_MAX,
} from "../../notes/dto/member-note.dto";
import { McpAuthContext } from "../../oauth/oauth.types";
import type { WorldAccessService } from "../../world-access/world-access.service";
import { ToolRegistrar, idArg, limitArg, mcpViewer } from "../tool-utils";

const RECORD_KINDS = {
  entity: "Entity",
  lore: "LoreArticle",
  event: "TimelineEvent",
} as const satisfies Record<string, CommentTargetModel>;

const recordArgs = {
  kind: z
    .enum(["entity", "lore", "event"])
    .describe("The kind of record: entity, lore (article), or event"),
  record: z
    .string()
    .min(1)
    .max(200)
    .describe(
      "The entity's or lore article's slug (or id), or the timeline event's id",
    ),
};

const NOTE_AUDIENCE_HELP =
  "PRIVATE: only you; not even the world's owner or GMs can read it. GM: you and the world's authors/GMs. PARTY: everyone in the world. Only the writer edits a note, except a PARTY session note, which anyone who may write party notes edits.";

/**
 * Comments on records and members' notes. Neither is world data, so these
 * tools write outside the world's history and are not part of the batched
 * write tools. Every call acts as the credential's user, with that user's
 * audiences and abilities, through the same services as the REST routes.
 * Players get the write tools too: the services apply their Comment and
 * Party notes switches, as they do over REST.
 */
export function registerCommentTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  deps: {
    comments: CommentsService;
    notes: NotesService;
    worldAccess: WorldAccessService;
  },
) {
  const { comments, notes, worldAccess } = deps;
  const viewer = () => mcpViewer(worldAccess, ctx, "member");

  reg.tool(
    "list_comments",
    {
      title: "List comments",
      description:
        "Comments that members left on a record, as threads with replies, oldest first: who wrote each, its audience (TABLE: everyone who can read the record; AUTHORS: the GM only), and whether it is resolved. Without kind and record, the newest comments across the world, each naming its record.",
      access: "read",
      input: z.object({
        kind: recordArgs.kind.optional(),
        record: recordArgs.record.optional(),
        limit: limitArg(20, 50),
      }),
    },
    async ({ kind, record, limit }) => {
      const v = await viewer();
      if (kind && record) {
        const ref = await comments.findRecord(v, RECORD_KINDS[kind], record);
        return comments.threads(v, ref);
      }
      return { comments: await comments.recent(v, limit ?? 20) };
    },
  );

  reg.tool(
    "add_comment",
    {
      title: "Add a comment",
      description:
        "Comment on a record as the user, or reply to a comment (parentId from list_comments). A reply takes its comment's audience. Comments are kept out of the world's history.",
      access: "write",
      roles: "players",
      input: z.object({
        ...recordArgs,
        body: z.string().min(1).max(COMMENT_MAX).describe("Markdown text"),
        audience: z
          .enum(["TABLE", "AUTHORS"])
          .optional()
          .describe(
            "TABLE (default): everyone who can read the record. AUTHORS: the GM only.",
          ),
        parentId: idArg("comment to reply to").optional(),
      }),
    },
    async ({ kind, record, body, audience, parentId }) => {
      const v = await viewer();
      const ref = await comments.findRecord(v, RECORD_KINDS[kind], record);
      return comments.create(v, {
        targetModel: ref.model,
        targetId: ref.id,
        body,
        audience,
        parentId,
      });
    },
  );

  reg.tool(
    "update_comment",
    {
      title: "Edit or resolve a comment",
      description:
        "Change the text of the user's own comment, or mark a comment resolved (or not). Authors/GMs and the comment's writer can resolve it.",
      access: "write",
      roles: "players",
      idempotent: true,
      input: z.object({
        commentId: idArg("comment"),
        body: z.string().min(1).max(COMMENT_MAX).optional(),
        resolved: z.boolean().optional(),
      }),
    },
    async ({ commentId, body, resolved }) =>
      comments.update(await viewer(), commentId, { body, resolved }),
  );

  reg.tool(
    "delete_comment",
    {
      title: "Delete a comment",
      description:
        "Delete the user's own comment; the world's owner and admin GMs can delete any. Its replies stay. Confirm with the user first.",
      access: "write",
      roles: "players",
      destructive: true,
      idempotent: true,
      input: z.object({ commentId: idArg("comment") }),
    },
    async ({ commentId }) => {
      await comments.remove(await viewer(), commentId);
      return { deleted: commentId };
    },
  );

  reg.tool(
    "list_notes",
    {
      title: "List notes",
      description: `The notes the user can read in this world: their own, the party's, and, for authors/GMs, notes written to the GM. ${NOTE_AUDIENCE_HELP} A session note names the timeline event the session covered. A list leaves out the notes' texts; give noteId to read one note with its text.`,
      access: "read",
      input: z.object({
        audience: z.enum(["PRIVATE", "GM", "PARTY"]).optional(),
        mine: z.boolean().optional().describe("Only notes the user wrote"),
        session: z
          .boolean()
          .optional()
          .describe("true: only session notes; false: only other notes"),
        eventId: idArg("timeline event").optional(),
        noteId: idArg("note to read, with its text").optional(),
        limit: limitArg(NOTES_PAGE_DEFAULT, NOTES_PAGE_MAX),
        offset: z.number().int().min(0).optional(),
      }),
    },
    async ({ noteId, ...query }) => {
      const v = await viewer();
      return noteId
        ? { notes: [await notes.get(v, noteId)] }
        : notes.list(v, query);
    },
  );

  reg.tool(
    "write_note",
    {
      title: "Write a note",
      description: `Create a note as the user, or change one (noteId). ${NOTE_AUDIENCE_HELP} Set timelineEventId to make it a session note. Notes are kept out of the world's history.`,
      access: "write",
      roles: "players",
      input: z.object({
        noteId: idArg("note to change").optional(),
        title: z.string().min(1).max(NOTE_TITLE_MAX).optional(),
        body: z.string().max(PROSE_MAX).optional().describe("Markdown text"),
        audience: z.enum(["PRIVATE", "GM", "PARTY"]).optional(),
        timelineEventId: idArg("timeline event").nullable().optional(),
        sessionDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional()
          .describe("The day the session was played, YYYY-MM-DD"),
        baseUpdatedAt: z
          .string()
          .datetime()
          .optional()
          .describe(
            "When changing a note: its updatedAt as you read it. If someone saved the note since, the change is refused instead of overwriting theirs; read it again with list_notes and its noteId.",
          ),
      }),
    },
    async ({ noteId, title, body, baseUpdatedAt, ...rest }) => {
      const v = await viewer();
      if (noteId) {
        return notes.update(v, noteId, { title, body, baseUpdatedAt, ...rest });
      }
      if (title === undefined) {
        throw new BadRequestException("A new note needs a title.");
      }
      return notes.create(v, { title, body: body ?? "", ...rest });
    },
  );

  reg.tool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Delete one of the user's notes; the world's owner and admin GMs can delete shared notes. Confirm with the user first.",
      access: "write",
      roles: "players",
      destructive: true,
      idempotent: true,
      input: z.object({ noteId: idArg("note") }),
    },
    async ({ noteId }) => {
      await notes.remove(await viewer(), noteId);
      return { deleted: noteId };
    },
  );
}
