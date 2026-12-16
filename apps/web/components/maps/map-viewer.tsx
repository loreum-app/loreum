"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { MapPin as MapPinIcon, Trash2, X } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import type { EntityType, MapPlace, MapView } from "@loreum/types";
import {
  buildMapModel,
  eventsNear,
  groupsAt,
  pathLegs,
  placeOf,
  scenesNear,
  storyAt,
} from "@/lib/maps/model";
import { formatEraBound } from "@/lib/timeline-dates";
import { MapCanvas } from "./map-canvas";
import { MapTimeBar } from "./map-time-bar";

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
  onPlace: (slug: string, x: number, y: number) => void;
  onMove: (slug: string, x: number, y: number) => void;
  onRemove: (slug: string) => void;
}

export interface MapViewerProps {
  view: MapView;
  /** Address of an entity's page, or null where entities have no page. */
  entityHref: (slug: string, type: EntityType) => string | null;
  /** Address of another map. */
  mapHref: (mapSlug: string) => string;
  /** Present in the workspace while pins are being edited. */
  editing?: MapEditing;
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
}: MapViewerProps) {
  const model = useMemo(() => buildMapModel(view), [view]);
  const [at, setAt] = useState(model.openingAt);
  const [chosenPinId, setSelectedPinId] = useState<string | null>(null);
  const [chosenFollowed, setFollowed] = useState<string[]>([]);
  const [showDead, setShowDead] = useState(false);
  const [chosenPlacing, setPlacing] = useState<MapPlace | null>(null);

  // A reload after an edit can remove a followed traveler or the selected
  // pin, and placing ends with editing.
  const followed = chosenFollowed.filter((id) => model.travelersById.has(id));
  const selectedPinId =
    chosenPinId && model.pinsById.has(chosenPinId) ? chosenPinId : null;
  const placing = editing ? chosenPlacing : null;

  const tolerance = model.steps.small;
  const groups = groupsAt(model, at, showDead);
  const events = eventsNear(model, at, tolerance);
  const scenes = scenesNear(model, at, tolerance);
  const activePlaceIds = new Set([
    ...events.map((e) => e.locationId),
    ...scenes.map((s) => s.locationId),
  ]);
  const paths = followed.map((id, index) => ({
    color: PATH_COLORS[index % PATH_COLORS.length]!,
    legs: pathLegs(model, id, at),
  }));
  const selectedPin = selectedPinId ? model.pinsById.get(selectedPinId) : null;
  const pinnedIds = new Set(view.pins.map((p) => p.entityId));
  const unplaced = editing
    ? editing.locations.filter((place) => !pinnedIds.has(place.id))
    : [];
  const calendar = view.calendar;
  const time = (value: number) => formatEraBound(value, calendar);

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

  const panel = (
    <aside
      aria-label="Map details"
      className="flex h-72 shrink-0 flex-col gap-5 overflow-y-auto border-t bg-card p-4 text-sm md:h-auto md:w-80 md:border-t-0 md:border-l"
    >
      {editing && (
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
              onValueChange={(slug) =>
                setPlacing(unplaced.find((p) => p.slug === slug) ?? null)
              }
              placeholder={
                unplaced.length
                  ? "Choose a location..."
                  : "Every location is placed"
              }
              searchPlaceholder="Search locations..."
              disabled={unplaced.length === 0}
            />
          )}
          <p className="text-xs text-muted-foreground">
            Drag a pin to move it.
          </p>
        </section>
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
              onClick={() => setSelectedPinId(null)}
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
                    when: time(item.at),
                    name: item.event.name,
                  }
                : {
                    key: item.scene.id,
                    when: time(item.at),
                    name: `${item.scene.title} (${item.scene.work.title})`,
                  },
            )}
            empty="Nothing set here yet."
          />
          {editing && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                editing.onRemove(selectedPin.slug);
                setSelectedPinId(null);
              }}
            >
              <Trash2 />
              Remove pin
            </Button>
          )}
        </section>
      )}

      <section aria-label="Near this time" className="space-y-2">
        <h2 className="text-sm font-semibold">
          {model.range ? `Around ${time(at)}` : "Events"}
        </h2>
        <StoryList
          items={[
            ...events.map((event) => ({
              key: event.id,
              when: time(event.start),
              name: event.name,
              place: model.pinsById.get(event.locationId)?.name,
              onSelect: () => setSelectedPinId(event.locationId),
            })),
            ...scenes.map((scene) => ({
              key: scene.id,
              when: time(scene.at),
              name: `${scene.title} (${scene.work.title})`,
              place: model.pinsById.get(scene.locationId)?.name,
              onSelect: () => setSelectedPinId(scene.locationId),
            })),
          ]}
          empty="No events or scenes on this map near this time."
        />
      </section>

      <section aria-label="Who is where" className="space-y-2">
        <h2 className="text-sm font-semibold">Who is where</h2>
        {groups.length === 0 ? (
          <p className="text-muted-foreground">
            Nobody is on this map at this time.
          </p>
        ) : (
          <ul className="space-y-2">
            {groups.map((group) => (
              <li key={group.pin.entityId}>
                <p className="text-xs text-muted-foreground">
                  {group.pin.name}
                </p>
                <ul>
                  {group.travelers.map(({ traveler, dead }) => (
                    <li key={traveler.id}>
                      <FollowRow
                        id={traveler.id}
                        name={dead ? `${traveler.name} (dead)` : traveler.name}
                        color={
                          followed.includes(traveler.id)
                            ? PATH_COLORS[
                                followed.indexOf(traveler.id) %
                                  PATH_COLORS.length
                              ]!
                            : null
                        }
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
              .filter((t) => !followed.includes(t.id))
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
        <div className="min-h-64 flex-1">
          <MapCanvas
            imageId={view.map.imageId}
            width={view.map.width}
            height={view.map.height}
            name={view.map.name}
            pins={view.pins}
            groups={groups}
            paths={paths}
            activePlaceIds={activePlaceIds}
            selectedPinId={selectedPinId}
            onSelectPin={setSelectedPinId}
            editing={
              editing && {
                placing,
                onPlace: (slug, x, y) => {
                  setPlacing(null);
                  editing.onPlace(slug, x, y);
                },
                onMove: editing.onMove,
              }
            }
          />
        </div>
        {panel}
      </div>
      <MapTimeBar
        range={model.range}
        steps={model.steps}
        calendar={calendar}
        eras={view.eras}
        events={view.events.filter((e) => pinnedIds.has(e.locationId))}
        at={at}
        onAt={setAt}
      />
    </div>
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
