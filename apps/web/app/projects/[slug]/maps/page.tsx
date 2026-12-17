"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Map as MapIcon, Plus } from "lucide-react";
import type { Entity, MapSummary } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { LoadFailure } from "@/components/load-failure";
import { MapFormDialog } from "@/components/maps/map-form-dialog";
import { MapTileGrid } from "@/components/maps/map-tile-grid";
import { api } from "@/lib/api";
import { useWorldReadOnly } from "@/lib/project-context";
import { useRouteParams } from "@/lib/use-route-params";

type Load =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; maps: MapSummary[]; locations: Entity[] };

/** The world's maps, with a dialog to create one from an uploaded image. */
export default function MapsPage() {
  const { slug } = useRouteParams<{ slug: string }>();
  const router = useRouter();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [creating, setCreating] = useState(0);
  const readOnly = useWorldReadOnly();

  const reload = useCallback(() => {
    Promise.all([
      api<MapSummary[]>(`/projects/${slug}/maps`),
      api<Entity[]>(`/projects/${slug}/entities?type=LOCATION`),
    ]).then(
      ([maps, locations]) => setLoad({ status: "ready", maps, locations }),
      (error: unknown) =>
        setLoad({
          status: "failed",
          message: error instanceof Error ? error.message : String(error),
        }),
    );
  }, [slug]);

  useEffect(() => {
    reload();
  }, [reload]);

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
        message={`The maps couldn't load. ${load.message}`}
        onRetry={() => {
          setLoad({ status: "loading" });
          reload();
        }}
      />
    );
  }

  const newMap = readOnly ? null : (
    <Button onClick={() => setCreating((n) => n + 1)}>
      <Plus />
      New map
    </Button>
  );

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1>Maps</h1>
          <p className="text-sm text-muted-foreground">
            Pin your locations on maps and follow the story across them
          </p>
        </div>
        {newMap}
      </div>

      {load.maps.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-16">
          <MapIcon className="mb-4 size-10 text-muted-foreground" />
          <p className="mb-2 text-lg font-medium">No maps yet</p>
          <p className="mb-6 max-w-md text-center text-sm text-muted-foreground">
            Upload a map of your world, a city, or a dungeon, and pin your
            locations on it to see where events and scenes happen.
          </p>
          {newMap}
        </div>
      ) : (
        <MapTileGrid
          maps={load.maps}
          href={(map) =>
            `/projects/${slug}/maps/${encodeURIComponent(map.slug)}`
          }
        />
      )}

      {creating > 0 && (
        <MapFormDialog
          key={creating}
          open
          onOpenChange={(open) => {
            if (!open) setCreating(0);
          }}
          projectSlug={slug}
          locations={load.locations}
          onSaved={(map) =>
            router.push(
              `/projects/${slug}/maps/${encodeURIComponent(map.slug)}`,
            )
          }
        />
      )}
    </div>
  );
}
