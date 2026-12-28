"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { Network, Plus, Users, Workflow } from "lucide-react";
import type { GalaxyEntity, GalaxyPayload, Relationship } from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { CreateRelationshipDialog } from "@/components/dialogs/create-relationship-dialog";
import { EditRelationshipDialog } from "@/components/edit-relationship-dialog";
import type { GalaxyEditing } from "@/components/galaxy/detail-card";
import { GalaxyView } from "@/components/galaxy/galaxy-view";
import {
  GalaxyViewToggle,
  readAddressView,
  subscribeToAddressView,
  writeAddressView,
} from "@/components/galaxy/galaxy-view-toggle";
import { LoadFailure } from "@/components/load-failure";
import { RelationshipList } from "@/components/relationships/relationship-list";
import { api, ApiError } from "@/lib/api";
import { familyTreePath } from "@/lib/family-tree/graph";
import type { GalaxyView as GalaxyViewName } from "@/lib/galaxy/url-state";
import { useLivePage } from "@/lib/live/live-page";
import { entityPath } from "@/lib/references";
import { chartHref } from "@/lib/relationship-chart";
import { useRouteParams } from "@/lib/use-route-params";
import { cn } from "@/lib/utils";
import { useWorldReadOnly } from "@/lib/project-context";

interface World {
  payload: GalaxyPayload;
  /** The same relationships as the payload's, in the form the dialogs and list take. */
  relationships: Relationship[];
}

type Load =
  | { status: "loading" }
  | { status: "failed"; message: string }
  /**
   * alert describes a failure after the world loaded (a reload, or opening a
   * relationship for editing); the last world stays.
   */
  | { status: "ready"; world: World; alert: string | null };

/** The ends a new relationship opens with. */
interface CreateRequest {
  sourceSlug?: string;
  targetSlug?: string;
}

// The server can't see the address; the page reads it after hydrating.
const serverView = (): GalaxyViewName => "map";

const DELETE_DESCRIPTION =
  "Both entities stay; only the connection between them is removed. You can undo the delete from History.";

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The workspace's relationships: the galaxy map, where the owner can add,
 * connect, edit, and delete relationships unless the world is read-only, and
 * the list. The page loads the
 * galaxy payload and the relationship list together and reloads both after
 * every change, so the map and the dialogs always describe the same world.
 */
