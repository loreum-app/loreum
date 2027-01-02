"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, Trash2, Undo2 } from "lucide-react";
import type {
  EntityListItem,
  MapLayer,
  MapView,
  RecordJourneyRequest,
  TimelineEvent,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { LoadFailure } from "@/components/load-failure";
import { LiveRecordStatus } from "@/components/live/live-record";
import { MapFormDialog } from "@/components/maps/map-form-dialog";
import { MapViewer, type MapEditing } from "@/components/maps/map-viewer";
import { api, apiWithHistoryEntry, ApiError } from "@/lib/api";
import { undoHistoryEntry } from "@/lib/history";
import { useLivePage, useLoadOfRecord } from "@/lib/live/live-page";
import { undoFailureText } from "@/lib/undo-failure";
import { audienceLabel } from "@/lib/members";
import {
  useOffersSecretMapLayers,
  useProject,
  useWorldReadOnly,
} from "@/lib/project-context";
import { entityPath } from "@/lib/references";
import {
  chartCalendar,
  eventPlacement,
  startDateOf,
} from "@/lib/timeline-chart/calendar";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { useRouteParams } from "@/lib/use-route-params";

/** Everything the page shows of the world. */
interface Shown {
  view: MapView;
  entities: EntityListItem[];
  events: TimelineEvent[];
}

type Load =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "failed"; message: string }
  | { status: "ready"; shown: Shown };

const mapOf = (view: MapView) => view.map;

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * One map in the workspace: the map with its story over time, its layers,
 * regions, routes, journeys, and scale, and, while Edit pins is on, placing,
 * moving, and removing pins. Each save is one history entry;
 * Undo (or Ctrl+Z) undoes the latest of this visit's changes through the
 * history.
 */
