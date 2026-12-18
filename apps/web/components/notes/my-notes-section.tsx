"use client";

import Link from "next/link";
import type { MemberNoteView, WorldKind } from "@loreum/types";
import { noteAudienceLabel } from "@/lib/comments";
import { NotesListSection, notesHref } from "./notes-list-section";

/** The viewer's own notes other than session notes, for the home page. */
export function MyNotesSection({
  projectSlug,
  kind,
}: {
  projectSlug: string;
  kind: WorldKind;
}) {
  return (
    <NotesListSection
      projectSlug={projectSlug}
      label="My notes"
      query="mine=true&session=false"
      empty="You haven't written any notes yet."
      detail={(note: MemberNoteView) => noteAudienceLabel(kind, note.audience)}
      action={
        <Link href={`${notesHref(projectSlug)}?new=1`} className="underline">
          New note
        </Link>
      }
    />
  );
}
