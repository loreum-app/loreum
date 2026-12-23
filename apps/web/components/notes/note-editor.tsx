"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type {
  AddNoteToWorldRequest,
  CreateMemberNoteRequest,
  MemberNoteView,
  NoteAudience,
  TimelineEvent,
  UpdateMemberNoteRequest,
  WorldKind,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { CommentMarkdown } from "@/components/comments/comment-markdown";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { noteAudienceLabel, recordHref } from "@/lib/comments";
import { playedAtTable, roleLabel } from "@/lib/members";
import { formatSessionDate } from "./notes-list-section";

const AUDIENCES: NoteAudience[] = ["PRIVATE", "GM", "PARTY"];

type EventOption = Pick<TimelineEvent, "id" | "name">;

/**
 * One note: a form for a new note or one the viewer may edit, otherwise the
 * note as text. Authors/GMs can add a session note to the world from here.
 */
export function NoteEditor({
  projectSlug,
  kind,
  note,
  canWriteParty,
  isAuthor,
  previewing = false,
  onSaved,
  onDeleted,
}: {
  projectSlug: string;
  kind: WorldKind;
  /** Null for a new note. */
  note: MemberNoteView | null;
  canWriteParty: boolean;
  /** The owner or an Author/GM, who can add session notes to the world. */
  isAuthor: boolean;
  /** An author is viewing the world as a player, who `note` then answers for. */
  previewing?: boolean;
  onSaved: (note: MemberNoteView) => void;
  onDeleted: (noteId: string) => void;
}) {
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const [audience, setAudience] = useState<NoteAudience>(
    note?.audience ?? "PRIVATE",
  );
  const [eventId, setEventId] = useState<string | null>(
    note?.event?.id ?? null,
  );
  const [sessionDate, setSessionDate] = useState(note?.sessionDate ?? "");
  const [events, setEvents] = useState<EventOption[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editable = note === null || note.canEdit;
  const { user } = useAuth();
  // Only the writer changes who reads a note. The previewed player isn't the
  // signed-in user, but a player may delete only the notes they wrote.
  const isWriter =
    note === null ||
    (previewing ? note.canDelete : note.author.userId === user?.id);
  // The writer and the world's authors change a note's session; others who
  // may edit a party session note change its text only.
  const canEditSession = isWriter || isAuthor;
  // A note about an event the viewer can't read keeps it: they can't see it
  // to change it, and the API refuses to clear it for them.
  const eventHidden = note !== null && note.isSessionNote && !note.event;
  // A note keeps its session when the world stops being a tabletop game.
  const showSession = playedAtTable(kind) || note?.isSessionNote === true;
  const initialEventId = note?.event?.id ?? null;
  const initialSessionDate = note?.sessionDate ?? "";

  useEffect(() => {
    if (!editable) return;
    let current = true;
    api<EventOption[]>(`/projects/${projectSlug}/timeline`).then(
      (loaded) => current && setEvents(loaded),
      // Without the event list, the note keeps the event it has.
      () => current && setEvents(null),
    );
    return () => {
      current = false;
    };
  }, [projectSlug, editable]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // The session goes with the save only when the viewer changed it, so
      // saving the text never clears an event the viewer didn't touch.
      const fields = {
        title,
        body,
        ...(eventId !== initialEventId && { timelineEventId: eventId }),
        ...(sessionDate !== initialSessionDate && {
          sessionDate: sessionDate || null,
        }),
      };
      const saved = note
        ? await api<MemberNoteView>(
            `/projects/${projectSlug}/notes/${note.id}`,
            {
              method: "PATCH",
              body: JSON.stringify({
                ...fields,
                ...(audience !== note.audience && { audience }),
                baseUpdatedAt: note.updatedAt,
              } satisfies UpdateMemberNoteRequest),
            },
          )
        : await api<MemberNoteView>(`/projects/${projectSlug}/notes`, {
            method: "POST",
            body: JSON.stringify({
              ...fields,
              audience,
            } satisfies CreateMemberNoteRequest),
          });
      onSaved(saved);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? "Someone else saved this note after you opened it. Copy your changes, reopen the note, and add them again."
          : err instanceof Error
            ? err.message
            : "The note couldn't be saved.",
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!note) return;
    setError(null);
    try {
      await api(`/projects/${projectSlug}/notes/${note.id}`, {
        method: "DELETE",
      });
      onDeleted(note.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "The note couldn't be deleted.",
      );
    }
  };

  const addToWorld = async (to: AddNoteToWorldRequest["to"]) => {
    if (!note) return;
    setError(null);
    try {
      onSaved(
        await api<MemberNoteView>(
          `/projects/${projectSlug}/notes/${note.id}/add-to-world`,
          { method: "POST", body: JSON.stringify({ to }) },
        ),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "The note couldn't be added.",
      );
    }
  };

  const byline = note && (
    <p className="text-xs text-muted-foreground">
      Written by {note.author.name}
      {note.author.role
        ? ` (${roleLabel(kind, note.author.role)})`
        : note.author.userId
          ? " (no longer in the world)"
          : ""}
      {note.lastEditedBy && `, last changed by ${note.lastEditedBy.name}`} ·{" "}
      {noteAudienceLabel(kind, note.audience)}
    </p>
  );

  const addedToWorld = note?.isAddedToWorld && !note.addedToWorld && (
    <p className="text-sm">Added to the world.</p>
  );
  const addedToWorldLink = note?.addedToWorld && (
    <p className="text-sm">
      Added to the world as{" "}
      <Link
        className="underline decoration-signal/60 underline-offset-[3px]"
        href={recordHref(projectSlug, note.addedToWorld)}
      >
        {note.addedToWorld.name}
      </Link>
      .
    </p>
  );

  const addActions = note?.canAddToWorld && isAuthor && (
    <div className="rounded-lg border border-l-2 border-l-signal bg-signal/5 p-3 text-sm">
      <p>
        Add this session note to the world. The copy is saved in the
        world&apos;s history, like any edit.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => void addToWorld("event")}
        >
          Add to {note.event?.name ?? "the event"}&apos;s description
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void addToWorld("lore")}
        >
          Add as a lore article
        </Button>
      </div>
    </div>
  );

  const deleteButton = note?.canDelete && (
    <Button type="button" variant="ghost" onClick={() => void remove()}>
      Delete
    </Button>
  );

  // The world's admins delete shared notes they can't edit, so a note shown
  // as text keeps its Delete button.
  if (!editable && note) {
    return (
      <article className="space-y-3">
        <h2 className="text-lg">{note.title}</h2>
        {byline}
        {note.isSessionNote && (
          <p className="text-sm text-muted-foreground">
            Session: {note.event?.name ?? "an event you can't see"}
            {note.sessionDate &&
              `, played ${formatSessionDate(note.sessionDate)}`}
          </p>
        )}
        <CommentMarkdown projectSlug={projectSlug} place="workspace">
          {note.body}
        </CommentMarkdown>
        {addedToWorld}
        {addedToWorldLink}
        {addActions}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {deleteButton && <div>{deleteButton}</div>}
      </article>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {byline}
      <div className="space-y-1.5">
        <Label htmlFor="note-title">Title</Label>
        <Input
          id="note-title"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Who reads it</Label>
          <Select
            items={Object.fromEntries(
              AUDIENCES.map((a) => [a, noteAudienceLabel(kind, a)]),
            )}
            value={audience}
            disabled={!isWriter}
            onValueChange={(v) => v && setAudience(v as NoteAudience)}
          >
            <SelectTrigger aria-label="Who reads it">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AUDIENCES.map((a) => (
                <SelectItem
                  key={a}
                  value={a}
                  disabled={a === "PARTY" && !canWriteParty}
                >
                  {noteAudienceLabel(kind, a)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {showSession && (
          <>
            <div className="space-y-1.5">
              <Label>Session about</Label>
              {events && canEditSession && !eventHidden ? (
                <Select
                  items={Object.fromEntries(events.map((e) => [e.id, e.name]))}
                  value={eventId}
                  onValueChange={(v) => setEventId(v ?? null)}
                >
                  <SelectTrigger aria-label="Session about">
                    <SelectValue placeholder="Not a session note" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={null}>Not a session note</SelectItem>
                    {events.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="py-2 text-sm text-muted-foreground">
                  {note?.event?.name ??
                    (eventHidden
                      ? "An event you can't see"
                      : "Not a session note")}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="note-session-date">Played on</Label>
              <Input
                id="note-session-date"
                type="date"
                value={sessionDate}
                disabled={!canEditSession}
                onChange={(e) => setSessionDate(e.target.value)}
              />
            </div>
          </>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="note-body">Note</Label>
        <ReferenceTextarea
          id="note-body"
          projectSlug={projectSlug}
          value={body}
          onValueChange={setBody}
          rows={10}
          placeholder="Type [[ to link a record."
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={saving || title.trim() === ""}>
          {note ? "Save" : "Add note"}
        </Button>
        {deleteButton}
      </div>
      {addedToWorld}
      {addedToWorldLink}
      {addActions}
    </form>
  );
}
