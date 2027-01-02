"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { MemberNotesResponse, MemberNoteSummary } from "@loreum/types";
import { api } from "@/lib/api";
import { SignalPanel } from "@/components/signal-panel";

/** How many notes a home page section lists. */
const SECTION_LIMIT = 5;

/** The notes page, opened at one note when `noteId` is given. */
export function notesHref(projectSlug: string, noteId?: string): string {
  const base = `/projects/${projectSlug}/notes`;
  return noteId ? `${base}?note=${encodeURIComponent(noteId)}` : base;
}

/**
 * A home page section that lists a few notes from one notes query, each
 * linking to it on the notes page. The session notes and my notes sections
 * differ only in their query and wording.
 */
export function NotesListSection({
  projectSlug,
  label,
  query,
  empty,
  detail,
  action,
  footer,
}: {
  projectSlug: string;
  label: string;
  /** The query string for GET /projects/:slug/notes. */
  query: string;
  /** What the section says when there are no notes. */
  empty: string;
  /** The line under a note's title. */
  detail: (note: MemberNoteSummary) => string;
  action?: React.ReactNode;
  /** Shown under the list, or under what stands in for it. */
  footer?: React.ReactNode;
}) {
  const [notes, setNotes] = useState<MemberNoteSummary[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    api<MemberNotesResponse>(
      `/projects/${projectSlug}/notes?${query}&limit=${SECTION_LIMIT}`,
    ).then(
      (loaded) => current && setNotes(loaded.notes),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [projectSlug, query]);

  return (
    <SignalPanel
      label={label}
      action={
        <span className="flex items-center gap-3 text-xs">
          {action}
          <Link href={notesHref(projectSlug)} className="underline">
            All notes
          </Link>
        </span>
      }
    >
      {failed ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          The notes couldn&apos;t be loaded.
        </p>
      ) : notes === null ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">Loading...</p>
      ) : notes.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y">
          {notes.map((note) => (
            <li key={note.id} className="px-4 py-3 text-sm">
              <Link
                href={notesHref(projectSlug, note.id)}
                className="font-medium underline decoration-signal/60 underline-offset-[3px]"
              >
                {note.title}
              </Link>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {detail(note)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {footer}
    </SignalPanel>
  );
}

/** A YYYY-MM-DD date as the reader's locale writes it. */
export function formatSessionDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
