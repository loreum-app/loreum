import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  CommentThreadsResponse,
  CommentThreadView,
  CommentView,
  RecentCommentView,
  RecordLabel,
  WorldPerson,
} from "@loreum/types";
import type { Comment, Prisma } from "../../generated/prisma/client";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { Clock } from "../common/clock";
import { EntitlementsService } from "../billing/entitlements.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  abilitiesOf,
  assertWritable,
  canModerate,
  isAuthorRole,
  type ViewerAbilities,
} from "../members/member-abilities";
import {
  WORLD_ACTIVITY_EVENT,
  type WorldActivity,
} from "../notifications/world-activity";
import { personOf, worldPeople } from "../members/world-people";
import {
  readableRecords,
  recordKey,
  type RecordRef,
} from "../world-access/readable-records";
import { readerUserId, type WorldViewer } from "../world-access/world-viewer";
import type { CreateCommentDto, UpdateCommentDto } from "./dto/comment.dto";

/** How many comments the home page's "Recent comments" shows at most. */
export const RECENT_COMMENTS_MAX = 50;

/** The most comments on one record: its page lists them all. */
const RECORD_COMMENTS_MAX = 1_000;
/** Comments read per page while filling "Recent comments". */
const RECENT_PAGE = 100;
/**
 * The most comments "Recent comments" reads before it stops filling. A
 * player whose newest comments are mostly on records they can't read gets
 * fewer than asked rather than a scan of the whole world's comments.
 */
const RECENT_SCAN_MAX = 1000;

/**
 * Comments on records. Comments are not world data: they stay out of the
 * world's history and the ledger. Who reads one depends on its audience:
 *
 * - TABLE ("To the table"): everyone who can read the record.
 * - AUTHORS ("To the GM only"): the owner and Authors/GMs, the comment's
 *   writer, and the writer of the comment it answers, so a player sees the
 *   GM's answer to their own question.
 *
 * Nothing about a record the viewer can't read is returned: its comments,
 * and its name in "Recent comments", pass through readableRecords.
 */
@Injectable()
export class CommentsService {
  constructor(
    private prisma: PrismaService,
    private entitlements: EntitlementsService,
    private clock: Clock,
    private events: EventEmitter2,
  ) {}

