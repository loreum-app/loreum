"use client";

import { useEffect, useState } from "react";
import { Footprints, X } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Combobox } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import type {
  MapPin,
  MapPlace,
  MapPoint,
  RecordJourneyRequest,
} from "@loreum/types";
import {
  CalendarDateField,
  dateDraftOf,
  draftDate,
  type DateDraft,
} from "@/components/calendar-date-field";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import { unitOfStep } from "@/lib/story-steps";
import {
  dateAt,
  dateLabel,
  monthsOf,
  writtenDate,
  type WorldDate,
} from "@/lib/world-dates";
import {
  arrivalAfter,
  journeyDates,
  journeyStart,
  lengthBetween,
  travelersAt,
  loadPace,
  savePace,
  suggestedLength,
} from "@/lib/maps/journey";
import { chartValueAt, positionOf } from "@/lib/maps/time";
import { distanceLabel, mapLength, type MapModel } from "@/lib/maps/model";
import type { Tracing } from "./map-canvas";

/** An entity that can travel: any entity but a location. */
export interface JourneyTravelerChoice {
  id: string;
  slug: string;
  name: string;
}

/** A timeline event a journey can arrive at. */
export interface JourneyEventChoice {
  id: string;
  name: string;
  start: WorldDate;
}

/** Where the drawn way ends. */
type Destination =
  | { kind: "pin"; pin: MapPin }
  | { kind: "new"; point: MapPoint; name: string; waypoint: boolean }
  | { kind: "existing"; point: MapPoint; slug: string };

type Step = "setup" | "way" | "finish" | "arrival";

export interface JourneyFormProps {
  model: MapModel;
  /** The slider's time, where leaving starts; null when the map has no timeline. */
  at: number | null;
  travelerChoices: JourneyTravelerChoice[];
  /** Every location of the world, for finishing at one that has no pin here. */
  locations: MapPlace[];
  events: JourneyEventChoice[];
  /** Puts the canvas into tracing the way, or out of it with null. */
  onTrace: (tracing: Tracing | null) => void;
  /** Saves the journey; resolves to whether it was saved. */
  onSave: (request: RecordJourneyRequest) => Promise<boolean>;
  onClose: () => void;
}

/** The slider's time as a date, as exact as the slider's steps. */
function sliderDate(at: number, model: MapModel): WorldDate {
  const calendar = chartCalendar(model.view.calendar);
  const value = chartValueAt(at, calendar.mode);
  return calendar.months
    ? dateAt(
        value,
        unitOfStep(model.steps.small, model.view.calendar) ?? "year",
        calendar,
      )
    : { value, written: null };
}

/**
 * Records a party's journey in four steps: who leaves from where and when,
 * the way drawn on the map, where it ends (a pin, a new place, or a
 * location pinned there), and when it arrives. Saving writes it all as one
 * history entry.
 */
