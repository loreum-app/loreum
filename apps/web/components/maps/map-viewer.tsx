"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Footprints,
  MapPin as MapPinIcon,
  Route,
  Ruler,
  Trash2,
  X,
} from "lucide-react";
import { distanceAcrossFor } from "@loreum/references";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Combobox } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import type {
  EntityType,
  MapPlace,
  MapPoint,
  MapRoute,
  MapView,
  RecordJourneyRequest,
} from "@loreum/types";
import {
  buildMapModel,
  distanceLabel,
  eventInFocus,
  eventsNear,
  groupMovers,
  groupsAt,
  inFocus,
  journeyLine,
  journeysUnderWay,
  mapLength,
  onTheWayAt,
  onTheWayGroups,
  pathLegs,
  placeOf,
  routeLine,
  scenesNear,
  shownRoutes,
  storyAt,
  type Focus,
  type MapModel,
} from "@/lib/maps/model";
import { useMapDisplay, type MapDisplay } from "@/lib/maps/display";
import { shapeAt } from "@/lib/maps/region-shapes";
import { rangeForShapes } from "@/lib/maps/region-starts";
import { formatMapTime } from "@/lib/maps/time";
import { sliderTime } from "@/lib/story-steps";
import { MapCanvas, type RouteDraft, type Tracing } from "./map-canvas";
import {
  JourneyForm,
  type JourneyEventChoice,
  type JourneyTravelerChoice,
} from "./journey-form";
import { LayerSelect } from "./layer-select";
import { LayersPanel, type LayerEditing } from "./layers-panel";
import type { CanvasRegions } from "./map-region-layer";
import { MapTimeBar } from "./map-time-bar";
import {
  DrawingHint,
  RegionDetails,
  RegionPanel,
  RegionTools,
  type RegionEditing,
} from "./region-panel";
import { useMapLayers } from "./use-map-layers";
import { useRegionEditor } from "./use-region-editor";

/** Colors of followed travelers' paths, in the order they are followed. */
const PATH_COLORS = [
  "#f59e0b",
  "#3b82f6",
  "#10b981",
  "#ec4899",
  "#8b5cf6",
  "#ef4444",
];

export interface MapEditing {
  /** Every location of the world, so unplaced ones can be pinned. */
  locations: MapPlace[];
  /** Puts a location on a layer; null is the base map. */
  onPlace: (slug: string, x: number, y: number, layerId: string | null) => void;
  onMove: (slug: string, x: number, y: number) => void;
  onRemove: (slug: string) => void;
  /** Waypoints run from the fromSlug pin. */
  onDrawRoute: (
    fromSlug: string,
    toSlug: string,
    waypoints: MapPoint[],
    layerId: string | null,
  ) => void;
  /** Move a pin or a route to another layer. */
  onLayerPin: (slug: string, layerId: string | null) => void;
  onLayerRoute: (routeId: string, layerId: string | null) => void;
  layers: LayerEditing;
  regions: RegionEditing;
  /** Waypoints run from the route's fromEntityId pin. */
  onReshapeRoute: (routeId: string, waypoints: MapPoint[]) => void;
  onRenameRoute: (routeId: string, name: string) => void;
  onDeleteRoute: (routeId: string) => void;
  /** Entities that can travel on a journey. */
  travelerChoices: JourneyTravelerChoice[];
  /** Timeline events a journey can arrive at. */
  events: JourneyEventChoice[];
  /** Saves a journey; resolves to whether it was saved. */
  onRecordJourney: (request: RecordJourneyRequest) => Promise<boolean>;
  /** Sets the map's scale, or clears it with nulls. */
  onSetScale: (distanceAcross: number | null, unit: string | null) => void;
}

/** A tool that takes the map's clicks. */
type Tool =
  | { kind: "journey"; tracing: Tracing | null }
  | { kind: "measure"; points: MapPoint[] }
  | { kind: "scale"; points: MapPoint[] };

export interface MapViewerProps {
  view: MapView;
  /** Address of an entity's page, or null where entities have no page. */
  entityHref: (slug: string, type: EntityType) => string | null;
  /** Address of another map. */
  mapHref: (mapSlug: string) => string;
  /** Present in the workspace when the world can be edited. */
  editing?: MapEditing;
  /** True while Edit pins is on: pins can be placed, dragged, and removed. */
  movingPins?: boolean;
}

/**
 * A map with its story over time: the canvas, a side panel with what
 * happens near the chosen time and who is where, and the time bar. Moving
 * the time recomputes positions from the view; it makes no requests.
 */
