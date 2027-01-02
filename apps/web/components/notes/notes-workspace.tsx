"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type {
  MemberNotesResponse,
  MemberNoteView,
  MyWorldMembership,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { api } from "@/lib/api";
import { noteAudienceLabel } from "@/lib/comments";
import { playedAtTable } from "@/lib/members";
import { cn } from "@/lib/utils";
import { NoteEditor } from "./note-editor";
import { PrivateNotesHidden } from "./private-notes-hidden";
import { formatSessionDate } from "./notes-list-section";

type Filter = "all" | "session" | "mine";

const FILTER_QUERY: Record<Filter, string> = {
  all: "",
  session: "&session=true",
  mine: "&mine=true",
};

/** How many notes the list shows at first, and how many more each time. */
const PAGE = 50;

/** The first `count` notes of the list, or as many as there are. */
async function firstNotes(
  projectSlug: string,
  filter: Filter,
  count: number,
): Promise<MemberNotesResponse> {
  const page = (offset: number) =>
    api<MemberNotesResponse>(
      `/projects/${projectSlug}/notes?limit=${PAGE}&offset=${offset}${FILTER_QUERY[filter]}`,
    );
  const first = await page(0);
  const notes = new Map(first.notes.map((note) => [note.id, note]));
  for (
    let offset = PAGE;
    offset < Math.min(count, first.total);
    offset += PAGE
  ) {
    // A note saved meanwhile moves the others, so one can come twice.
    for (const note of (await page(offset)).notes) notes.set(note.id, note);
  }
  return { ...first, notes: [...notes.values()] };
}

/**
 * The notes page: the notes the viewer can read, and the open note. The
 * address carries the open note (?note=<id>) or a new one (?new=1), so the
 * home page can link straight to either.
 */
export function NotesWorkspace({
  membership,
}: {
  membership: MyWorldMembership;
}) {
  const projectSlug = membership.world.slug;
  const kind = membership.world.kind;
  const isAuthor = membership.role !== "PLAYER";
  const { viewingAs } = membership;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get("note");
  const creating = params.get("new") === "1";

  const [filter, setFilter] = useState<Filter>("all");
  const [count, setCount] = useState(PAGE);
  const [data, setData] = useState<MemberNotesResponse | null>(null);
  const [open, setOpen] = useState<MemberNoteView | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bumped after each change, to read the list again.
  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    let current = true;
    firstNotes(projectSlug, filter, count).then(
      (loaded) => current && setData(loaded),
      () => current && setError("The notes couldn't be loaded."),
    );
    return () => {
      current = false;
    };
  }, [projectSlug, filter, count, version]);

  // The open note is read on its own, so a link to a note outside the
  // current filter still opens it.
  useEffect(() => {
    if (!openId) return;
    let current = true;
    api<MemberNoteView>(`/projects/${projectSlug}/notes/${openId}`).then(
      (note) => current && setOpen(note),
      () => current && setError("That note couldn't be opened."),
    );
    return () => {
      current = false;
    };
  }, [projectSlug, openId]);
  const shown = openId && open?.id === openId ? open : null;

  const show = (query: string) =>
    router.replace(query ? `${pathname}?${query}` : pathname);

  const exportNotes = async () => {
    const body = await api<unknown>(`/projects/${projectSlug}/notes/export`);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${projectSlug}-notes.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto">Notes</h1>
        <Button variant="outline" onClick={() => void exportNotes()}>
          Download my notes
        </Button>
        {data?.canWrite && (
          <Button onClick={() => show("new=1")}>New note</Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="grid gap-6 md:grid-cols-[18rem_1fr]">
        <div className="space-y-3">
          <ToggleGroup
            aria-label="Which notes"
            variant="outline"
            size="sm"
            value={[filter]}
            onValueChange={(value: unknown[]) => {
              const next = value[0];
              if (next === "all" || next === "session" || next === "mine") {
                setFilter(next);
                setCount(PAGE);
              }
            }}
          >
            <ToggleGroupItem value="all">All</ToggleGroupItem>
            {playedAtTable(kind) && (
              <ToggleGroupItem value="session">Sessions</ToggleGroupItem>
            )}
            <ToggleGroupItem value="mine">Mine</ToggleGroupItem>
          </ToggleGroup>
          {data === null ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : data.notes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No notes yet.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {data.notes.map((note) => (
                <li key={note.id}>
                  <button
                    type="button"
                    onClick={() => show(`note=${encodeURIComponent(note.id)}`)}
                    className={cn(
                      "w-full px-3 py-2.5 text-left hover:bg-muted/50",
                      note.id === openId && "bg-muted",
                    )}
                  >
                    <span className="block truncate text-sm font-medium">
                      {note.title}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[
                        note.isSessionNote
                          ? (note.event?.name ?? "Session")
                          : null,
                        note.sessionDate && formatSessionDate(note.sessionDate),
                        note.author.name,
                        noteAudienceLabel(kind, note.audience),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {data && data.total > data.notes.length && (
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => setCount((shown) => shown + PAGE)}
            >
              Show more
            </Button>
          )}
          {viewingAs && filter !== "session" && (
            <PrivateNotesHidden playerName={viewingAs.name} />
          )}
        </div>
        <div className="min-w-0">
          {creating || shown ? (
            <NoteEditor
              // A new note or another note starts a fresh form.
              key={creating ? "new" : `${shown!.id}:${shown!.updatedAt}`}
              projectSlug={projectSlug}
              kind={kind}
              note={creating ? null : shown}
              canWriteParty={data?.canWriteParty ?? false}
              isAuthor={isAuthor}
              previewing={viewingAs !== null}
              onSaved={(saved) => {
                setOpen(saved);
                show(`note=${encodeURIComponent(saved.id)}`);
                reload();
              }}
              onDeleted={() => {
                show("");
                reload();
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              Choose a note, or write a new one. Private notes are yours alone:
              nobody else in the world can read them.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
