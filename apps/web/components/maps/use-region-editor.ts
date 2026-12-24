"use client";

import { useState } from "react";
import {
  MAP_REGION_COLORS,
  MIN_REGION_POINTS,
  type MapPoint,
  type MapRegion,
  type MapRegionInput,
  type MapView,
} from "@loreum/types";
import {
  cornersBetween,
  pixelDistance,
  snapPoint,
} from "@/lib/maps/region-geometry";
import {
  grabCorner,
  moveCorners,
  NEW_REGION_ID,
  regionInput,
  removeCorner,
  shapeAt,
  type CornerTarget,
  type RegionHandle,
} from "@/lib/maps/region-shapes";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";

/** How the pointer placed a point. */
export interface PointerPlacing {
  /** Alt was held: the point stays where it is instead of joining a border. */
  free: boolean;
  /** Image pixels per screen pixel, so reach is the same at every zoom. */
  imagePixels: number;
}

/** How near the pointer joins a neighbor or closes a region, in screen pixels. */
const CORNER_REACH = 16;
const BORDER_REACH = 12;
const CLOSING_REACH = 18;

/** A region with changes: as it was stored when they began, and as it is now. */
interface RegionDraft {
  /** Null for a region that isn't saved yet. */
  stored: MapRegion | null;
  region: MapRegion;
}

interface EditorState {
  selectedId: string | null;
  drafts: ReadonlyMap<string, RegionDraft>;
  /** The corners of a region being drawn; null while none is. */
  drawing: MapPoint[] | null;
  /** The corners being dragged. */
  grabbed: CornerTarget[];
  /** Where the dragged corner joined a neighbor. */
  joinedAt: MapPoint | null;
}

const IDLE: EditorState = {
  selectedId: null,
  drafts: new Map(),
  drawing: null,
  grabbed: [],
  joinedAt: null,
};

/** The map's regions with the changes in progress in place. */
function regionsWith(
  stored: readonly MapRegion[],
  drafts: EditorState["drafts"],
): MapRegion[] {
  const known = new Set(stored.map(({ id }) => id));
  return [
    ...stored.map((region) => drafts.get(region.id)?.region ?? region),
    ...[...drafts.values()]
      .map(({ region }) => region)
      .filter(({ id }) => !known.has(id)),
  ];
}

/** Keeps a draft of every region that `next` changed. */
function withRegions(
  state: EditorState,
  stored: readonly MapRegion[],
  next: readonly MapRegion[],
): EditorState {
  const current = new Map(
    regionsWith(stored, state.drafts).map((region) => [region.id, region]),
  );
  const drafts = new Map(state.drafts);
  for (const region of next) {
    const before = current.get(region.id);
    if (before === region) continue;
    drafts.set(region.id, {
      stored: drafts.has(region.id)
        ? drafts.get(region.id)!.stored
        : (before ?? null),
      region,
    });
  }
  return { ...state, drafts };
}

/**
 * The region selected on a map and the changes being made to it. Changes are
 * held here, together with those a shared border makes to its neighbors, until
 * `save` sends them all at once or `close` drops them.
 */