export default function RelationshipsPage() {
  const { slug } = useRouteParams<{ slug: string }>();
  const readOnly = useWorldReadOnly();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  // The address holds the view, so Back and Forward switch it too.
  const view = useSyncExternalStore(
    subscribeToAddressView,
    readAddressView,
    serverView,
  );
  const [creating, setCreating] = useState<CreateRequest | null>(null);
  const [editing, setEditing] = useState<Relationship | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Only the newest request may set the world, so a slow earlier load can't
  // replace a newer one. Each reload resolves once the newest load has
  // settled, so a caller that waits for its change to show (the delete
  // confirmation) doesn't finish while a newer load is still in flight.
  const latestRequest = useRef(0);
  const latestReload = useRef<Promise<void>>(Promise.resolve());
  const readWorld = useCallback(async (): Promise<World> => {
    const [payload, relationships] = await Promise.all([
      api<GalaxyPayload>(`/projects/${slug}/galaxy`),
      api<Relationship[]>(`/projects/${slug}/relationships`),
    ]);
    return { payload, relationships };
  }, [slug]);
  const reload = useCallback((): Promise<void> => {
    const request = ++latestRequest.current;
    const settled = readWorld().then(
      (world) => {
        if (request !== latestRequest.current) return;
        setLoad({ status: "ready", world, alert: null });
      },
      (error: unknown) => {
        if (request !== latestRequest.current) return;
        const message = failureMessage(error);
        setLoad((current) =>
          current.status === "ready"
            ? {
                ...current,
                alert: `The relationships couldn't reload. ${message}`,
              }
            : { status: "failed", message },
        );
      },
    );
    const untilNewest = settled.then(() =>
      request === latestRequest.current ? undefined : latestReload.current,
    );
    latestReload.current = untilNewest;
    return untilNewest;
  }, [readWorld]);
  useLivePage({
    page: { kind: "Relationships" },
    shown: load.status === "ready" ? load.world : null,
    load: readWorld,
    show: (world) =>
      setLoad((current) =>
        current.status === "ready" ? { ...current, world } : current,
      ),
  });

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
      onEdit: (id) => {
        const listed = relationships?.find((rel) => rel.id === id);
        if (listed) {
          setEditing(listed);
          return;
        }
        // The map and the list are two requests. A write between them (an
        // MCP client or another tab) leaves the map with a relationship the
        // list lacks, so the page loads it for the dialog.
        api<Relationship>(`/projects/${slug}/relationships/${id}`).then(
          setEditing,
          (error: unknown) => {
            // Deleted elsewhere: the reload drops it from the map.
            if (error instanceof ApiError && error.status === 404) {
              void reload();
              return;
            }
            const message = failureMessage(error);
            setLoad((current) =>
              current.status === "ready"
                ? {
                    ...current,
                    alert: `The relationship couldn't open for editing. ${message}`,
                  }
                : current,
            );
          },
        );
      },
      onDelete: setDeletingId,
    }),
    [relationships, slug, reload],
  );

  const entityHref = useCallback(
    (entity: GalaxyEntity) =>
      entityPath(slug, entity.type, entity.itemType?.slug ?? null, entity.slug),
    [slug],
  );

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

  const { world, alert } = load;
  const newRelationship = !readOnly && (
    <Button className="pointer-coarse:h-11" onClick={() => setCreating({})}>
      <Plus />
      <span className="max-sm:sr-only @max-[40rem]:sr-only">
        New relationship
      </span>
    </Button>
  );
  const chartLink = (
    <Link
      href={chartHref(slug)}
      className={cn(
        buttonVariants({ variant: "outline" }),
        "pointer-coarse:h-11",
      )}
    >
      <Workflow />
      <span className="max-sm:sr-only @max-[40rem]:sr-only">Chart</span>
    </Link>
  );
  const toolbar = (
    <>
      <Link
        href={familyTreePath(`/projects/${slug}`)}
        className={cn(
          buttonVariants({ variant: "outline" }),
          "pointer-coarse:h-11",
        )}
      >
        <Users />
        <span className="max-sm:sr-only @max-[40rem]:sr-only">Family tree</span>
      </Link>
      <GalaxyViewToggle view={view} onChange={writeAddressView} />
      {chartLink}
      {newRelationship}
    </>
  );
  const alertBanner = alert !== null && (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 border-b px-4 py-2 text-sm text-destructive"
    >
      <span>{alert}</span>
      <Button variant="outline" size="sm" onClick={retry}>
        Retry
      </Button>
    </div>
  );

  if (world.payload.entities.length === 0) {
    return (
      <>
        {alertBanner}
        <PageFrame>
          <EmptyWorld onCreate={readOnly ? undefined : () => setCreating({})} />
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
        onEdit={readOnly ? undefined : setEditing}
      />
    );

  if (view === "list") {
    return (
      <>
        {alertBanner}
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
      {alertBanner}
      <div className="min-h-0 flex-1">
        <GalaxyView
          payload={world.payload}
          audience="workspace"
          entityHref={entityHref}
          list={
            // Without WebGL the map shows this list in place of its top bar.
            <div className="space-y-4 px-4 pb-4">
              {newRelationship && (
                <div className="flex justify-end">{newRelationship}</div>
              )}
              {list}
            </div>
          }
          editing={readOnly ? undefined : galaxyEditing}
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

/**
 * The empty state; with onCreate it offers New relationship itself. The hint
 * to connect entities shows only when the world accepts writes.
 */
function EmptyWorld({ onCreate }: { onCreate?: () => void }) {
  const readOnly = useWorldReadOnly();
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-16">
      <Network className="mb-4 h-10 w-10 text-muted-foreground" />
      <p className="mb-2 text-lg font-medium">No relationships yet</p>
      {!readOnly && (
        <p className="text-sm text-muted-foreground">
          Connect entities to define how they relate to each other
        </p>
      )}
      {onCreate && (
        <Button className="mt-6" onClick={onCreate}>
          <Plus className="mr-1 h-4 w-4" />
          New relationship
        </Button>
      )}
    </div>
  );
}