export function MapViewer({
  view,
  entityHref,
  mapHref,
  editing,
  movingPins = false,
}: MapViewerProps) {
  const layers = useMapLayers(view);
  const model = useMemo(
    () => buildMapModel(layers.shown.view, layers.shown.hiddenJourneys),
    [layers.shown],
  );
  // A journey can leave from and arrive at places on hidden layers, which
  // still have their pins.
  const fullModel = useMemo(() => buildMapModel(view), [view]);
  const editor = useRegionEditor(view);
  const region = editor.selected;
  const [chosenAt, setAt] = useState(model.openingAt);
  const [chosenPinId, setSelectedPinId] = useState<string | null>(null);
  const [chosenFollowed, setFollowed] = useState<string[]>([]);
  const [chosenFocus, setFocus] = useState<string[]>([]);
  const [display, setDisplay] = useMapDisplay(view.map.id);
  const [showDead, setShowDead] = useState(false);
  const [chosenPlacing, setPlacing] = useState<MapPlace | null>(null);
  const [chosenRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [chosenDrawing, setDrawing] = useState<RouteDraft | null>(null);
  const [chosenTool, setTool] = useState<Tool | null>(null);

  // A reload after an edit or an undo can change the range, so the time is
  // kept inside it.
  const range =
    editing && region
      ? rangeForShapes(model.range, region.shapes, model.steps.small)
      : model.range;
  const at = range
    ? Math.min(range.end, Math.max(range.start, chosenAt))
    : chosenAt;
  // A reload after an edit can remove a followed traveler or the selected
  // pin, and placing ends with editing.
  const followed = chosenFollowed.filter((id) => model.travelersById.has(id));
  const focusIds = chosenFocus.filter((id) => model.travelersById.has(id));
  // With nobody chosen, the map shows everyone.
  const focus: Focus = focusIds.length > 0 ? new Set(focusIds) : null;
  const shown = shownRoutes(
    model,
    { roads: display.routes, journeys: display.journeys },
    focus,
  );
  const selectedPinId =
    chosenPinId && model.pinsById.has(chosenPinId) ? chosenPinId : null;
  const placing = editing && movingPins ? chosenPlacing : null;
  const drawing = editing ? chosenDrawing : null;
  // Measuring works without editing; the other tools end with editing, and
  // measuring needs a scale.
  const tool =
    chosenTool?.kind === "measure"
      ? view.map.distanceAcross !== null
        ? chosenTool
        : null
      : editing
        ? chosenTool
        : null;
  // A route the reader hid is no longer selected.
  const selectedRoute =
    shown.routes.find((route) => route.id === chosenRouteId) ?? null;

  // Selecting a pin or a route closes the region, after asking when it has
  // unsaved changes.
  const selectPin = (id: string | null) => {
    if (!id) return setSelectedPinId(null);
    editor.leave(() => {
      editor.close();
      setSelectedPinId(id);
      setSelectedRouteId(null);
    });
  };
  const selectRoute = (id: string | null) => {
    if (!id) return setSelectedRouteId(null);
    editor.leave(() => {
      editor.close();
      setSelectedRouteId(id);
      setSelectedPinId(null);
    });
  };
  const selectRegion = (id: string | null) => {
    if (id === (region?.id ?? null)) return;
    editor.leave(() => {
      editor.select(id);
      if (!id) return;
      setSelectedPinId(null);
      setSelectedRouteId(null);
    });
  };

  // While measuring or setting the scale, Escape stops and Backspace takes
  // back the last point.
  useEffect(() => {
    if (!tool || tool.kind === "journey") return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, [contenteditable]")
      ) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setTool(null);
      } else if (event.key === "Backspace") {
        event.preventDefault();
        setTool({ ...tool, points: tool.points.slice(0, -1) });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool]);

  // While a route is being drawn, Escape stops drawing and Backspace takes
  // back the last waypoint.
  useEffect(() => {
    if (!drawing) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, [contenteditable]")
      ) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDrawing(null);
      } else if (event.key === "Backspace") {
        event.preventDefault();
        setDrawing((draft) =>
          draft && draft.waypoints.length > 0
            ? { ...draft, waypoints: draft.waypoints.slice(0, -1) }
            : draft,
        );
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawing]);

  const tolerance = model.steps.small;
  const groups = inFocus(groupsAt(model, at, showDead), focus);
  const onTheWay = inFocus(onTheWayGroups(model, at, showDead), focus);
  const movers = display.journeys
    ? groupMovers(
        onTheWayAt(model, at, showDead).filter(
          (mover) => !focus || focus.has(mover.traveler.id),
        ),
      )
    : [];
  const underWay = journeysUnderWay(model, at).filter((journey) =>
    eventInFocus(journey, focus),
  );
  const finishRegion = () =>
    editor.finishDrawing(layers.addToTarget(), at, layers.showsRegion);
  const tracing: Tracing | null = editor.drawing
    ? {
        start: null,
        points: editor.drawing,
        onAdd: (point, placing) => {
          if (editor.addCorner(point, placing, at, layers.showsRegion)) {
            finishRegion();
          }
        },
        region: {
          joining: (point, placing) =>
            editor.joining(point, placing, at, layers.showsRegion),
        },
      }
    : tool?.kind === "journey"
      ? tool.tracing
      : tool
        ? {
            start: null,
            points: tool.points,
            // A scale is set from a line of two points.
            complete: tool.kind === "scale" && tool.points.length >= 2,
            onAdd: (point) =>
              setTool({ ...tool, points: [...tool.points, point] }),
          }
        : null;
  // A journey, a route, or a region in progress keeps the map's clicks until
  // it is saved or stopped, so the other tools wait rather than discard it.
  const busy =
    tool?.kind === "journey"
      ? "Save or cancel the journey first."
      : drawing
        ? "Finish or stop the route first."
        : editor.drawing
          ? "Finish or stop the region first."
          : editor.dirty
            ? "Save or cancel the region first."
            : null;
  const startTool = (next: Tool | null) => {
    setPlacing(null);
    setDrawing(null);
    setSelectedRouteId(null);
    setSelectedPinId(null);
    editor.close();
    setTool(next);
  };
  const shapeNow = region && shapeAt(region, at);
  const canvasRegions: CanvasRegions = {
    drawn: editor.regions.flatMap((candidate) => {
      const selected = candidate.id === region?.id;
      const points = shapeAt(candidate, at)?.points ?? [];
      // The selected region stays in sight while its layer is hidden.
      return points.length > 0 && (selected || layers.showsRegion(candidate))
        ? [
            {
              id: candidate.id,
              name: candidate.name,
              color: candidate.color,
              points,
              selected,
              changing: editor.changedIds.has(candidate.id),
            },
          ]
        : [];
    }),
    onSelect: selectRegion,
    handles:
      editing && region && shapeNow && shapeNow.points.length > 0
        ? {
            shapeId: shapeNow.id,
            color: region.color,
            points: shapeNow.points,
            joinedAt: editor.joinedAt,
            onGrab: editor.grab,
            onDrag: (point, placing) =>
              editor.drag(point, placing, at, layers.showsRegion),
            onDrop: editor.drop,
            onRemove: editor.removeCorner,
          }
        : null,
  };
  const events = eventsNear(model, at, tolerance);
  const scenes = scenesNear(model, at, tolerance);
  const activePlaceIds = new Set([
    ...events.map((e) => e.locationId),
    ...scenes.map((s) => s.locationId),
  ]);
  const routeEnds = (route: MapRoute) => ({
    from: model.pinsById.get(route.fromEntityId) ?? null,
    to: model.pinsById.get(route.toEntityId) ?? null,
  });
  // A followed traveler outside the focus keeps their color and is drawn
  // again when the focus is cleared.
  const paths = followed.flatMap((id, index) =>
    focus && !focus.has(id)
      ? []
      : [
          {
            color: PATH_COLORS[index % PATH_COLORS.length]!,
            legs: pathLegs(model, id, at),
          },
        ],
  );
  const pathColor = (id: string) =>
    followed.includes(id)
      ? PATH_COLORS[followed.indexOf(id) % PATH_COLORS.length]!
      : null;
  const travelerName = (id: string) => model.travelersById.get(id)?.name ?? id;
  const selectedPin = selectedPinId ? model.pinsById.get(selectedPinId) : null;
  const pinnedIds = new Set(view.pins.map((p) => p.entityId));
  const unplaced = editing
    ? editing.locations.filter((place) => !pinnedIds.has(place.id))
    : [];
  const calendar = view.calendar;
  const time = (value: number, written?: string) =>
    formatMapTime(value, calendar, written);
  const now = calendar.timelineCalendar
    ? sliderTime(at, model.steps.small, calendar)
    : time(at);

  const toggleFollow = (id: string) =>
    setFollowed((ids) =>
      ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id],
    );

  const placeLink = (slug: string, name: string) => {
    const href = entityHref(slug, "LOCATION");
    return href ? (
      <Link href={href} className="font-medium hover:underline">
        {name}
      </Link>
    ) : (
      <span className="font-medium">{name}</span>
    );
  };

  /** Chooses the layer of the selected pin or route, on a map with layers. */
  const layerPicker = (
    id: string,
    layerId: string | null,
    onChange: (layerId: string | null) => void,
  ) =>
    editing && view.layers.length > 0 ? (
      <LayerSelect
        id={id}
        label="Layer"
        layers={view.layers}
        value={layerId}
        onChange={onChange}
      />
    ) : null;

  const panel = (
    <aside
      aria-label="Map details"
      className="flex h-72 shrink-0 flex-col gap-5 overflow-y-auto border-t bg-card p-4 text-sm md:h-auto md:w-80 md:border-t-0 md:border-l"
    >
      {region &&
        (editing ? (
          <RegionPanel
            // Choices in the panel, such as a start being picked, belong to
            // one region.
            key={region.id}
            editor={editor}
            region={region}
            editing={editing.regions}
            layers={view.layers}
            entityHref={entityHref}
            calendar={calendar}
            range={model.range}
            step={model.steps.small}
            at={at}
            onAt={setAt}
          />
        ) : (
          <RegionDetails
            region={region}
            entityHref={entityHref}
            onClose={() => selectRegion(null)}
          />
        ))}

      <LayersPanel
        contents={view}
        hiddenIds={layers.hiddenIds}
        onShow={layers.show}
        editing={editing?.layers}
        target={layers.target}
        onTarget={layers.setTarget}
      />

      {editing && (
        <RegionTools
          editor={editor}
          busy={busy}
          onDraw={() => {
            startTool(null);
            editor.startDrawing();
          }}
        />
      )}

      {editing && movingPins && (
        <section aria-label="Place a location" className="space-y-2">
          <h2 className="text-sm font-semibold">Place a location</h2>
          {placing ? (
            <div className="flex items-start justify-between gap-2 rounded-md border border-dashed p-2">
              <p>
                Click the map to place{" "}
                <span className="font-medium">{placing.name}</span>.
              </p>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Stop placing"
                onClick={() => setPlacing(null)}
              >
                <X />
              </Button>
            </div>
          ) : (
            <Combobox
              options={unplaced.map((place) => ({
                value: place.slug,
                label: place.name,
              }))}
              value=""
              onValueChange={(slug) => {
                const place = unplaced.find((p) => p.slug === slug) ?? null;
                // Measuring or setting the scale stops so clicks place it.
                if (place) startTool(null);
                setPlacing(place);
              }}
              placeholder={
                unplaced.length
                  ? "Choose a location..."
                  : "Every location is placed"
              }
              searchPlaceholder="Search locations..."
              disabled={unplaced.length === 0 || busy !== null}
            />
          )}
          {busy && !placing && (
            <p className="text-xs text-muted-foreground">{busy}</p>
          )}
          <p className="text-xs text-muted-foreground">
            Drag a pin to move it.
          </p>
        </section>
      )}

      {editing && (
        <section aria-label="Draw a route" className="space-y-2">
          <h2 className="text-sm font-semibold">Routes</h2>
          {drawing ? (
            <div className="flex items-start justify-between gap-2 rounded-md border border-dashed p-2">
              <p>
                {drawing.from ? (
                  <>
                    From{" "}
                    <span className="font-medium">{drawing.from.name}</span>:
                    click the map to add points, then click the pin where the
                    route ends. Backspace takes back a point.
                  </>
                ) : (
                  "Click the pin where the route starts."
                )}
              </p>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Stop drawing"
                onClick={() => setDrawing(null)}
              >
                <X />
              </Button>
            </div>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={model.view.pins.length < 2 || busy !== null}
                onClick={() => {
                  startTool(null);
                  setDrawing({ from: null, waypoints: [] });
                }}
              >
                <Route />
                Draw route
              </Button>
              {busy && <p className="text-xs text-muted-foreground">{busy}</p>}
            </>
          )}
          <p className="text-xs text-muted-foreground">
            Travel between two places follows the route drawn between them.
          </p>
        </section>
      )}

      {editing &&
        (tool?.kind === "journey" ? (
          <JourneyForm
            model={fullModel}
            at={model.range ? at : null}
            travelerChoices={editing.travelerChoices}
            locations={editing.locations}
            events={editing.events}
            onTrace={(next) => setTool({ kind: "journey", tracing: next })}
            onSave={(request) => {
              const layerId = layers.addToTarget();
              return editing.onRecordJourney(
                layerId === null ? request : { ...request, layerId },
              );
            }}
            onClose={() => setTool(null)}
          />
        ) : (
          <section aria-label="Journeys" className="space-y-2">
            <h2 className="text-sm font-semibold">Journeys</h2>
            <Button
              variant="outline"
              size="sm"
              disabled={view.pins.length === 0 || busy !== null}
              onClick={() => startTool({ kind: "journey", tracing: null })}
            >
              <Footprints />
              Record a journey
            </Button>
            {busy && <p className="text-xs text-muted-foreground">{busy}</p>}
            <p className="text-xs text-muted-foreground">
              Travelers move along the way as the time changes.
            </p>
          </section>
        ))}

      <DistancePanel
        model={model}
        tool={tool}
        editing={editing}
        busy={busy}
        onStart={startTool}
        onStop={() => setTool(null)}
      />

      {selectedRoute && (
        <RoutePanel
          // A rename or an undo gives the name field the route's new name.
          key={`${selectedRoute.id}:${selectedRoute.name ?? ""}`}
          route={selectedRoute}
          ends={routeEnds(selectedRoute)}
          length={lengthOf(model, routeLine(model, selectedRoute))}
          journeyName={
            selectedRoute.eventId
              ? (model.eventsById.get(selectedRoute.eventId)?.name ?? null)
              : null
          }
          placeLink={placeLink}
          layerPicker={layerPicker(
            "map-route-layer",
            selectedRoute.layerId,
            (layerId) => editing?.onLayerRoute(selectedRoute.id, layerId),
          )}
          editing={editing}
          onClose={() => setSelectedRouteId(null)}
        />
      )}

      {selectedPin && (
        <section aria-label={selectedPin.name} className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <MapPinIcon className="size-4 text-primary" aria-hidden />
              {placeLink(selectedPin.slug, selectedPin.name)}
            </h2>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close"
              onClick={() => selectPin(null)}
            >
              <X />
            </Button>
          </div>
          {selectedPin.maps.length > 0 && (
            <ul className="space-y-1">
              {selectedPin.maps.map((other) => (
                <li key={other.slug}>
                  <Link
                    href={mapHref(other.slug)}
                    className="text-primary hover:underline"
                  >
                    Open the map {other.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <StoryList
            items={storyAt(model, selectedPin.entityId).map((item) =>
              item.kind === "event"
                ? {
                    key: item.event.id,
                    when: time(item.at, item.event.startWritten),
                    name: item.event.name,
                  }
                : {
                    key: item.scene.id,
                    when: time(item.at, item.scene.atWritten),
                    name: `${item.scene.title} (${item.scene.work.title})`,
                  },
            )}
            empty="Nothing set here yet."
          />
          {layerPicker("map-pin-layer", selectedPin.layerId, (layerId) =>
            editing?.onLayerPin(selectedPin.slug, layerId),
          )}
          {editing && movingPins && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                editing.onRemove(selectedPin.slug);
                selectPin(null);
              }}
            >
              <Trash2 />
              Remove pin
            </Button>
          )}
        </section>
      )}

      <ShowPanel
        display={display}
        onDisplay={setDisplay}
        travelers={view.travelers}
        focusIds={focusIds}
        onFocus={setFocus}
        onFollow={(ids) =>
          setFollowed((current) => [
            ...current,
            ...ids.filter((id) => !current.includes(id)),
          ])
        }
      />

      <section aria-label="Near this time" className="space-y-2">
        <h2 className="text-sm font-semibold">
          {range ? `Around ${now}` : "Events"}
        </h2>
        <StoryList
          items={[
            ...events.map((event) => ({
              key: event.id,
              when: time(event.start, event.startWritten),
              name: event.name,
              place: model.pinsById.get(event.locationId)?.name,
              onSelect: () => selectPin(event.locationId),
            })),
            ...scenes.map((scene) => ({
              key: scene.id,
              when: time(scene.at, scene.atWritten),
              name: `${scene.title} (${scene.work.title})`,
              place: model.pinsById.get(scene.locationId)?.name,
              onSelect: () => selectPin(scene.locationId),
            })),
          ]}
          empty="No events or scenes on this map near this time."
        />
      </section>

      {underWay.length > 0 && (
        <section aria-label="Under way" className="space-y-2">
          <h2 className="text-sm font-semibold">Under way</h2>
          <StoryList
            items={underWay.map((journey) => {
              const length = lengthOf(model, journeyLine(model, journey));
              const from = model.placesById.get(journey.fromLocationId!)?.name;
              const travelers = journey.entityIds
                .filter((id) => model.travelersById.has(id))
                .filter((id) => !focus || focus.has(id))
                .map(travelerName)
                .sort((a, b) => a.localeCompare(b));
              return {
                key: journey.id,
                when: `${time(journey.start, journey.startWritten)} to ${time(journey.end, journey.endWritten)}`,
                name: journey.name,
                place: `from ${from ?? "?"}${length ? `, ${length}` : ""}`,
                people: travelers.join(", "),
                onSelect: () => selectPin(journey.locationId),
              };
            })}
            empty=""
          />
        </section>
      )}

      <section aria-label="Who is where" className="space-y-2">
        <h2 className="text-sm font-semibold">Who is where</h2>
        {groups.length === 0 && onTheWay.length === 0 ? (
          <p className="text-muted-foreground">
            {focus
              ? "Nobody you chose is on this map at this time."
              : "Nobody is on this map at this time."}
          </p>
        ) : (
          <ul className="space-y-2">
            {[
              ...groups.map((group) => ({
                key: group.pin.entityId,
                heading: group.pin.name,
                travelers: group.travelers,
              })),
              ...onTheWay.map((group) => ({
                key: `to:${group.to.entityId}`,
                heading: `On the way to ${group.to.name}`,
                travelers: group.travelers,
              })),
            ].map((group) => (
              <li key={group.key}>
                <p className="text-xs text-muted-foreground">{group.heading}</p>
                <ul>
                  {group.travelers.map(({ traveler, dead }) => (
                    <li key={traveler.id}>
                      <FollowRow
                        id={traveler.id}
                        name={dead ? `${traveler.name} (dead)` : traveler.name}
                        color={pathColor(traveler.id)}
                        onToggle={() => toggleFollow(traveler.id)}
                      />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-2">
          <Checkbox
            id="map-show-dead"
            checked={showDead}
            onCheckedChange={(checked) => setShowDead(checked === true)}
          />
          <Label htmlFor="map-show-dead" className="text-xs font-normal">
            Show the dead where they died
          </Label>
        </div>
        {view.travelers.length > 0 && (
          <Combobox
            options={view.travelers
              .filter(
                (t) => !followed.includes(t.id) && (!focus || focus.has(t.id)),
              )
              .map((t) => ({ value: t.id, label: t.name }))}
            value=""
            onValueChange={(id) => id && toggleFollow(id)}
            placeholder="Follow someone's travels..."
            searchPlaceholder="Search characters..."
          />
        )}
        {followed.length > 0 && (
          <ul aria-label="Followed" className="space-y-1">
            {followed.map((id, index) => {
              if (focus && !focus.has(id)) return null;
              const traveler = model.travelersById.get(id)!;
              const where = placeOf(model, id, at);
              return (
                <li key={id} className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: PATH_COLORS[index % PATH_COLORS.length],
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{traveler.name}</span>{" "}
                    <span className="text-muted-foreground">
                      {where === null
                        ? "hasn't appeared yet"
                        : where.goingTo && !where.dead
                          ? `on the way to ${where.goingTo.name}`
                          : `${where.dead ? "died at" : "at"} ${where.place?.name ?? "an unknown place"}${where.onMap ? "" : " (not on this map)"}`}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Stop following ${traveler.name}`}
                    onClick={() => toggleFollow(id)}
                  >
                    <X />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </aside>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative min-h-64 flex-1">
          <MapCanvas
            imageId={view.map.imageId}
            width={view.map.width}
            height={view.map.height}
            name={view.map.name}
            pins={model.view.pins}
            groups={groups}
            routes={shown.routes}
            dimmedRouteIds={shown.dimmedIds}
            regions={canvasRegions}
            paths={paths}
            activePlaceIds={activePlaceIds}
            movers={movers.map((group) => ({
              key: group.key,
              point: group.point,
              travelers: group.travelers.map(({ traveler, dead }) => ({
                id: traveler.id,
                name: traveler.name,
                dead,
              })),
            }))}
            showPlaceNames={display.placeNames}
            showPeopleNames={display.peopleNames}
            tracing={tracing}
            selectedPinId={selectedPinId}
            onSelectPin={selectPin}
            selectedRouteId={selectedRoute?.id ?? null}
            onSelectRoute={selectRoute}
            editing={
              editing && {
                movesPins: movingPins && !editor.dirty,
                placing,
                onPlace: (slug, x, y) => {
                  setPlacing(null);
                  editing.onPlace(slug, x, y, layers.addToTarget());
                },
                onMove: editing.onMove,
                drawing,
                onDraw: setDrawing,
                onFinishDraw: (from, to, waypoints) => {
                  setDrawing(null);
                  editing.onDrawRoute(
                    from.slug,
                    to.slug,
                    waypoints,
                    layers.addToTarget(),
                  );
                },
                onReshape: editing.onReshapeRoute,
              }
            }
          />
          {editor.drawing && (
            <DrawingHint
              corners={editor.drawing.length}
              onFinish={finishRegion}
              onTakeBack={editor.takeBackCorner}
              onStop={editor.close}
            />
          )}
        </div>
        {panel}
      </div>
      <MapTimeBar
        range={range}
        steps={model.steps}
        calendar={calendar}
        eras={view.eras}
        events={view.events.filter((e) => model.pinsById.has(e.locationId))}
        at={at}
        onAt={setAt}
      />
    </div>
  );
}

/** The selected route: its name and ends, and while editing, its controls. */
function RoutePanel({
  route,
  ends,
  length,
  journeyName,
  placeLink,
  layerPicker,
  editing,
  onClose,
}: {
  route: MapRoute;
  /** The route's length as text, when the map has a scale. */
  length: string | null;
  /** The journey the route belongs to; null for a road. */
  journeyName: string | null;
  ends: {
    from: { slug: string; name: string } | null;
    to: { slug: string; name: string } | null;
  };
  placeLink: (slug: string, name: string) => ReactNode;
  layerPicker: ReactNode;
  editing?: MapEditing;
  onClose: () => void;
}) {
  const [name, setName] = useState(route.name ?? "");
  const rename = () => {
    if (editing && name.trim() !== (route.name ?? "")) {
      editing.onRenameRoute(route.id, name.trim());
    }
  };
  return (
    <section aria-label={route.name ?? "Route"} className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Route className="size-4 text-primary" aria-hidden />
          {route.name ?? (journeyName ? "Journey route" : "Route")}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <p>
        Between {ends.from ? placeLink(ends.from.slug, ends.from.name) : "?"}{" "}
        and {ends.to ? placeLink(ends.to.slug, ends.to.name) : "?"}
      </p>
      {journeyName && <p>The way of {journeyName}</p>}
      {length && <p>{length}</p>}
      {editing && (
        <>
          <div className="space-y-1">
            <Label htmlFor="map-route-name" className="text-xs">
              Name
            </Label>
            <Input
              id="map-route-name"
              value={name}
              maxLength={100}
              placeholder="Such as The Ember Road"
              onChange={(event) => setName(event.target.value)}
              onBlur={rename}
              onKeyDown={(event) => {
                if (event.key === "Enter") rename();
              }}
            />
          </div>
          {layerPicker}
          <p className="text-xs text-muted-foreground">
            Drag a point to move it, click the line to add one, and double-click
            a point to remove it.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              editing.onDeleteRoute(route.id);
              onClose();
            }}
          >
            <Trash2 />
            Delete route
          </Button>
        </>
      )}
    </section>
  );
}

const DISPLAY_CHOICES: { key: keyof MapDisplay; label: string }[] = [
  { key: "routes", label: "Routes" },
  { key: "journeys", label: "Journeys" },
  { key: "placeNames", label: "Place names" },
  { key: "peopleNames", label: "People's names" },
];

/**
 * What the map draws, and the people it shows. With people chosen, the map
 * shows only them and their journeys, and dims roads they never travel.
 */
function ShowPanel({
  display,
  onDisplay,
  travelers,
  focusIds,
  onFocus,
  onFollow,
}: {
  display: MapDisplay;
  onDisplay: (display: MapDisplay) => void;
  travelers: MapView["travelers"];
  focusIds: string[];
  onFocus: (ids: string[]) => void;
  /** Follows the travels of these people. */
  onFollow: (ids: string[]) => void;
}) {
  const name = (id: string) =>
    travelers.find((traveler) => traveler.id === id)?.name ?? id;
  return (
    <section aria-label="Show" className="space-y-2">
      <h2 className="text-sm font-semibold">Show</h2>
      <div className="grid grid-cols-2 gap-x-2 gap-y-1">
        {DISPLAY_CHOICES.map(({ key, label }) => (
          <div key={key} className="flex items-center gap-2">
            <Checkbox
              id={`map-show-${key}`}
              checked={display[key]}
              onCheckedChange={(checked) =>
                onDisplay({ ...display, [key]: checked === true })
              }
            />
            <Label htmlFor={`map-show-${key}`} className="text-xs font-normal">
              {label}
            </Label>
          </div>
        ))}
      </div>
      {travelers.length > 0 && (
        <div className="space-y-1">
          {focusIds.length > 0 && (
            <ul aria-label="Only these people" className="flex flex-wrap gap-1">
              {focusIds.map((id) => (
                <li
                  key={id}
                  className="flex items-center gap-1 rounded-md border px-1.5 text-xs"
                >
                  {name(id)}
                  <button
                    type="button"
                    aria-label={`Show everyone, not only ${name(id)}`}
                    onClick={() =>
                      onFocus(focusIds.filter((other) => other !== id))
                    }
                  >
                    <X className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Combobox
            options={travelers
              .filter((traveler) => !focusIds.includes(traveler.id))
              .map((traveler) => ({
                value: traveler.id,
                label: traveler.name,
              }))}
            value=""
            onValueChange={(id) => {
              if (id) onFocus([...focusIds, id]);
            }}
            placeholder={
              focusIds.length > 0
                ? "Add someone..."
                : "Show only these people..."
            }
            searchPlaceholder="Search characters..."
          />
          {focusIds.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => onFollow(focusIds)}
              >
                Follow their travels
              </Button>
              <Button variant="ghost" size="sm" onClick={() => onFocus([])}>
                Show everyone
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function FollowRow({
  id,
  name,
  color,
  onToggle,
}: {
  id: string;
  name: string;
  color: string | null;
  onToggle: () => void;
}) {
  const inputId = `map-follow-${id}`;
  return (
    <div className="flex items-center gap-2 py-0.5">
      <Checkbox
        id={inputId}
        checked={color !== null}
        onCheckedChange={onToggle}
        aria-label={`Show ${name}'s path`}
      />
      <Label htmlFor={inputId} className="font-normal">
        {name}
      </Label>
      {color && (
        <span
          aria-hidden
          className="size-2 rounded-full"
          style={{ backgroundColor: color }}
        />
      )}
    </div>
  );
}

function StoryList({
  items,
  empty,
}: {
  items: {
    key: string;
    when: string;
    name: string;
    place?: string;
    /** Who takes part, such as a journey's travelers. */
    people?: string;
    onSelect?: () => void;
  }[];
  empty: string;
}) {
  if (items.length === 0) {
    return <p className="text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="space-y-1.5">
      {items.map((item) => {
        const text = (
          <>
            <span className="block font-medium">{item.name}</span>
            <span className="block text-xs text-muted-foreground">
              {item.when}
              {item.place ? ` · ${item.place}` : ""}
            </span>
            {item.people && (
              <span className="block text-xs">{item.people}</span>
            )}
          </>
        );
        return (
          <li key={item.key}>
            {item.onSelect ? (
              <button
                type="button"
                className="w-full rounded-sm text-left hover:bg-accent"
                onClick={item.onSelect}
              >
                {text}
              </button>
            ) : (
              text
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A line's length as text, or null without a line or a scale. */
function lengthOf(
  model: MapModel,
  line: readonly MapPoint[] | null,
): string | null {
  const length = line ? mapLength(model, line) : null;
  return length === null
    ? null
    : distanceLabel(length, model.view.map.distanceUnit);
}

/**
 * The map's scale and the measure tool. With a scale anyone can measure;
 * while editing the author sets the scale by drawing a line of known length,
 * or clears it.
 */
function DistancePanel({
  model,
  tool,
  editing,
  busy,
  onStart,
  onStop,
}: {
  model: MapModel;
  tool: Tool | null;
  editing?: MapEditing;
  /** Why another tool can't start now, or null when one can. */
  busy: string | null;
  onStart: (tool: Tool) => void;
  onStop: () => void;
}) {
  const map = model.view.map;
  const [lengthText, setLengthText] = useState("");
  const [unit, setUnit] = useState(map.distanceUnit ?? "miles");
  const scaled = map.distanceAcross !== null;
  if (!scaled && !editing) return null;

  if (tool?.kind === "measure") {
    const total = mapLength(model, tool.points) ?? 0;
    return (
      <section aria-label="Measure" className="space-y-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Ruler className="size-4 text-primary" aria-hidden />
          Measure
        </h2>
        <p>
          {tool.points.length < 2
            ? "Click the map at each point to measure along."
            : distanceLabel(total, map.distanceUnit)}
        </p>
        <p className="text-xs text-muted-foreground">
          Backspace takes back a point; Escape stops.
        </p>
        <Button variant="outline" size="sm" onClick={onStop}>
          Done
        </Button>
      </section>
    );
  }

  if (tool?.kind === "scale" && editing) {
    const [a, b] = tool.points;
    const length = Number(lengthText);
    const distanceAcross =
      a && b && length > 0 ? distanceAcrossFor(a, b, length, map) : null;
    return (
      <section aria-label="Set the scale" className="space-y-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Ruler className="size-4 text-primary" aria-hidden />
          Set the scale
        </h2>
        {!b ? (
          <p>Click two points on the map whose distance you know.</p>
        ) : (
          <>
            <div className="flex gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <Label htmlFor="map-scale-length" className="text-xs">
                  The line is
                </Label>
                <Input
                  id="map-scale-length"
                  autoFocus
                  type="number"
                  min={0}
                  step="any"
                  value={lengthText}
                  onChange={(event) => setLengthText(event.target.value)}
                  className="h-8"
                />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <Label htmlFor="map-scale-unit" className="text-xs">
                  Unit
                </Label>
                <Input
                  id="map-scale-unit"
                  value={unit}
                  maxLength={40}
                  onChange={(event) => setUnit(event.target.value)}
                  className="h-8"
                />
              </div>
            </div>
            <Button
              size="sm"
              disabled={distanceAcross === null || unit.trim() === ""}
              onClick={() => {
                editing.onSetScale(distanceAcross, unit.trim());
                onStop();
              }}
            >
              Save scale
            </Button>
          </>
        )}
        <Button variant="ghost" size="sm" onClick={onStop}>
          Cancel
        </Button>
      </section>
    );
  }

  return (
    <section aria-label="Distance" className="space-y-2">
      <h2 className="text-sm font-semibold">Distance</h2>
      <p className="text-muted-foreground">
        {scaled
          ? `${distanceLabel(map.distanceAcross!, map.distanceUnit)} across the map.`
          : "This map has no scale, so it shows no distances."}
      </p>
      <div className="flex flex-wrap gap-2">
        {scaled && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => onStart({ kind: "measure", points: [] })}
          >
            <Ruler />
            Measure
          </Button>
        )}
        {editing && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => onStart({ kind: "scale", points: [] })}
          >
            Set scale
          </Button>
        )}
        {editing && scaled && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => editing.onSetScale(null, null)}
          >
            Clear scale
          </Button>
        )}
      </div>
      {busy && <p className="text-xs text-muted-foreground">{busy}</p>}
    </section>
  );
}