export function useRegionEditor({
  regions: stored,
  layers,
  map: size,
}: Pick<MapView, "regions" | "layers" | "map">) {
  const [state, setState] = useState<EditorState>(IDLE);
  const [snapping, setSnapping] = useState(true);
  const [linked, setLinked] = useState(true);

  const regions = regionsWith(stored, state.drafts);
  const selected = regions.find(({ id }) => id === state.selectedId) ?? null;
  // Regions with changes that someone else deleted meanwhile. The selected one
  // is saved as a new region, and its neighbors are left out of the save.
  const latest = new Map(stored.map((region) => [region.id, region]));
  const deleted = [...state.drafts.values()].flatMap((draft) =>
    draft.stored && !latest.has(draft.region.id) ? [draft.region] : [],
  );
  const changes = [...state.drafts.values()].flatMap((draft) => {
    const { region } = draft;
    const isDeleted = deleted.includes(region);
    if (isDeleted && region.id !== state.selectedId) return [];
    const input = regionInput(
      isDeleted ? null : draft.stored,
      region,
      latest.get(region.id),
    );
    return input ? [{ region, input }] : [];
  });
  // Regions whose borders were changed both here and elsewhere. The next save
  // replaces the other change.
  const changedElsewhere = changes.flatMap(({ region, input }) => {
    const before = state.drafts.get(region.id)?.stored;
    const now = latest.get(region.id);
    return input.shapes &&
      before &&
      now &&
      before.shapesVersion !== now.shapesVersion
      ? [region]
      : [];
  });
  const dirty = changes.length > 0;
  const close = () => setState(IDLE);
  const leave = useUnsavedChangesGuard(
    dirty || (state.drawing?.length ?? 0) > 0,
    close,
  );

  /** The borders at `at` that a point can join, without the regions named. */
  const borders = (
    from: readonly MapRegion[],
    at: number,
    except: ReadonlySet<string> = new Set(),
  ) =>
    from.flatMap((region) => {
      const points = except.has(region.id) ? [] : shapeAt(region, at)?.points;
      return points?.length ? [points] : [];
    });
  const join = (
    point: MapPoint,
    shapes: readonly (readonly MapPoint[])[],
    { free, imagePixels }: PointerPlacing,
  ) =>
    free || !snapping
      ? null
      : snapPoint(
          point,
          shapes,
          {
            corner: CORNER_REACH * imagePixels,
            border: BORDER_REACH * imagePixels,
          },
          size,
        );

  return {
    /** The map image's size, for geometry. */
    size,
    regions,
    selected,
    /** The regions a save changes, the selected one included. */
    changedIds: new Set(changes.map(({ region }) => region.id)),
    /** Neighbors that change along with the selected region. */
    neighbors: changes
      .map(({ region }) => region)
      .filter(({ id }) => id !== state.selectedId),
    /** The regions with changes here that are no longer on the map. */
    deleted,
    /** The regions whose borders someone changed since they were edited here. */
    changedElsewhere,
    dirty,
    isNew: state.selectedId === NEW_REGION_ID,
    drawing: state.drawing,
    joinedAt: state.joinedAt,
    snapping,
    setSnapping,
    linked,
    setLinked,
    /** Runs its callback, after asking when there are unsaved changes. */
    leave,
    /** Drops every change and closes the region. */
    close,
    /** Selects a region without asking; see `leave`. */
    select: (id: string | null) => setState({ ...IDLE, selectedId: id }),

    /** Replaces regions with changed ones, such as after moving a start. */
    change: (next: readonly MapRegion[]) =>
      setState((current) => withRegions(current, stored, next)),

    grab: (handle: RegionHandle) =>
      setState((current) => {
        if (current.selectedId === null) return current;
        const { regions: next, targets } = grabCorner(
          regionsWith(stored, current.drafts),
          current.selectedId,
          handle,
          linked,
          size,
        );
        return { ...withRegions(current, stored, next), grabbed: targets };
      }),
    /** Moves the grabbed corners. `visible` are the regions to join. */
    drag: (
      point: MapPoint,
      placing: PointerPlacing,
      at: number,
      visible: (region: MapRegion) => boolean,
    ) =>
      setState((current) => {
        if (current.grabbed.length === 0) return current;
        const all = regionsWith(stored, current.drafts);
        const moving = new Set(
          current.grabbed.map((target) => target.regionId),
        );
        const joinedAt = join(
          point,
          borders(all.filter(visible), at, moving),
          placing,
        );
        return {
          ...withRegions(
            current,
            stored,
            moveCorners(all, current.grabbed, joinedAt ?? point),
          ),
          joinedAt,
        };
      }),
    drop: () =>
      setState((current) => ({ ...current, grabbed: [], joinedAt: null })),
    removeCorner: (handle: RegionHandle) =>
      setState((current) =>
        current.selectedId === null
          ? current
          : withRegions(
              current,
              stored,
              removeCorner(
                regionsWith(stored, current.drafts),
                current.selectedId,
                handle,
                linked,
                size,
              ),
            ),
      ),

    startDrawing: () => setState({ ...IDLE, drawing: [] }),
    takeBackCorner: () =>
      setState((current) => ({
        ...current,
        drawing: current.drawing?.slice(0, -1) ?? null,
      })),
    /** Where a point would join a border while drawing, or null. */
    joining: (
      point: MapPoint,
      placing: PointerPlacing,
      at: number,
      visible: (region: MapRegion) => boolean,
    ) => join(point, borders(regions.filter(visible), at), placing),
    /**
     * Adds a corner to the region being drawn, with a neighbor's corners in
     * between when both points are on its border. Returns whether the point
     * closes the region instead.
     */
    addCorner: (
      point: MapPoint,
      placing: PointerPlacing,
      at: number,
      visible: (region: MapRegion) => boolean,
    ): boolean => {
      const drawn = state.drawing;
      if (!drawn) return false;
      const [first] = drawn;
      if (
        first &&
        drawn.length >= MIN_REGION_POINTS &&
        pixelDistance(point, first, size) < CLOSING_REACH * placing.imagePixels
      ) {
        return true;
      }
      const shapes = borders(regions.filter(visible), at);
      const joined = join(point, shapes, placing);
      const last = drawn.at(-1);
      const corner = joined ?? point;
      if (last && last.x === corner.x && last.y === corner.y) return false;
      const between =
        joined && last ? cornersBetween(last, joined, shapes, size) : [];
      setState((current) => ({
        ...current,
        drawing: [...drawn, ...between, corner],
      }));
      return false;
    },
    /** Closes the region being drawn and opens it, not saved yet. */
    finishDrawing: (
      layerId: string | null,
      at: number,
      visible: (region: MapRegion) => boolean,
    ) => {
      const drawn = state.drawing;
      if (!drawn || drawn.length < MIN_REGION_POINTS) return;
      const closing = snapping
        ? cornersBetween(
            drawn.at(-1)!,
            drawn[0]!,
            borders(regions.filter(visible), at),
            size,
          )
        : [];
      const region: MapRegion = {
        id: NEW_REGION_ID,
        name: "New region",
        color: MAP_REGION_COLORS[stored.length % MAP_REGION_COLORS.length]!,
        layerId,
        entity: null,
        shapes: [
          {
            id: `${NEW_REGION_ID}-shape`,
            points: [...drawn, ...closing],
            start: null,
            at: null,
          },
        ],
      };
      setState({
        ...IDLE,
        selectedId: region.id,
        drafts: new Map([[region.id, { stored: null, region }]]),
      });
    },

    /**
     * Sends every change in one save and closes the region. The selected
     * region goes first, so an error names it before its neighbors.
     */
    save: async (send: (regions: MapRegionInput[]) => Promise<void>) => {
      const isSelected = ({ region }: (typeof changes)[number]) =>
        region.id === state.selectedId;
      await send(
        [
          ...changes.filter(isSelected),
          ...changes.filter((change) => !isSelected(change)),
        ].map(({ input }) =>
          // A layer deleted since it was chosen left its contents on the base
          // map, so the region goes there too.
          input.layerId && !layers.some(({ id }) => id === input.layerId)
            ? { ...input, layerId: null }
            : input,
        ),
      );
      close();
    },
  };
}

export type RegionEditor = ReturnType<typeof useRegionEditor>;
