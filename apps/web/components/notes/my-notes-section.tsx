"use client";

import Link from "next/link";
import type { MemberNoteSummary, WorldKind } from "@loreum/types";
import { noteAudienceLabel } from "@/lib/comments";
import { PrivateNotesHidden } from "./private-notes-hidden";
import { NotesListSection, notesHref } from "./notes-list-section";

/** The viewer's own notes other than session notes, for the home page. */
export function MyNotesSection({
  projectSlug,
  kind,
  previewedPlayer,
}: {
  projectSlug: string;
  kind: WorldKind;
  /** The player's name while an author views the world as them, or null. */
  previewedPlayer: string | null;
}) {
  return (
    <NotesListSection
      projectSlug={projectSlug}
      label="My notes"
      query="mine=true&session=false"
      empty={
        previewedPlayer === null
          ? "You haven't written any notes yet."
          : "No notes shared with the party or the GM."
      }
      footer={
        previewedPlayer !== null && (
          <PrivateNotesHidden
            playerName={previewedPlayer}
            className="border-t px-4 py-3"
          />
        )
      }
      detail={(note: MemberNoteSummary) =>
        noteAudienceLabel(kind, note.audience)
      }
      action={
        <Link href={`${notesHref(projectSlug)}?new=1`} className="underline">
          New note
        </Link>
      }
    />
  );
}