  /** The comments on one record, as threads, oldest first. */
  async threads(
    viewer: WorldViewer,
    ref: RecordRef,
  ): Promise<CommentThreadsResponse> {
    const target = await this.readableTarget(viewer, ref);
    const [rows, abilities] = await Promise.all([
      this.prisma.comment.findMany({
        where: {
          projectId: viewer.project.id,
          targetModel: ref.model,
          targetId: ref.id,
          ...commentsReadableBy(viewer),
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      abilitiesOf(this.prisma, this.entitlements, viewer),
    ]);
    const people = await worldPeople(
      this.prisma,
      viewer.project,
      rows.map((r) => r.authorUserId),
    );

    const replies = new Map<string, Comment[]>();
    for (const row of rows) {
      if (!row.parentId || row.deletedAt) continue;
      replies.set(row.parentId, [...(replies.get(row.parentId) ?? []), row]);
    }
    const threads: CommentThreadView[] = rows
      .filter((row) => !row.parentId)
      // A deleted comment stays only as the head of its replies.
      .filter((row) => !row.deletedAt || replies.has(row.id))
      .map((row) => ({
        ...commentView(row, viewer, abilities, people),
        replies: (replies.get(row.id) ?? []).map((reply) =>
          commentView(reply, viewer, abilities, people),
        ),
      }));
    return { target, threads, canComment: abilities.comment };
  }

  /**
   * The newest comments the viewer can read across the world. Reads pages of
   * comments until it has `limit` on records the viewer can read, or has
   * read RECENT_SCAN_MAX comments.
   */
  async recent(viewer: WorldViewer, limit = 20): Promise<RecentCommentView[]> {
    const take = Math.min(Math.max(limit, 1), RECENT_COMMENTS_MAX);
    const shown: { row: Comment; target: RecordLabel }[] = [];
    let cursor: string | undefined;
    for (let scanned = 0; scanned < RECENT_SCAN_MAX;) {
      const rows = await this.prisma.comment.findMany({
        where: {
          projectId: viewer.project.id,
          deletedAt: null,
          ...commentsReadableBy(viewer),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: RECENT_PAGE,
        ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      });
      scanned += rows.length;
      const targets = await readableRecords(
        this.prisma,
        viewer,
        rows.map(targetRef),
      );
      for (const row of rows) {
        const target = targets.get(recordKey(targetRef(row)));
        if (target && shown.length < take) shown.push({ row, target });
      }
      if (shown.length >= take || rows.length < RECENT_PAGE) break;
      cursor = rows[rows.length - 1]!.id;
    }
    const [people, abilities] = await Promise.all([
      worldPeople(
        this.prisma,
        viewer.project,
        shown.map(({ row }) => row.authorUserId),
      ),
      abilitiesOf(this.prisma, this.entitlements, viewer),
    ]);
    return shown.map(({ row, target }) => ({
      ...commentView(row, viewer, abilities, people),
      target,
      parentId: row.parentId,
    }));
  }

  async create(
    viewer: WorldViewer,
    dto: CreateCommentDto,
  ): Promise<CommentView> {
    const abilities = await abilitiesOf(this.prisma, this.entitlements, viewer);
    assertCanComment(abilities);
    const ref: RecordRef = { model: dto.targetModel, id: dto.targetId };
    await this.readableTarget(viewer, ref);

    let parentId: string | null = null;
    let audience = dto.audience ?? "TABLE";
    if (dto.parentId) {
      const parent = await this.visibleComment(viewer, dto.parentId);
      if (parent.targetModel !== ref.model || parent.targetId !== ref.id) {
        throw new BadRequestException(
          "A reply must be on the same record as the comment it answers.",
        );
      }
      // Threads are one level deep: answering a reply answers its comment.
      const head = parent.parentId
        ? await this.visibleComment(viewer, parent.parentId)
        : parent;
      if (parent.deletedAt || head.deletedAt) {
        throw new BadRequestException("That comment was deleted.");
      }
      parentId = head.id;
      // A reply never reaches more people than the comment it answers.
      audience = head.audience;
    }

    const count = await this.prisma.comment.count({
      where: {
        projectId: viewer.project.id,
        targetModel: ref.model,
        targetId: ref.id,
        deletedAt: null,
      },
    });
    if (count >= RECORD_COMMENTS_MAX) {
      throw new BadRequestException(
        `This record has ${RECORD_COMMENTS_MAX.toLocaleString("en-US")} comments. Delete some before you add more.`,
      );
    }

    const row = await this.prisma.comment.create({
      data: {
        projectId: viewer.project.id,
        authorUserId: viewer.principal.userId,
        authorRole: viewer.role,
        targetModel: ref.model,
        targetId: ref.id,
        parentId,
        audience,
        body: dto.body.trim(),
      },
    });
    this.events.emit(WORLD_ACTIVITY_EVENT, {
      projectId: viewer.project.id,
    } satisfies WorldActivity);
    const people = await worldPeople(this.prisma, viewer.project, [
      row.authorUserId,
    ]);
    return commentView(row, viewer, abilities, people);
  }

  async update(
    viewer: WorldViewer,
    commentId: string,
    dto: UpdateCommentDto,
  ): Promise<CommentView> {
    const comment = await this.visibleComment(viewer, commentId);
    if (comment.deletedAt) throw new NotFoundException(COMMENT_NOT_FOUND);
    const abilities = await abilitiesOf(this.prisma, this.entitlements, viewer);
    assertWritable(abilities);
    const data: Prisma.CommentUpdateInput = {};

    if (dto.body !== undefined) {
      if (!isWriter(viewer, comment)) {
        throw new ForbiddenException("You can edit only your own comments.");
      }
      assertCanComment(abilities);
      data.body = dto.body.trim();
      data.editedAt = this.clock.now();
    }
    if (dto.resolved !== undefined) {
      if (comment.parentId) {
        throw new BadRequestException(
          "Resolve the comment a reply answers, not the reply.",
        );
      }
      if (!canResolve(viewer, abilities, comment)) {
        throw new ForbiddenException(
          "Only the comment's writer and the world's authors can resolve it.",
        );
      }
      data.resolvedAt = dto.resolved
        ? (comment.resolvedAt ?? this.clock.now())
        : null;
    }

    const row = await this.prisma.comment.update({
      where: { id: comment.id },
      data,
    });
    const people = await worldPeople(this.prisma, viewer.project, [
      row.authorUserId,
    ]);
    return commentView(row, viewer, abilities, people);
  }

  /**
   * Deletes a comment: its writer, or the world's admins as moderators. The
   * row stays, without its text, so replies keep their place in the thread.
   */
  async remove(viewer: WorldViewer, commentId: string): Promise<void> {
    const comment = await this.visibleComment(viewer, commentId);
    if (comment.deletedAt) return;
    const abilities = await abilitiesOf(this.prisma, this.entitlements, viewer);
    assertWritable(abilities);
    if (!canDelete(viewer, abilities, comment)) {
      throw new ForbiddenException("You can delete only your own comments.");
    }
    await this.prisma.comment.update({
      where: { id: comment.id },
      data: { deletedAt: this.clock.now(), body: "" },
    });
  }

  /**
   * A record named the way MCP tools name it: an entity or lore article by
   * slug or id, a timeline event by id. 404 when the world has none.
   */
  async findRecord(
    viewer: WorldViewer,
    model: RecordRef["model"],
    slugOrId: string,
  ): Promise<RecordRef> {
    const projectId = viewer.project.id;
    const where = { projectId, OR: [{ id: slugOrId }, { slug: slugOrId }] };
    const found =
      model === "Entity"
        ? await this.findEntity(viewer, slugOrId)
        : model === "LoreArticle"
          ? await this.prisma.loreArticle.findFirst({
              where,
              select: { id: true },
            })
          : await this.prisma.timelineEvent.findFirst({
              where: { projectId, id: slugOrId },
              select: { id: true },
            });
    if (!found) throw new NotFoundException("Record not found");
    return { model, id: found.id };
  }

  /** By id, or by address with the rule that reads follow. */
  private async findEntity(
    viewer: WorldViewer,
    slugOrId: string,
  ): Promise<{ id: string } | null> {
    const projectId = viewer.project.id;
    const byId = await this.prisma.entity.findFirst({
      where: { projectId, id: slugOrId },
      select: { id: true },
    });
    if (byId) return byId;
    const visibility = await viewer.visibility();
    const id = await visibility.resolveEntityAddress(
      this.prisma,
      projectId,
      slugOrId,
    );
    return id === null ? null : { id };
  }

  /** The record, or the same 404 whether it is missing or hidden. */
  private async readableTarget(viewer: WorldViewer, ref: RecordRef) {
    const found = await readableRecords(this.prisma, viewer, [ref]);
    const target = found.get(recordKey(ref));
    if (!target) throw new NotFoundException("Record not found");
    return target;
  }

  /**
   * A comment of this world that the viewer's audience rules let them read,
   * on a record they can read. Every other id, including one of another
   * world, gets the same 404.
   */
  private async visibleComment(
    viewer: WorldViewer,
    commentId: string,
  ): Promise<Comment> {
    const comment = await this.prisma.comment.findFirst({
      where: {
        id: commentId,
        projectId: viewer.project.id,
        ...commentsReadableBy(viewer),
      },
    });
    const ref = comment && targetRef(comment);
    const readable =
      ref &&
      (await readableRecords(this.prisma, viewer, [ref])).has(recordKey(ref));
    if (!comment || !readable) throw new NotFoundException(COMMENT_NOT_FOUND);
    return comment;
  }
}

const COMMENT_NOT_FOUND = "Comment not found";

/**
 * The comments whose audience includes the viewer. A player reads a GM-only
 * comment they wrote, and the answers to one they wrote as a player. The
 * role a comment was written in decides the second rule, so a GM who is
 * later made a player doesn't keep reading the GMs' answers to a question
 * they asked as a GM.
 */
export function commentsReadableBy(
  viewer: WorldViewer,
): Prisma.CommentWhereInput {
  if (isAuthorRole(viewer)) return {};
  // While an author views the world as a player, the player's own comments.
  const me = readerUserId(viewer);
  return {
    OR: [
      { audience: "TABLE" },
      { authorUserId: me },
      { parent: { authorUserId: me, authorRole: "PLAYER" } },
    ],
  };
}

function targetRef(row: Pick<Comment, "targetModel" | "targetId">): RecordRef {
  return { model: row.targetModel as RecordRef["model"], id: row.targetId };
}

/** Viewing the world as a player answers as that player would see it. */
function isWriter(viewer: WorldViewer, comment: Comment): boolean {
  return comment.authorUserId === readerUserId(viewer);
}

function assertCanComment(abilities: ViewerAbilities): void {
  assertWritable(abilities);
  if (!abilities.comment) {
    throw new ForbiddenException(
      "The world's admins have turned off commenting for you.",
    );
  }
}

function canResolve(
  viewer: WorldViewer,
  abilities: ViewerAbilities,
  comment: Comment,
): boolean {
  return (
    abilities.write &&
    !comment.parentId &&
    (isAuthorRole(viewer) || isWriter(viewer, comment))
  );
}

function canDelete(
  viewer: WorldViewer,
  abilities: ViewerAbilities,
  comment: Comment,
): boolean {
  return abilities.write && (isWriter(viewer, comment) || canModerate(viewer));
}

function commentView(
  row: Comment,
  viewer: WorldViewer,
  abilities: ViewerAbilities,
  people: Map<string, WorldPerson>,
): CommentView {
  const deleted = row.deletedAt !== null;
  return {
    id: row.id,
    author: personOf(people, row.authorUserId),
    audience: row.audience,
    body: deleted ? "" : row.body,
    deleted,
    resolved: row.resolvedAt !== null,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    canEdit: !deleted && abilities.comment && isWriter(viewer, row),
    canDelete: !deleted && canDelete(viewer, abilities, row),
    canResolve: !deleted && canResolve(viewer, abilities, row),
  };
}