export default function MapPage() {
  const { slug, mapSlug } = useRouteParams<{ slug: string; mapSlug: string }>();
  const router = useRouter();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [editingPins, setEditingPins] = useState(false);
  const readOnly = useWorldReadOnly();
  const { project } = useProject();
  const offersSecretLayers = useOffersSecretMapLayers();
  const [editingMap, setEditingMap] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const busy = useRef(false);
  const shown = load.status === "ready" ? load.shown : null;
  // After someone else renames the map, the page's address has its old slug.
  const base = `/projects/${slug}/maps/${encodeURIComponent(shown?.view.map.slug ?? mapSlug)}`;
  useBreadcrumbLabel(shown?.view.map.name);

  const read = useLoadOfRecord<MapView>(
    `/projects/${slug}/maps`,
    mapSlug,
    mapOf,
  );
  const readAll = useCallback(async (): Promise<Shown> => {
    const [view, entities, events] = await Promise.all([
      read(),
      api<EntityListItem[]>(`/projects/${slug}/entities`),
      api<TimelineEvent[]>(`/projects/${slug}/timeline`),
    ]);
    return { view, entities, events };
  }, [read, slug]);

  const reload = useCallback(async () => {
    try {
      setLoad({ status: "ready", shown: await readAll() });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setLoad({ status: "missing" });
        return;
      }
      setLoad((current) =>
        current.status === "ready"
          ? current
          : { status: "failed", message: failureMessage(error) },
      );
      setNotice(`The map couldn't load. ${failureMessage(error)}`);
    }
  }, [readAll]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const live = useLivePage<Shown>({
    ...(shown && { record: { model: "Map", id: shown.view.map.id } }),
    shown,
    load: readAll,
    show: (next) => setLoad({ status: "ready", shown: next }),
    showsTexts: false,
  });

  /**
   * Sends one change, remembers its history entry, and reloads the map.
   * Rejects with what went wrong, for a form that shows it.
   */
  const sendChange = useCallback(
    async <T,>(path: string, init: RequestInit): Promise<T> => {
      if (busy.current) {
        throw new Error("Another change is still being saved. Try again.");
      }
      busy.current = true;
      try {
        const { data, historyEntryId } = await apiWithHistoryEntry<T>(
          path,
          init,
        );
        if (historyEntryId) {
          setUndoStack((stack) => [...stack, historyEntryId].slice(-100));
        }
        setNotice(null);
        return data;
      } finally {
        busy.current = false;
        await reload();
      }
    },
    [reload],
  );

  /** Sends a change made on the map itself, with any failure shown above it. */
  const changeMap = useCallback(
    async (
      path: string,
      init: RequestInit,
      failure: string,
    ): Promise<boolean> => {
      if (busy.current) return false;
      try {
        await sendChange(path, init);
        return true;
      } catch (error) {
        setNotice(`${failure} ${failureMessage(error)}`);
        return false;
      }
    },
    [sendChange],
  );

  const undo = useCallback(async () => {
    const entryId = undoStack.at(-1);
    if (!entryId || busy.current) return;
    busy.current = true;
    try {
      const notices = await undoHistoryEntry(slug, entryId);
      setNotice(["Undone.", ...notices].join(" "));
    } catch (error) {
      setNotice(undoFailureText(error, "Couldn't undo that change. "));
    } finally {
      // A refused undo can't succeed later, so it is dropped either way.
      setUndoStack((stack) => stack.slice(0, -1));
      busy.current = false;
      await reload();
    }
  }, [undoStack, slug, reload]);

  useEffect(() => {
    if (readOnly) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable]")) return;
      if ((event.ctrlKey || event.metaKey) && event.key === "z") {
        event.preventDefault();
        confirmNavigation(() => void undo());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readOnly, undo]);

  if (load.status === "loading") {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }
  if (load.status === "missing") {
    return (
      <div className="flex flex-col items-center gap-3 py-24">
        <p className="text-muted-foreground">This map doesn&apos;t exist.</p>
        <Link
          href={`/projects/${slug}/maps`}
          className="text-primary underline"
        >
          All maps
        </Link>
      </div>
    );
  }
  if (load.status === "failed") {
    return (
      <LoadFailure
        message={`The map couldn't load. ${load.message}`}
        onRetry={() => {
          setLoad({ status: "loading" });
          void reload();
        }}
      />
    );
  }

  const { view, entities, events } = load.shown;
  const locations = entities.filter((entity) => entity.type === "LOCATION");
  const calendar = chartCalendar(view.calendar);
  const pinPath = (locationSlug: string) =>
    `${base}/pins/${encodeURIComponent(locationSlug)}`;
  const placeAt =
    (failure: string) =>
    (locationSlug: string, x: number, y: number, layerId?: string | null) =>
      void changeMap(
        pinPath(locationSlug),
        { method: "PUT", body: JSON.stringify({ x, y, layerId }) },
        failure,
      );
  const layerPath = (layerId: string) =>
    `${base}/layers/${encodeURIComponent(layerId)}`;
  const routePath = (routeId: string) =>
    `${base}/routes/${encodeURIComponent(routeId)}`;
  // A read-only world shows the map with nothing to edit.
  const editing: MapEditing | undefined = readOnly
    ? undefined
    : {
        locations,
        onPlace: placeAt("Couldn't place the location."),
        onMove: placeAt("Couldn't move the pin."),
        onLayerPin: (locationSlug, layerId) => {
          const pin = view.pins.find((p) => p.slug === locationSlug);
          if (!pin) return;
          placeAt("Couldn't move the pin to that layer.")(
            locationSlug,
            pin.x,
            pin.y,
            layerId,
          );
        },
        onLayerRoute: (routeId, layerId) =>
          void changeMap(
            routePath(routeId),
            { method: "PATCH", body: JSON.stringify({ layerId }) },
            "Couldn't move the route to that layer.",
          ),
        layers: {
          offersSecret: offersSecretLayers,
          audience: audienceLabel(project.kind),
          onCreate: async (layer) => {
            const layers = await sendChange<MapLayer[]>(`${base}/layers`, {
              method: "POST",
              body: JSON.stringify(layer),
            });
            // The API adds a layer after the others.
            return layers.at(-1)!.id;
          },
          onUpdate: async (layerId, change) => {
            await sendChange(layerPath(layerId), {
              method: "PATCH",
              body: JSON.stringify(change),
            });
          },
          onReorder: async (layerIds) => {
            await sendChange(`${base}/layers/order`, {
              method: "PUT",
              body: JSON.stringify({ layerIds }),
            });
          },
          onDelete: async (layerId) => {
            await sendChange(layerPath(layerId), { method: "DELETE" });
          },
        },
        regions: {
          owners: entities.flatMap(({ id, name, slug: entitySlug, type }) =>
            type === "LOCATION" || type === "ORGANIZATION"
              ? [{ id, name, slug: entitySlug, type }]
              : [],
          ),
          events,
          onSave: async (regions) => {
            await sendChange(`${base}/regions`, {
              method: "PATCH",
              body: JSON.stringify({ regions }),
            });
          },
          onDelete: async (regionId) => {
            await sendChange(
              `${base}/regions/${encodeURIComponent(regionId)}`,
              { method: "DELETE" },
            );
          },
        },
        onRemove: (locationSlug) =>
          void changeMap(
            pinPath(locationSlug),
            { method: "DELETE" },
            "Couldn't remove the pin.",
          ),
        onDrawRoute: (fromSlug, toSlug, waypoints, layerId) =>
          void changeMap(
            `${base}/routes`,
            {
              method: "POST",
              body: JSON.stringify({ fromSlug, toSlug, waypoints, layerId }),
            },
            "Couldn't draw the route.",
          ),
        onReshapeRoute: (routeId, waypoints) =>
          void changeMap(
            routePath(routeId),
            { method: "PATCH", body: JSON.stringify({ waypoints }) },
            "Couldn't change the route.",
          ),
        onRenameRoute: (routeId, name) =>
          void changeMap(
            routePath(routeId),
            { method: "PATCH", body: JSON.stringify({ name }) },
            "Couldn't rename the route.",
          ),
        onDeleteRoute: (routeId) =>
          void changeMap(
            routePath(routeId),
            { method: "DELETE" },
            "Couldn't delete the route.",
          ),
        travelerChoices: entities
          .filter((entity) => entity.type !== "LOCATION")
          .map(({ id, slug: entitySlug, name }) => ({
            id,
            slug: entitySlug,
            name,
          })),
        events: events.flatMap((event) => {
          const placement = eventPlacement(event, calendar);
          return placement
            ? [
                {
                  id: event.id,
                  name: event.name,
                  start: startDateOf(placement),
                },
              ]
            : [];
        }),
        onRecordJourney: (request: RecordJourneyRequest) =>
          changeMap(
            `${base}/journeys`,
            { method: "POST", body: JSON.stringify(request) },
            "Couldn't save the journey.",
          ),
        onSetScale: (distanceAcross, distanceUnit) =>
          void changeMap(
            base,
            {
              method: "PATCH",
              body: JSON.stringify({ distanceAcross, distanceUnit }),
            },
            distanceAcross === null
              ? "Couldn't clear the scale."
              : "Couldn't set the scale.",
          ),
      };

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <h1 className="min-w-0 truncate text-lg">{view.map.name}</h1>
        <div className="flex items-center gap-2">
          {editing && (
            <Button
              variant="ghost"
              size="sm"
              disabled={undoStack.length === 0}
              onClick={() => confirmNavigation(() => void undo())}
            >
              <Undo2 />
              Undo
            </Button>
          )}
          {!readOnly && (
            <>
              <Button
                variant={editingPins ? "default" : "outline"}
                size="sm"
                aria-pressed={editingPins}
                onClick={() => setEditingPins((on) => !on)}
              >
                {editingPins ? "Done" : "Edit pins"}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Edit map"
                onClick={() => setEditingMap((n) => n + 1)}
              >
                <Pencil />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Delete map"
                onClick={() => setDeleting(true)}
              >
                <Trash2 />
              </Button>
            </>
          )}
        </div>
      </header>
      <LiveRecordStatus live={live} className="m-4" />
      {notice && (
        <p
          role="status"
          className="border-b px-4 py-1.5 text-sm text-muted-foreground"
        >
          {notice}
        </p>
      )}
      <div className="min-h-0 flex-1">
        <MapViewer
          view={view}
          editing={editing}
          movingPins={editingPins && !readOnly}
          entityHref={(entitySlug, type) =>
            entityPath(slug, type, null, entitySlug)
          }
          mapHref={(other) =>
            `/projects/${slug}/maps/${encodeURIComponent(other)}`
          }
        />
      </div>
      {editingMap > 0 && (
        <MapFormDialog
          key={editingMap}
          open
          onOpenChange={(open) => {
            if (!open) setEditingMap(0);
          }}
          projectSlug={slug}
          locations={locations}
          map={view.map}
          onSaved={(saved) => {
            if (saved.slug !== view.map.slug) {
              router.replace(
                `/projects/${slug}/maps/${encodeURIComponent(saved.slug)}`,
              );
            } else {
              void reload();
            }
          }}
          onOutdated={async () => {
            const now = await readAll();
            setLoad({ status: "ready", shown: now });
            return now.view.map;
          }}
        />
      )}
      <ConfirmDeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete "${view.map.name}"?`}
        description="The map, its layers, regions, pins, and routes are removed; the locations stay. You can restore it from History."
        confirmLabel="Delete map"
        onConfirm={async () => {
          await api(base, { method: "DELETE" });
          router.push(`/projects/${slug}/maps`);
        }}
      />
    </div>
  );
}
