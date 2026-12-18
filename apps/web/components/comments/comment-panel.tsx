"use client";

import { useEffect, useState } from "react";
import type {
  CommentAudience,
  CommentTargetModel,
  CommentThreadsResponse,
  CommentThreadView,
  CommentView,
  CreateCommentRequest,
  UpdateCommentRequest,
  WorldKind,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { api, ApiError } from "@/lib/api";
import { commentAudienceLabel } from "@/lib/comments";
import { roleLabel } from "@/lib/members";
import { cn } from "@/lib/utils";
import { CommentMarkdown, type CommentPlace } from "./comment-markdown";

const AUDIENCES: CommentAudience[] = ["TABLE", "AUTHORS"];

/**
 * The comments on one record, for members of its world: threads with
 * replies, and a box to add one "To the table" or "To the GM only". The API
 * decides who reads each comment and what the viewer may do with it; this
 * shows its answer. Renders nothing when the viewer can't read the record's
 * comments, such as a signed-in visitor who isn't a member.
 */
export function CommentPanel({
  projectSlug,
  kind,
  targetModel,
  targetId,
  place,
}: {
  projectSlug: string;
  kind: WorldKind;
  targetModel: CommentTargetModel;
  targetId: string;
  place: CommentPlace;
}) {
  const [data, setData] = useState<CommentThreadsResponse | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const path = `/projects/${projectSlug}/comments`;
  // Bumped after each change, to read the threads again.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ targetModel, targetId });
    api<CommentThreadsResponse>(`${path}?${query}`).then(
      (loaded) => current && setData(loaded),
      (err) => {
        if (!current) return;
        if (err instanceof ApiError && err.status === 404) setUnavailable(true);
        else setError("The comments couldn't be loaded.");
      },
    );
    return () => {
      current = false;
    };
  }, [path, targetModel, targetId, version]);

  /** Runs a change, then reloads the threads; shows the API's refusal. */
  const run = async (change: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    try {
      await change();
      setVersion((v) => v + 1);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
      return false;
    }
  };

  const post = (body: CreateCommentRequest) =>
    run(() => api(path, { method: "POST", body: JSON.stringify(body) }));
  const patch = (id: string, body: UpdateCommentRequest) =>
    run(() =>
      api(`${path}/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    );
  const remove = (id: string) =>
    run(() => api(`${path}/${id}`, { method: "DELETE" }));

  if (unavailable) return null;
  if (!data) {
    return error ? (
      <p className="text-sm text-muted-foreground">{error}</p>
    ) : (
      <p className="text-sm text-muted-foreground">Loading comments...</p>
    );
  }

  const actions = { kind, projectSlug, place, patch, remove };
  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {data.threads.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="space-y-4">
          {data.threads.map((thread) => (
            <Thread
              key={thread.id}
              thread={thread}
              canReply={data.canComment && !thread.deleted}
              onReply={(body) =>
                post({ targetModel, targetId, body, parentId: thread.id })
              }
              {...actions}
            />
          ))}
        </ul>
      )}
      {data.canComment ? (
        <Composer
          projectSlug={projectSlug}
          kind={kind}
          submitLabel="Comment"
          withAudience
          onSubmit={(body, audience) =>
            post({ targetModel, targetId, body, audience })
          }
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          You can read the comments here, but you can&apos;t add one in this
          world right now.
        </p>
      )}
    </div>
  );
}

interface CommentActions {
  kind: WorldKind;
  projectSlug: string;
  place: CommentPlace;
  patch: (id: string, body: UpdateCommentRequest) => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
}

function Thread({
  thread,
  canReply,
  onReply,
  ...actions
}: CommentActions & {
  thread: CommentThreadView;
  canReply: boolean;
  onReply: (body: string) => Promise<boolean>;
}) {
  const [replying, setReplying] = useState(false);
  return (
    <li
      className={cn(
        "rounded-lg border p-3",
        thread.audience === "AUTHORS" && "border-l-2 border-l-signal",
        thread.resolved && "opacity-70",
      )}
    >
      <Comment comment={thread} {...actions} />
      {thread.replies.length > 0 && (
        <ul className="mt-3 space-y-3 border-l pl-4">
          {thread.replies.map((reply) => (
            <li key={reply.id}>
              <Comment comment={reply} {...actions} />
            </li>
          ))}
        </ul>
      )}
      {canReply &&
        (replying ? (
          <div className="mt-3 pl-4">
            <Composer
              projectSlug={actions.projectSlug}
              kind={actions.kind}
              submitLabel="Reply"
              autoFocus
              onCancel={() => setReplying(false)}
              onSubmit={async (body) => {
                const saved = await onReply(body);
                if (saved) setReplying(false);
                return saved;
              }}
            />
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="mt-2"
            onClick={() => setReplying(true)}
          >
            Reply
          </Button>
        ))}
    </li>
  );
}

function Comment({
  comment,
  kind,
  projectSlug,
  place,
  patch,
  remove,
}: CommentActions & { comment: CommentView }) {
  const [editing, setEditing] = useState(false);
  const { author } = comment;

  if (comment.deleted) {
    return (
      <p className="text-sm italic text-muted-foreground">
        This comment was deleted.
      </p>
    );
  }
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
        <span className="font-medium">{author.name}</span>
        <span className="text-xs text-muted-foreground">
          {author.role
            ? roleLabel(kind, author.role)
            : author.userId
              ? "Left the world"
              : ""}
        </span>
        <time
          className="text-xs text-muted-foreground"
          dateTime={comment.createdAt}
        >
          {new Date(comment.createdAt).toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
          {comment.editedAt && " · edited"}
        </time>
        {comment.audience === "AUTHORS" && (
          <span className="rounded bg-signal/10 px-1.5 py-0.5 text-xs text-signal">
            {commentAudienceLabel(kind, "AUTHORS")}
          </span>
        )}
        {comment.resolved && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            Resolved
          </span>
        )}
      </div>
      {editing ? (
        <div className="mt-2">
          <Composer
            projectSlug={projectSlug}
            kind={kind}
            initial={comment.body}
            submitLabel="Save"
            autoFocus
            onCancel={() => setEditing(false)}
            onSubmit={async (body) => {
              const saved = await patch(comment.id, { body });
              if (saved) setEditing(false);
              return saved;
            }}
          />
        </div>
      ) : (
        <div className="mt-1">
          <CommentMarkdown projectSlug={projectSlug} place={place}>
            {comment.body}
          </CommentMarkdown>
        </div>
      )}
      {!editing &&
        (comment.canEdit || comment.canResolve || comment.canDelete) && (
          <div className="mt-1 flex flex-wrap gap-1">
            {comment.canEdit && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setEditing(true)}
              >
                Edit
              </Button>
            )}
            {comment.canResolve && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  void patch(comment.id, { resolved: !comment.resolved })
                }
              >
                {comment.resolved ? "Reopen" : "Resolve"}
              </Button>
            )}
            {comment.canDelete && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void remove(comment.id)}
              >
                Delete
              </Button>
            )}
          </div>
        )}
    </div>
  );
}

function Composer({
  projectSlug,
  kind,
  initial = "",
  submitLabel,
  withAudience = false,
  autoFocus,
  onSubmit,
  onCancel,
}: {
  projectSlug: string;
  kind: WorldKind;
  initial?: string;
  submitLabel: string;
  withAudience?: boolean;
  autoFocus?: boolean;
  onSubmit: (body: string, audience: CommentAudience) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [body, setBody] = useState(initial);
  const [audience, setAudience] = useState<CommentAudience>("TABLE");
  const [saving, setSaving] = useState(false);
  // Remounts the editor to clear it after a comment is posted.
  const [generation, setGeneration] = useState(0);

  const submit = async () => {
    setSaving(true);
    const saved = await onSubmit(body.trim(), audience);
    setSaving(false);
    if (saved && !initial) {
      setBody("");
      setGeneration((g) => g + 1);
    }
  };

  return (
    <div className="space-y-2">
      <ReferenceTextarea
        key={generation}
        projectSlug={projectSlug}
        value={body}
        onValueChange={setBody}
        rows={2}
        autoFocus={autoFocus}
        aria-label={submitLabel === "Reply" ? "Reply" : "Comment"}
        placeholder="Write a comment. Type [[ to link a record."
      />
      <div className="flex flex-wrap items-center gap-2">
        {withAudience && (
          <ToggleGroup
            aria-label="Who reads this comment"
            variant="outline"
            size="sm"
            value={[audience]}
            onValueChange={(value: unknown[]) => {
              const next = value[0];
              if (next === "TABLE" || next === "AUTHORS") setAudience(next);
            }}
          >
            {AUDIENCES.map((a) => (
              <ToggleGroupItem key={a} value={a}>
                {commentAudienceLabel(kind, a)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        <div className="ml-auto flex gap-2">
          {onCancel && (
            <Button variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button
            size="sm"
            disabled={saving || body.trim() === ""}
            onClick={() => void submit()}
          >
            {submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
