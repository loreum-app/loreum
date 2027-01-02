"use client";

import type { MemberNoteSummary, WorldKind } from "@loreum/types";
import { formatSessionDate, NotesListSection } from "./notes-list-section";

function sessionDetail(note: MemberNoteSummary): string {
  const parts = [
    note.event?.name ?? "An event you can't see",
    note.sessionDate ? `played ${formatSessionDate(note.sessionDate)}` : null,
    `by ${note.author.name}`,
  ];
  return parts.filter(Boolean).join(" · ");
}

/** The world's newest session notes, for its home page. */
export function SessionNotesSection({
  projectSlug,
}: {
  projectSlug: string;
  kind: WorldKind;
}) {
  return (
    <NotesListSection
      projectSlug={projectSlug}
      label="Session notes"
      query="session=true"
      empty="Nobody has written a session note yet."
      detail={sessionDetail}
    />
  );
}
