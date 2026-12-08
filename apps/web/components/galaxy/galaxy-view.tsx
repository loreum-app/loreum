"use client";

import { useSyncExternalStore, type JSX, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { GalaxyEntity, GalaxyPayload } from "@loreum/types";
import type { GalaxyAudience } from "@/lib/galaxy/layout-cache";
import { detectWebGL } from "@/lib/galaxy/webgl";
import type { GalaxyEditing } from "./detail-card";
import { GalaxyFallbackNote } from "./galaxy-fallback-note";
import { MAP_CONTAINER, MapLoading } from "./map-loading";

// The map's interface (panels, timeline, layout, and, through the scene,
// Three.js) loads as one chunk once the page has hydrated and the device can
// draw 3D graphics. The list view and the no-WebGL fallback never fetch it.
const GalaxyStage = dynamic(
  () => import("./galaxy-stage").then((m) => m.GalaxyStage),
  { ssr: false, loading: () => <LoadingMap /> },
);

export interface GalaxyViewProps {
  payload: GalaxyPayload;
  /** Who is looking; the layout is cached per world and audience. */
  audience: GalaxyAudience;
  entityHref: (entity: GalaxyEntity) => string;
  /** The page's relationship list, shown when the map can't be drawn. */
  list: ReactNode;
  /** Workspace only: the page's create, edit, and delete dialogs. */
  editing?: GalaxyEditing;
  /** Page actions shown in the top bar. */
  toolbar?: ReactNode;
  /**
   * Called when the scene has lost its WebGL context for good, before the
   * list replaces the map, so the page can lay the list out itself.
   */
  onMapLost?: () => void;
}

const noSubscription = () => () => {};

/** False while rendering on the server and hydrating, true afterwards. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

function LoadingMap() {
  return (
    <div className={MAP_CONTAINER}>
      <MapLoading />
    </div>
  );
}

/**
 * The relationship galaxy with its panels, top bar, and timeline. It renders
 * on the server as a loading state; in the browser it reads the focus, year,
 * and arrangement from the address and keeps them there as the reader moves
 * around. When the device has no WebGL, or the scene loses its context for
 * good, it shows the page's list with a note instead.
 */
export function GalaxyView(props: GalaxyViewProps): JSX.Element {
  const hydrated = useHydrated();
  if (!hydrated) return <LoadingMap />;
  // Read only after hydration, since the server can't see the device.
  if (!detectWebGL()) {
    return (
      <div className="space-y-4">
        <GalaxyFallbackNote reason="unsupported" />
        {props.list}
      </div>
    );
  }
  return <GalaxyStage {...props} />;
}
