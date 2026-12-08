"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { List, Map as MapIcon, Network, Plus } from "lucide-react";
import type { GalaxyEntity, GalaxyPayload, Relationship } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { CreateRelationshipDialog } from "@/components/dialogs/create-relationship-dialog";
import { EditRelationshipDialog } from "@/components/edit-relationship-dialog";
import type { GalaxyEditing } from "@/components/galaxy/detail-card";
import { GalaxyView } from "@/components/galaxy/galaxy-view";
import { LoadFailure } from "@/components/load-failure";
import { RelationshipList } from "@/components/relationships/relationship-list";
import { api, ApiError } from "@/lib/api";
import type { GalaxyView as GalaxyViewName } from "@/lib/galaxy/url-state";
import { entityPath } from "@/lib/references";
import { useRouteParams } from "@/lib/use-route-params";

interface World {
  payload: GalaxyPayload;
  /** The same relationships as the payload's, in the form the dialogs and list take. */
  relationships: Relationship[];
}

type Load =
  | { status: "loading" }
  | { status: "failed"; message: string }
  /** refreshError is set when a reload after a change failed; the last world stays. */
  | { status: "ready"; world: World; refreshError: string | null };

/** The ends a new relationship opens with. */
interface CreateRequest {
  sourceSlug?: string;
  targetSlug?: string;
}

const DELETE_DESCRIPTION =
  "Both entities stay; only the connection between them is removed. You can undo the delete from History.";

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `?view=list` opens the list; the map is the default and isn't written. */
function readView(): GalaxyViewName {
  return new URLSearchParams(window.location.search).get("view") === "list"
    ? "list"
    : "map";
}

function writeView(view: GalaxyViewName) {
  const params = new URLSearchParams(window.location.search);
  if (view === "list") params.set("view", "list");
  else params.delete("view");
  const query = params.toString();
  const { pathname, hash } = window.location;
  window.history.replaceState(
    null,
    "",
    `${pathname}${query ? `?${query}` : ""}${hash}`,
  );
}

/**
 * The workspace's relationships: the galaxy map, where the owner can add,
 * connect, edit, and delete relationships, and the list. The page loads the
 * galaxy payload and the relationship list together and reloads both after
 * every change, so the map and the dialogs always describe the same world.
 */
