"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Tags, Users } from "lucide-react";
import type { FamilyTreePayload, Relationship } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  CreateRelationshipDialog,
  type RelativeRequest,
} from "@/components/dialogs/create-relationship-dialog";
import { EditRelationshipDialog } from "@/components/edit-relationship-dialog";
import { FamilyTreeView } from "@/components/family-tree/family-tree-view";
import { LabelMeaningsDialog } from "@/components/family-tree/label-meanings-dialog";
import type { FamilyEditing } from "@/components/family-tree/person-panel";
import { StartFamily } from "@/components/family-tree/start-family";
import { LoadFailure } from "@/components/load-failure";
import { api, ApiError, apiWithHistoryEntry } from "@/lib/api";
import { loadPerson, undoEntries } from "@/lib/family-tree/api";
import { isFamilyTie } from "@/lib/family-tree/graph";
import { countOf } from "@/lib/family-tree/words";
import { useLivePage } from "@/lib/live/live-page";
import { useWorldReadOnly } from "@/lib/project-context";
import { entityPath } from "@/lib/references";
import { undoFailureText } from "@/lib/undo-failure";
import { useRouteParams } from "@/lib/use-route-params";

type Load =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; payload: FamilyTreePayload };

/** The latest change, to undo from the page. */
interface Change {
  text: string;
  entryIds: string[];
}

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What adding a relative did, from the relationship as it was saved. */
function addedText(saved: Relationship): string {
  const { sourceEntity: source, targetEntity: target } = saved;
  return isFamilyTie({
    ...saved,
    sourceType: source.type,
    targetType: target.type,
  })
    ? `Added ${source.name} to the family of ${target.name}.`
    : `Added a relationship between ${source.name} and ${target.name}. It isn't in the family tree, because it isn't set to mean family.`;
}

/**
 * The families of a world. Authors add relatives from it through the
 * relationship dialog, and undo the latest change.
 */
