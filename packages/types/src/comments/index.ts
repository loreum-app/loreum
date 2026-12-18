import type { WorldRole } from "../members";

/** The kinds of record a comment can be on. */
export type CommentTargetModel = "Entity" | "LoreArticle" | "TimelineEvent";

/**
 * TABLE: everyone in the world who can read the record ("To the table").
 * AUTHORS: the writer, the owner, and the Authors/GMs ("To the GM only").
 */
export type CommentAudience = "TABLE" | "AUTHORS";

/**
 * Who wrote a comment or note. A person who left the world keeps the credit
 * with a null role; a deleted account has a null userId too.
 */
export interface WorldPerson {
  userId: string | null;
  name: string;
  avatarUrl: string | null;
  /** Their role in the world now; null once they have left it. */
  role: WorldRole | null;
}

/** A record as the viewer may see it, for links and labels. */
export interface RecordLabel {
  model: CommentTargetModel;
  id: string;
  /** The record's name, or an event's or article's title. */
  name: string;
  /** Entities and lore articles; null for timeline events. */
  slug: string | null;
  /** Entities only: CHARACTER, LOCATION, ORGANIZATION, ITEM. */
  entityType: string | null;
}

export interface CommentView {
  id: string;
  author: WorldPerson;
  audience: CommentAudience;
  /** Empty once deleted; a deleted comment is listed only to keep its replies. */
  body: string;
  deleted: boolean;
  resolved: boolean;
  /** ISO dates. */
  createdAt: string;
  editedAt: string | null;
  canEdit: boolean;
  canDelete: boolean;
  canResolve: boolean;
}

export interface CommentThreadView extends CommentView {
  replies: CommentView[];
}

/** GET /projects/:slug/comments?targetModel=&targetId= */
export interface CommentThreadsResponse {
  target: RecordLabel;
  /** Oldest first; replies oldest first under their comment. */
  threads: CommentThreadView[];
  /** Whether the viewer may add a comment here. */
  canComment: boolean;
}

/** GET /projects/:slug/comments/recent */
export interface RecentCommentView extends CommentView {
  target: RecordLabel;
  /** Set for a reply. */
  parentId: string | null;
}

export interface CreateCommentRequest {
  targetModel: CommentTargetModel;
  targetId: string;
  body: string;
  /** Defaults to TABLE. A reply takes its comment's audience. */
  audience?: CommentAudience;
  /** Replies: the top-level comment answered. */
  parentId?: string;
}

export interface UpdateCommentRequest {
  /** The writer only. */
  body?: string;
  /** The writer of the top-level comment, the owner, and Authors/GMs. */
  resolved?: boolean;
}