export default function RelationshipsPage() {
  const { slug } = useRouteParams<{ slug: string }>();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  // Null until the first load, when the address is read.
  const [view, setView] = useState<GalaxyViewName | null>(null);
  const [creating, setCreating] = useState<CreateRequest | null>(null);
  const [editing, setEditing] = useState<Relationship | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Only the newest request may set the world, so a slow earlier load can't
  // replace a newer one. Each reload resolves once the newest load has
  // settled, so a caller that waits for its change to show (the delete
  // confirmation) doesn't finish while a newer load is still in flight.
  const latestRequest = useRef(0);
  const latestReload = useRef<Promise<void>>(Promise.resolve());
  const reload = useCallback((): Promise<void> => {
    const request = ++latestRequest.current;
    const settled = Promise.all([
      api<GalaxyPayload>(`/projects/${slug}/galaxy`),
      api<Relationship[]>(`/projects/${slug}/relationships`),
    ]).then(
      ([payload, relationships]) => {
        if (request !== latestRequest.current) return;
        setLoad({
          status: "ready",
          world: { payload, relationships },
          refreshError: null,
        });
        setView((current) => current ?? readView());
      },
      (error: unknown) => {
        if (request !== latestRequest.current) return;
        const message = failureMessage(error);
        setLoad((current) =>
          current.status === "ready"
            ? { ...current, refreshError: message }
            : { status: "failed", message },
        );
      },
    );
    const untilNewest = settled.then(() =>
      request === latestRequest.current ? undefined : latestReload.current,
    );
    latestReload.current = untilNewest;
    return untilNewest;
  }, [slug]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const retry = () => {
    setLoad((current) =>
      current.status === "failed" ? { status: "loading" } : current,
    );
    void reload();
  };

  const relationships =
    load.status === "ready" ? load.world.relationships : null;
  const galaxyEditing = useMemo<GalaxyEditing>(
    () => ({
      onAdd: (sourceSlug, targetSlug) =>
        setCreating({ sourceSlug, targetSlug }),
      onEdit: (id) =>
        setEditing(relationships?.find((rel) => rel.id === id) ?? null),
      onDelete: setDeletingId,
    }),
    [relationships],
  );

  const entityHref = useCallback(
    (entity: GalaxyEntity) =>
      entityPath(slug, entity.type, entity.itemType?.slug ?? null, entity.slug),
    [slug],
  );

  const showView = (next: GalaxyViewName) => {
    setView(next);
    writeView(next);
  };

  const dialogs = (
    <>
      <CreateRelationshipDialog
        open={creating !== null}
        onOpenChange={(open) => {
          if (!open) setCreating(null);
        }}
        projectSlug={slug}
        onCreated={() => {
          setCreating(null);
          void reload();
        }}
        initialSourceSlug={creating?.sourceSlug}
        initialTargetSlug={creating?.targetSlug}
      />
      <EditRelationshipDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        projectSlug={slug}
        relationship={editing}
        onUpdated={() => void reload()}
        onDeleted={() => void reload()}
      />
      <ConfirmDeleteDialog
        open={deletingId !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingId(null);
        }}
        title="Delete this relationship?"
        description={DELETE_DESCRIPTION}
        confirmLabel="Delete relationship"
        onConfirm={async () => {
          if (deletingId === null) return;
          try {
            await api(`/projects/${slug}/relationships/${deletingId}`, {
              method: "DELETE",
            });
          } catch (error) {
            // Already deleted elsewhere (another tab or an MCP client): show
            // the error and drop the stale connection from the map.
            if (error instanceof ApiError && error.status === 404) {
              await reload();
            }
            throw error;
          }
          // The dialog stays open until the map has the change.
          await reload();
        }}
      />
    </>
  );

  if (load.status === "loading") {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }
  if (load.status === "failed") {
    return (
      <LoadFailure
        message={`The relationships couldn't load. ${load.message}`}
        onRetry={retry}
      />
    );
  }

  const { world, refreshError } = load;
  const newRelationship = (
    <Button className="pointer-coarse:h-11" onClick={() => setCreating({})}>
      <Plus />
      <span className="max-sm:sr-only">New relationship</span>
    </Button>
  );
  const toolbar = (
    <>
      <ViewToggle view={view ?? "map"} onChange={showView} />
      {newRelationship}
    </>
  );
  const refreshFailure = refreshError !== null && (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 border-b px-4 py-2 text-sm text-destructive"
    >
      <span>The relationships couldn&apos;t reload. {refreshError}</span>
      <Button variant="outline" size="sm" onClick={retry}>
        Retry
      </Button>
    </div>
  );

  if (world.payload.entities.length === 0) {
    return (
      <>
        {refreshFailure}
        <PageFrame>
          <EmptyWorld onCreate={() => setCreating({})} />
          {dialogs}
        </PageFrame>
      </>
    );
  }

  const list =
    world.relationships.length === 0 ? (
      <EmptyWorld />
    ) : (
      <RelationshipList
        relationships={world.relationships}
        onEdit={setEditing}
      />
    );

  if (view === "list") {
    return (
      <>
        {refreshFailure}
        <PageFrame toolbar={toolbar}>
          {list}
          {dialogs}
        </PageFrame>
      </>
    );
  }

  // The map fills the area below the project header, without page padding.
  return (
    <div className="flex h-full flex-col">
      {refreshFailure}
      <div className="min-h-0 flex-1">
        <GalaxyView
          payload={world.payload}
          audience="workspace"
          entityHref={entityHref}
          list={
            // Without WebGL the map shows this list in place of its top bar.
            <div className="space-y-4 px-4 pb-4">
              <div className="flex justify-end">{newRelationship}</div>
              {list}
            </div>
          }
          editing={galaxyEditing}
          toolbar={toolbar}
        />
      </div>
      {dialogs}
    </div>
  );
}

function PageFrame({
  toolbar,
  children,
}: {
  toolbar?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1>Relationships</h1>
          <p className="text-sm text-muted-foreground">
            Connections between entities
          </p>
        </div>
        {toolbar && <div className="flex gap-2">{toolbar}</div>}
      </div>
      {children}
    </div>
  );
}

function ViewToggle({
  view,
  onChange,
}: {
  view: GalaxyViewName;
  onChange: (view: GalaxyViewName) => void;
}) {
  return (
    <ToggleGroup
      aria-label="View"
      variant="outline"
      spacing={0}
      className="bg-background"
      value={[view]}
      onValueChange={(value: string[]) => {
        const next = value[0];
        // A pressed item stays pressed; the group never empties.
        if (next === "map" || next === "list") onChange(next);
      }}
    >
      <ToggleGroupItem value="map" className="pointer-coarse:h-11">
        <MapIcon />
        <span className="max-sm:sr-only">Map</span>
      </ToggleGroupItem>
      <ToggleGroupItem value="list" className="pointer-coarse:h-11">
        <List />
        <span className="max-sm:sr-only">List</span>
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/** The empty state; with onCreate it offers New relationship itself. */
function EmptyWorld({ onCreate }: { onCreate?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-16">
      <Network className="mb-4 h-10 w-10 text-muted-foreground" />
      <p className="mb-2 text-lg font-medium">No relationships yet</p>
      <p className="text-sm text-muted-foreground">
        Connect entities to define how they relate to each other
      </p>
      {onCreate && (
        <Button className="mt-6" onClick={onCreate}>
          <Plus className="mr-1 h-4 w-4" />
          New relationship
        </Button>
      )}
    </div>
  );
}