export default function FamilyTreePage() {
  const { slug } = useRouteParams<{ slug: string }>();
  const readOnly = useWorldReadOnly();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [alert, setAlert] = useState<string | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [adding, setAdding] = useState<RelativeRequest | null>(null);
  const [editing, setEditing] = useState<Relationship | null>(null);
  const [labelsOpen, setLabelsOpen] = useState(false);

  // Only the newest request may set the tree.
  const latest = useRef(0);
  const readTree = useCallback(
    () => api<FamilyTreePayload>(`/projects/${slug}/family-tree`),
    [slug],
  );
  const reload = useCallback(async () => {
    const request = ++latest.current;
    try {
      const payload = await readTree();
      if (request !== latest.current) return;
      setLoad({ status: "ready", payload });
      setAlert(null);
    } catch (error) {
      if (request !== latest.current) return;
      const message = failureMessage(error);
      setLoad((current) =>
        current.status === "ready" ? current : { status: "failed", message },
      );
      setAlert(`The family tree couldn't reload. ${message}`);
    }
  }, [readTree]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useLivePage({
    page: { kind: "Relationships" },
    shown: load.status === "ready" ? load.payload : null,
    load: readTree,
    show: (payload) => setLoad({ status: "ready", payload }),
  });

  const findPerson = useCallback(
    (person: string) => loadPerson(`/projects/${slug}`, person),
    [slug],
  );

  const familyEditing = useMemo<FamilyEditing>(
    () => ({
      onAdd: setAdding,
      onEdit: (id) => {
        api<Relationship>(`/projects/${slug}/relationships/${id}`).then(
          setEditing,
          (error: unknown) => {
            // Deleted elsewhere: the reload takes it out of the tree.
            if (error instanceof ApiError && error.status === 404) {
              void reload();
              return;
            }
            setAlert(
              `The relationship couldn't open. ${failureMessage(error)}`,
            );
          },
        );
      },
      onRemove: (id, relative, person) => {
        apiWithHistoryEntry(`/projects/${slug}/relationships/${id}`, {
          method: "DELETE",
        }).then(
          ({ historyEntryId }) => {
            setChange({
              text: `Removed the relationship between ${person.name} and ${relative.name}.`,
              entryIds: historyEntryId === null ? [] : [historyEntryId],
            });
            void reload();
          },
          (error: unknown) => {
            // Deleted elsewhere: the reload takes it out of the tree.
            if (error instanceof ApiError && error.status === 404) {
              void reload();
              return;
            }
            setAlert(
              `${relative.name} couldn't be removed. ${failureMessage(error)}`,
            );
          },
        );
      },
    }),
    [slug, reload],
  );

  const undo = async () => {
    if (!change || undoing) return;
    setUndoing(true);
    try {
      await undoEntries(slug, change.entryIds);
      setChange(null);
      await reload();
    } catch (error) {
      await reload();
      setAlert(undoFailureText(error, "The change couldn't be undone. "));
    } finally {
      setUndoing(false);
    }
  };

  if (load.status === "loading") {
    return (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    );
  }
  if (load.status === "failed") {
    return (
      <LoadFailure
        message={`The family tree couldn't load. ${load.message}`}
        onRetry={() => {
          setLoad({ status: "loading" });
          void reload();
        }}
      />
    );
  }

  const { payload } = load;
  const unsettled = payload.unsettledLabels ?? 0;
  return (
    <>
      <FamilyTreeView
        payload={payload}
        findPerson={findPerson}
        pathname={`/projects/${slug}/relationships/family`}
        personHref={(person) =>
          entityPath(slug, "CHARACTER", null, person.slug)
        }
        editing={readOnly ? undefined : familyEditing}
        toolbar={
          !readOnly && (
            <Button
              variant="outline"
              className="pointer-coarse:h-11"
              onClick={() => setLabelsOpen(true)}
            >
              <Tags />
              <span className="max-sm:sr-only">Your own labels</span>{" "}
              {unsettled > 0 && (
                <span className="text-muted-foreground">
                  {unsettled}{" "}
                  <span className="sr-only">left out of the tree</span>
                </span>
              )}
            </Button>
          )
        }
        notice={
          <>
            {alert !== null && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 border-b px-4 py-2 text-sm text-destructive"
              >
                <span>{alert}</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void reload()}
                >
                  Reload
                </Button>
              </div>
            )}
            <div role="status">
              {change !== null && (
                <div className="flex items-center justify-between gap-3 border-b px-4 py-2 text-sm">
                  <span>{change.text}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="pointer-coarse:h-11"
                    disabled={undoing}
                    onClick={() => void undo()}
                  >
                    {undoing ? "Undoing..." : "Undo"}
                  </Button>
                </div>
              )}
            </div>
          </>
        }
        empty={
          <div className="flex flex-col items-center px-4 py-24 text-center">
            <Users className="mb-4 size-10 text-muted-foreground" />
            <p className="mb-2 text-lg font-medium">No families yet</p>
            <p className="max-w-md text-sm text-muted-foreground">
              {readOnly
                ? "The tree shows characters who are related as parents, children, partners, or siblings."
                : "Choose a character, then add their parents, partners, and children."}
            </p>
            {!readOnly && (
              <div className="mt-6 flex w-full justify-center">
                <StartFamily projectSlug={slug} />
              </div>
            )}
            {!readOnly && unsettled > 0 && (
              <>
                <p className="mt-4 max-w-md text-sm text-muted-foreground">
                  {countOf(unsettled, "label")} between characters{" "}
                  {unsettled === 1 ? "is" : "are"} left out, because Loreum
                  doesn&apos;t know whether{" "}
                  {unsettled === 1 ? "it means" : "they mean"} family.
                </p>
                <Button
                  variant="outline"
                  className="mt-4 pointer-coarse:h-11"
                  onClick={() => setLabelsOpen(true)}
                >
                  Say what {unsettled === 1 ? "it means" : "they mean"}
                </Button>
              </>
            )}
          </div>
        }
      />
      <CreateRelationshipDialog
        open={adding !== null}
        onOpenChange={(open) => {
          if (!open) setAdding(null);
        }}
        projectSlug={slug}
        relative={adding ?? undefined}
        onCreated={(relationship, historyEntryId) => {
          setAdding(null);
          setChange(
            historyEntryId === null
              ? null
              : {
                  text: addedText(relationship),
                  entryIds: [historyEntryId],
                },
          );
          void reload();
        }}
      />
      <EditRelationshipDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        projectSlug={slug}
        relationship={editing}
        // The offer to undo is for a change made before this one.
        onUpdated={() => {
          setChange(null);
          void reload();
        }}
        onDeleted={() => {
          setChange(null);
          void reload();
        }}
      />
      <LabelMeaningsDialog
        open={labelsOpen}
        onOpenChange={setLabelsOpen}
        projectSlug={slug}
        onSaved={(entryIds) => {
          setChange({
            text: "Changed what your labels mean in the family tree.",
            entryIds,
          });
          void reload();
        }}
      />
    </>
  );
}