export function JourneyForm({
  model,
  at,
  travelerChoices,
  locations,
  events,
  onTrace,
  onSave,
  onClose,
}: JourneyFormProps) {
  const view = model.view;
  const mode = view.calendar.timelineMode;
  const calendar = chartCalendar(view.calendar);
  const [step, setStep] = useState<Step>("setup");
  const [travelers, setTravelers] = useState<string[]>([]);
  // Null until the author sets a date or draws the way: until then leaving
  // follows the slider.
  const [typedLeave, setLeaveDraft] = useState<DateDraft | null>(null);
  const leaveDraft =
    typedLeave ??
    (at === null
      ? { text: "", side: "after" as const }
      : dateDraftOf(sliderDate(at, model), calendar));
  const [chosenFromId, setFromId] = useState<string | null>(null);
  const [points, setPoints] = useState<MapPoint[]>([]);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [lengthText, setLengthText] = useState("");
  // The Arrives text while the author types it; null while it follows the
  // length. A cleared or unreadable date clears the length.
  const [arriveDraft, setArriveDraft] = useState<DateDraft | null>(null);
  // Set while the arrival field holds text that is not a date; the journey
  // can't be saved until it is fixed or the arrival comes from an event.
  const arrivalUnreadable = arriveDraft?.unreadable === true;
  const [pace, setPace] = useState(() => {
    const stored = loadPace(view.map.id);
    return stored === null ? "" : String(stored);
  });
  const [eventId, setEventId] = useState("");
  // The name of an arrival event to create with the journey; null for none.
  // Tying the arrival to an existing event and creating one are exclusive.
  const [newEventName, setNewEventName] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const isDay = (date: WorldDate) => {
    const written = writtenDate(date, calendar);
    return !written || written.precision === "day";
  };
  const travelerName = (id: string) =>
    travelerChoices.find((choice) => choice.id === id)?.name ?? id;
  const leaves = draftDate(leaveDraft, calendar);
  const start =
    leaves === null
      ? null
      : journeyStart(model, travelers, positionOf(leaves.value, mode));
  const fromPin = chosenFromId
    ? (model.pinsById.get(chosenFromId) ?? null)
    : null;
  const leavesAt = leaves === null ? null : positionOf(leaves.value, mode);
  // Only travelers at the place when they leave, or with no place yet, can go.
  const available =
    fromPin && leavesAt !== null
      ? travelersAt(
          model,
          travelerChoices.map((choice) => choice.id),
          fromPin.entityId,
          leavesAt,
        )
      : null;
  const elsewhere =
    start?.fromPlaceId && fromPin && start.fromPlaceId !== fromPin.entityId
      ? [
          `${travelers
            .filter((id) => !available?.unplaced.includes(id))
            .map(travelerName)
            .join(", ")} ${travelers.length === 1 ? "is" : "are"} at ${
            model.placesById.get(start.fromPlaceId)?.name ?? start.fromPlaceId
          }.`,
        ]
      : [];
  const problems = [...(start?.problems ?? []), ...elsewhere];
  // Shown at setup, and again at saving when a change to the world since
  // (another edit, or an undo) leaves a traveler unable to go.
  const problemsAlert = problems.length > 0 && (
    <div role="alert" className="space-y-1 rounded-md border p-2">
      <p>
        Everyone on a journey leaves from {fromPin?.name ?? "one place"}. Record
        a separate journey for each group.
      </p>
      <ul className="list-disc pl-4 text-muted-foreground">
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </div>
  );
  const leavingLine = leaves !== null && (
    <p className="text-xs text-muted-foreground">
      {travelers.map(travelerName).join(", ")}{" "}
      {travelers.length === 1 ? "leaves" : "leave"}{" "}
      {isDay(leaves) ? "on" : "in"} {dateLabel(leaves, calendar)}.
    </p>
  );

  const trace = (way: MapPoint[], from: MapPin) =>
    onTrace({
      start: { x: from.x, y: from.y },
      points: way,
      onAdd: (point) => {
        const next = [...way, point];
        setPoints(next);
        trace(next, from);
      },
      onPin: (pin) => {
        if (pin.entityId === from.entityId) return;
        setDestination({ kind: "pin", pin });
        onTrace(null);
        setStep("arrival");
      },
    });

  const close = () => {
    onTrace(null);
    onClose();
  };

  // While the way is drawn, Backspace takes back the last point.
  useEffect(() => {
    if (step !== "way" || !fromPin) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        event.key !== "Backspace" ||
        (target instanceof Element &&
          target.closest("input, textarea, [contenteditable]"))
      ) {
        return;
      }
      event.preventDefault();
      const next = points.slice(0, -1);
      setPoints(next);
      trace(next, fromPin);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The way's points between the two ends, and the end's point.
  const endPoint =
    destination?.kind === "pin"
      ? { x: destination.pin.x, y: destination.pin.y }
      : (points.at(-1) ?? null);
  const between = destination?.kind === "pin" ? points : points.slice(0, -1);
  const distance =
    fromPin && endPoint
      ? mapLength(model, [fromPin, ...between, endPoint])
      : null;
  const unit = view.map.distanceUnit;
  const inDays = monthsOf(calendar) !== null;
  const per = inDays ? "per day" : "per calendar unit";
  const lengthUnit = inDays ? "days" : "calendar units";

  const tiedEvent = events.find((event) => event.id === eventId) ?? null;
  const lengthValue = tiedEvent
    ? leaves === null
      ? null
      : lengthBetween(leaves.value, tiedEvent.start.value, calendar)
    : lengthText.trim() === ""
      ? null
      : Number(lengthText);
  // A typed arrival is as exact as it was typed.
  const typedArrival = arriveDraft && draftDate(arriveDraft, calendar);
  const arrives =
    tiedEvent?.start ??
    typedArrival ??
    (leaves !== null && lengthValue !== null && Number.isFinite(lengthValue)
      ? arrivalAfter(leaves, lengthValue, calendar)
      : null);
  const suggestion =
    distance !== null
      ? suggestedLength(distance, Number(pace), calendar)
      : null;

  const destinationName =
    destination?.kind === "pin"
      ? destination.pin.name
      : destination?.kind === "new"
        ? destination.name.trim()
        : destination?.kind === "existing"
          ? (locations.find((place) => place.slug === destination.slug)?.name ??
            "")
          : "";
  const unpinned = locations.filter(
    (place) => !model.pinsById.has(place.id) && place.id !== fromPin?.entityId,
  );

  const arrivalBlocked = !tiedEvent && arrivalUnreadable;

  const save = async () => {
    if (
      !destination ||
      !fromPin ||
      leaves === null ||
      arrives === null ||
      arrivalBlocked ||
      problems.length > 0
    ) {
      return;
    }
    const request: RecordJourneyRequest = {
      travelerSlugs: travelers.map(
        (id) => travelerChoices.find((choice) => choice.id === id)!.slug,
      ),
      fromSlug: fromPin.slug,
      to:
        destination.kind === "pin"
          ? { slug: destination.pin.slug }
          : destination.kind === "existing"
            ? { slug: destination.slug, pin: destination.point }
            : {
                newPlace: {
                  name: destination.name.trim(),
                  ...destination.point,
                  waypoint: destination.waypoint,
                },
              },
      waypoints: between,
      name: name.trim() || `Journey to ${destinationName}`,
      ...(newEventName !== null && {
        arrivalEvent: {
          name: newEventName.trim() || `Arrival at ${destinationName}`,
        },
      }),
      ...journeyDates(leaves, arrives, view.calendar),
    };
    if (Number(pace) > 0) savePace(view.map.id, Number(pace));
    setSaving(true);
    const saved = await onSave(request);
    setSaving(false);
    if (saved) close();
  };

  return (
    <section aria-label="Record a journey" className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Footprints className="size-4 text-primary" aria-hidden />
          Record a journey
        </h2>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={close}>
          <X />
        </Button>
      </div>

      {step === "setup" && (
        <>
          <CalendarDateField
            id="journey-leaves"
            label="Leaves"
            draft={leaveDraft}
            calendar={calendar}
            onChange={setLeaveDraft}
          />
          <div className="space-y-1">
            <Label htmlFor="journey-from" className="text-xs">
              From
            </Label>
            <Combobox
              id="journey-from"
              options={view.pins.map((pin) => ({
                value: pin.entityId,
                label: pin.name,
              }))}
              value={fromPin?.entityId ?? ""}
              onValueChange={(id) => setFromId(id || null)}
              placeholder="Choose where they leave from..."
              searchPlaceholder="Search places..."
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="journey-travelers" className="text-xs">
              Who travels
            </Label>
            {travelers.length > 0 && (
              <ul aria-label="Travelers" className="flex flex-wrap gap-1">
                {travelers.map((id) => (
                  <li
                    key={id}
                    className="flex items-center gap-1 rounded-md border px-1.5 text-xs"
                  >
                    {travelerName(id)}
                    <button
                      type="button"
                      aria-label={`Remove ${travelerName(id)}`}
                      onClick={() =>
                        setTravelers((ids) =>
                          ids.filter((other) => other !== id),
                        )
                      }
                    >
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {available ? (
              <Combobox
                id="journey-travelers"
                options={[
                  ...available.here.map((id) => ({
                    value: id,
                    label: travelerName(id),
                  })),
                  ...available.unplaced.map((id) => ({
                    value: id,
                    label: travelerName(id),
                    sublabel: "No place yet",
                  })),
                ].filter((option) => !travelers.includes(option.value))}
                value=""
                onValueChange={(id) => {
                  if (id) setTravelers((ids) => [...ids, id]);
                }}
                placeholder={`Add someone at ${fromPin!.name}...`}
                searchPlaceholder="Search characters..."
                emptyMessage={`Nobody is at ${fromPin!.name} then.`}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                Choose when and where they leave to see who is there.
              </p>
            )}
          </div>
          {problemsAlert}
          <Button
            size="sm"
            disabled={
              travelers.length === 0 ||
              leaves === null ||
              !fromPin ||
              problems.length > 0
            }
            onClick={() => {
              // The way, its length, and the arrival are drawn from this
              // date, so leaving stops following the slider here.
              setLeaveDraft(leaveDraft);
              setStep("way");
              setPoints([]);
              setDestination(null);
              trace([], fromPin!);
            }}
          >
            Draw the way
          </Button>
        </>
      )}

      {step === "way" && (
        <>
          <p>
            From <span className="font-medium">{fromPin?.name}</span>: click the
            map for each point of the way, then click the pin where it ends, or
            finish at the last point.
          </p>
          {leavingLine}
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={points.length === 0}
              onClick={() => {
                onTrace(null);
                setDestination({
                  kind: "new",
                  point: points.at(-1)!,
                  name: "",
                  waypoint: true,
                });
                setStep("finish");
              }}
            >
              Finish here
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onTrace(null);
                setStep("setup");
              }}
            >
              Back
            </Button>
          </div>
        </>
      )}

      {step === "finish" && destination && destination.kind !== "pin" && (
        <>
          {leavingLine}
          <div
            className="flex gap-2"
            role="group"
            aria-label="The journey ends at"
          >
            <Button
              size="sm"
              variant={destination.kind === "new" ? "default" : "outline"}
              aria-pressed={destination.kind === "new"}
              onClick={() =>
                setDestination({
                  kind: "new",
                  point: destination.point,
                  name: "",
                  waypoint: true,
                })
              }
            >
              A new place
            </Button>
            <Button
              size="sm"
              variant={destination.kind === "existing" ? "default" : "outline"}
              aria-pressed={destination.kind === "existing"}
              disabled={unpinned.length === 0}
              onClick={() =>
                setDestination({
                  kind: "existing",
                  point: destination.point,
                  slug: "",
                })
              }
            >
              A location not on this map
            </Button>
          </div>
          {destination.kind === "new" ? (
            <>
              <div className="space-y-1">
                <Label htmlFor="journey-new-place" className="text-xs">
                  Name of the new place
                </Label>
                <Input
                  id="journey-new-place"
                  value={destination.name}
                  maxLength={200}
                  onChange={(event) =>
                    setDestination({ ...destination, name: event.target.value })
                  }
                />
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="journey-waypoint"
                  checked={destination.waypoint}
                  onCheckedChange={(checked) =>
                    setDestination({
                      ...destination,
                      waypoint: checked === true,
                    })
                  }
                />
                <Label
                  htmlFor="journey-waypoint"
                  className="text-xs font-normal"
                >
                  A waypoint: a small dot on maps, left out of the list of
                  places
                </Label>
              </div>
            </>
          ) : (
            <div className="space-y-1">
              <Label htmlFor="journey-existing" className="text-xs">
                Location to pin here
              </Label>
              <Combobox
                id="journey-existing"
                options={unpinned.map((place) => ({
                  value: place.slug,
                  label: place.name,
                }))}
                value={destination.slug}
                onValueChange={(slug) =>
                  setDestination({ ...destination, slug })
                }
                placeholder="Choose a location..."
                searchPlaceholder="Search locations..."
              />
            </div>
          )}
          <Button
            size="sm"
            disabled={
              destination.kind === "new"
                ? destination.name.trim() === ""
                : destination.slug === ""
            }
            onClick={() => setStep("arrival")}
          >
            Continue
          </Button>
        </>
      )}

      {step === "arrival" && destination && (
        <>
          <p>
            From <span className="font-medium">{fromPin?.name}</span> to{" "}
            <span className="font-medium">{destinationName}</span>
            {distance !== null && `, ${distanceLabel(distance, unit)}`}
          </p>
          {leavingLine}
          <div className="space-y-1">
            <Label
              htmlFor={
                newEventName === null ? "journey-event" : "journey-new-event"
              }
              className="text-xs"
            >
              {newEventName === null ? "Arrives at an event" : "New event"}
            </Label>
            {newEventName === null ? (
              <Combobox
                id="journey-event"
                options={events.map((event) => ({
                  value: event.id,
                  label: event.name,
                }))}
                value={eventId}
                onValueChange={setEventId}
                placeholder="None: give a length or a date"
                searchPlaceholder="Search events..."
                clearLabel="No event"
                onCreate={(query) => {
                  setEventId("");
                  setNewEventName(query || `Arrival at ${destinationName}`);
                }}
                createLabel="New event"
              />
            ) : (
              <>
                <div className="flex items-center gap-1">
                  <Input
                    id="journey-new-event"
                    value={newEventName}
                    maxLength={200}
                    placeholder={`Arrival at ${destinationName}`}
                    onChange={(event) => setNewEventName(event.target.value)}
                    className="h-8"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="No arrival event"
                    onClick={() => setNewEventName(null)}
                  >
                    <X />
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Saved with the journey at {destinationName} when they arrive,
                  with the travelers.
                </p>
              </>
            )}
            {tiedEvent && (
              <p className="text-xs text-muted-foreground">
                The journey arrives when {tiedEvent.name} starts.
              </p>
            )}
          </div>
          {!tiedEvent && (
            <>
              {distance !== null && (
                <div className="space-y-1">
                  <Label htmlFor="journey-pace" className="text-xs">
                    Pace ({unit} {per})
                  </Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="journey-pace"
                      type="number"
                      min={0}
                      step="any"
                      value={pace}
                      onChange={(event) => setPace(event.target.value)}
                      className="h-8"
                    />
                    {suggestion !== null && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setArriveDraft(null);
                          setLengthText(String(suggestion));
                        }}
                      >
                        Use {suggestion} {lengthUnit}
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="journey-length" className="text-xs">
                  Length ({lengthUnit})
                </Label>
                <Input
                  id="journey-length"
                  type="number"
                  min={0}
                  step="any"
                  value={lengthText}
                  onChange={(event) => {
                    setArriveDraft(null);
                    setLengthText(event.target.value);
                  }}
                  className="h-8"
                />
              </div>
              <CalendarDateField
                id="journey-arrives"
                label="Arrives"
                draft={
                  arriveDraft ??
                  (arrives === null
                    ? { text: "", side: leaveDraft.side }
                    : dateDraftOf(arrives, calendar))
                }
                calendar={calendar}
                onChange={(draft) => {
                  setArriveDraft(draft);
                  const date = draftDate(draft, calendar);
                  setLengthText(
                    date === null || leaves === null
                      ? ""
                      : String(
                          lengthBetween(leaves.value, date.value, calendar),
                        ),
                  );
                }}
              />
            </>
          )}
          {problemsAlert}
          {lengthValue !== null && lengthValue < 0 && (
            <p role="alert">The journey arrives before it leaves.</p>
          )}
          <div className="space-y-1">
            <Label htmlFor="journey-name" className="text-xs">
              Event name
            </Label>
            <Input
              id="journey-name"
              value={name}
              maxLength={200}
              placeholder={`Journey to ${destinationName}`}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={
                saving ||
                problems.length > 0 ||
                arrives === null ||
                arrivalBlocked ||
                lengthValue === null ||
                lengthValue < 0
              }
              onClick={() => void save()}
            >
              Save journey
            </Button>
            <Button variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
