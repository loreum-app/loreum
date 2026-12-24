"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlert, Hexagon, Trash2, X } from "lucide-react";
import {
  MAP_REGION_COLORS,
  MAX_MAP_REGION_NAME_LENGTH,
  MIN_REGION_POINTS,
  type GalaxyCalendar,
  type MapLayer,
  type MapRegion,
  type MapRegionInput,
  type TimelineEvent,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Combobox } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import {
  REGION_COLOR_LABELS,
  REGION_COLOR_VALUES,
} from "@/lib/maps/region-colors";
import { shapeAfter, shapeAt } from "@/lib/maps/region-shapes";
import { startName } from "@/lib/maps/region-starts";
import { cn } from "@/lib/utils";
import { LayerSelect } from "./layer-select";
import { listed, RegionTimes } from "./region-times";
import type { RegionEditor } from "./use-region-editor";

/** A place or organization a region can belong to. */
export type RegionOwner = NonNullable<MapRegion["entity"]>;

/** Changes to a map's regions. Each promise rejects with what went wrong. */
export interface RegionEditing {
  owners: RegionOwner[];
  /** The world's events, where borders can change. */
  events: TimelineEvent[];
  /** Saves every region given, or none, as one change. */
  onSave: (regions: MapRegionInput[]) => Promise<void>;
  onDelete: (regionId: string) => Promise<void>;
}

function PanelHeading({
  children,
  onClose,
}: {
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
        {children}
      </h2>
      <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}

function RegionMark({ color }: { color: string }) {
  return (
    <Hexagon
      aria-hidden
      className="size-4 shrink-0"
      style={{ color, fill: `color-mix(in oklab, ${color} 25%, transparent)` }}
    />
  );
}

/** A selected region as a reader sees it: its name and its record. */
export function RegionDetails({
  region,
  entityHref,
  onClose,
}: {
  region: MapRegion;
  entityHref: (slug: string, type: RegionOwner["type"]) => string | null;
  onClose: () => void;
}) {
  const href =
    region.entity && entityHref(region.entity.slug, region.entity.type);
  return (
    <section aria-label={region.name} className="space-y-2">
      <PanelHeading onClose={onClose}>
        <RegionMark color={REGION_COLOR_VALUES[region.color]} />
        <span className="break-words">{region.name}</span>
      </PanelHeading>
      {region.entity && (
        <p>
          {href ? (
            <Link href={href} className="font-medium hover:underline">
              {region.entity.name}
            </Link>
          ) : (
            <span className="font-medium">{region.entity.name}</span>
          )}
        </p>
      )}
    </section>
  );
}

export interface RegionPanelProps {
  editor: RegionEditor;
  region: MapRegion;
  editing: RegionEditing;
  layers: readonly MapLayer[];
  entityHref: (slug: string, type: RegionOwner["type"]) => string | null;
  calendar: GalaxyCalendar;
  /** The slider's range before it grew to reach the region's changes. */
  range: { start: number; end: number } | null;
  step: number;
  at: number;
  onAt: (at: number) => void;
}

/**
 * The selected region while editing. Nothing is saved until Save, which sends
 * it together with the neighbors its shared borders changed; Cancel drops
 * every change.
 */
export function RegionPanel({
  editor,
  region,
  editing,
  layers,
  entityHref,
  calendar,
  range,
  step,
  at,
  onAt,
}: RegionPanelProps) {
  const [saving, setSaving] = useState(false);
  // `afterNotice` is set when the save went out with the notice about someone
  // else's change already shown, so the notice doesn't explain the failure.
  const [error, setError] = useState<{
    message: string;
    afterNotice: boolean;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  // The name of a new region is selected once, ready to be typed over.
  const named = useRef(false);
  const { isNew, dirty, neighbors, deleted, changedElsewhere } = editor;
  const isDeleted = deleted.includes(region);
  const change = (fields: Partial<MapRegion>) =>
    editor.change([{ ...region, ...fields }]);
  const href =
    region.entity && entityHref(region.entity.slug, region.entity.type);
  const shape = shapeAt(region, at);

  const save = async () => {
    const afterNotice = deleted.length > 0 || changedElsewhere.length > 0;
    setSaving(true);
    setError(null);
    try {
      await editor.save(editing.onSave);
    } catch (failure) {
      setError({
        message:
          failure instanceof Error
            ? failure.message
            : "Couldn't save the region.",
        afterNotice,
      });
    } finally {
      setSaving(false);
    }
  };

  const nothingSaved = error ? ", so nothing was saved. Save again" : ". Save";

  return (
    <section
      aria-label={isNew ? "New region" : "Region"}
      className="space-y-3 rounded-lg border p-3"
    >
      <PanelHeading onClose={() => editor.leave(editor.close)}>
        <RegionMark color={REGION_COLOR_VALUES[region.color]} />
        {isNew ? "New region" : "Region"}
        {dirty && (
          <span className="font-normal text-muted-foreground">Not saved</span>
        )}
      </PanelHeading>

      <div className="space-y-1">
        <Label htmlFor="map-region-name" className="text-xs">
          Name
        </Label>
        <Input
          id="map-region-name"
          value={region.name}
          maxLength={MAX_MAP_REGION_NAME_LENGTH}
          autoFocus={isNew}
          aria-invalid={!region.name.trim()}
          onFocus={(event) => {
            if (!isNew || named.current) return;
            named.current = true;
            event.target.select();
          }}
          onChange={(event) => change({ name: event.target.value })}
        />
      </div>

      <div role="group" aria-label="Color" className="flex flex-wrap gap-1.5">
        {MAP_REGION_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={REGION_COLOR_LABELS[color]}
            title={REGION_COLOR_LABELS[color]}
            aria-pressed={region.color === color}
            className={cn(
              "size-6 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring",
              region.color === color &&
                "ring-2 ring-foreground ring-offset-2 ring-offset-card",
            )}
            style={{ backgroundColor: REGION_COLOR_VALUES[color] }}
            onClick={() => change({ color })}
          />
        ))}
      </div>

      {layers.length > 0 && (
        <LayerSelect
          id="map-region-layer"
          label="Layer"
          layers={layers}
          value={region.layerId}
          onChange={(layerId) => change({ layerId })}
        />
      )}

      <div className="space-y-1">
        <Label htmlFor="map-region-owner" className="text-xs">
          Belongs to
        </Label>
        <Combobox
          id="map-region-owner"
          options={editing.owners.map((owner) => ({
            value: owner.slug,
            label: owner.name,
            sublabel: owner.type === "LOCATION" ? "Location" : "Organization",
          }))}
          value={region.entity?.slug ?? ""}
          onValueChange={(slug) =>
            change({
              entity:
                editing.owners.find((owner) => owner.slug === slug) ?? null,
            })
          }
          placeholder="Choose a location or organization"
          searchPlaceholder="Search locations and organizations..."
          clearLabel="Belongs to nothing"
        />
        {region.entity && href && (
          <Link href={href} className="text-xs text-primary hover:underline">
            Open {region.entity.name}
          </Link>
        )}
      </div>

      <RegionTimes
        editor={editor}
        region={region}
        events={editing.events}
        calendar={calendar}
        range={range}
        step={step}
        at={at}
        onAt={onAt}
      />

      <p className="text-xs text-muted-foreground">
        {shape && region.shapes.length > 1 && (
          <>
            You are editing the borders from {startName(shape, calendar)}{" "}
            {untilPhrase(region, shape, calendar)}.{" "}
          </>
        )}
        {shape?.points.length
          ? "Drag a corner to move it. Drag a small circle between two corners to add one. Double-click a corner to remove it."
          : "The region isn't on the map at this time."}
      </p>
      {neighbors.length > 0 && (
        <p className="flex gap-1.5">
          <CircleAlert
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <span>
            Also changes{" "}
            {neighbors.map((neighbor, index) => (
              <span key={neighbor.id}>
                {index > 0 && (index === neighbors.length - 1 ? " and " : ", ")}
                <span className="font-medium">{neighbor.name}</span>
              </span>
            ))}
            , along the shared border.
          </span>
        </p>
      )}
      {error?.afterNotice ? (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      ) : deleted.length > 0 ? (
        <p role="alert" className="text-destructive">
          {listed(deleted.map(({ name }) => name))}{" "}
          {deleted.length === 1 ? "was" : "were"} deleted while you were editing
          {nothingSaved} to{" "}
          {isDeleted
            ? `add ${region.name} back as a new region.`
            : "save the other changes."}
        </p>
      ) : changedElsewhere.length > 0 ? (
        <p role="alert" className="text-destructive">
          The borders of {listed(changedElsewhere.map(({ name }) => name))} were
          changed while you were editing{nothingSaved} to replace that change
          with yours, or press Cancel to keep it.
        </p>
      ) : (
        error && (
          <p role="alert" className="text-destructive">
            {error.message}
          </p>
        )
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={saving || !dirty || !region.name.trim()}
          onClick={() => void save()}
        >
          {saving ? "Saving..." : isNew ? "Save region" : "Save changes"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={editor.close}
        >
          Cancel
        </Button>
        {!isNew && !isDeleted && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto text-destructive hover:text-destructive"
            disabled={saving}
            onClick={() => setDeleting(true)}
          >
            <Trash2 />
            Delete
          </Button>
        )}
      </div>
      <ConfirmDeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete "${region.name}"?`}
        description={`You can undo this, or restore the region from History.${
          neighbors.length > 0
            ? ` Your unsaved changes to ${listed(neighbors.map(({ name }) => name))} are discarded.`
            : ""
        }`}
        confirmLabel="Delete region"
        onConfirm={async () => {
          await editing.onDelete(region.id);
          editor.close();
        }}
      />
    </section>
  );
}

function untilPhrase(
  region: MapRegion,
  shape: MapRegion["shapes"][number],
  calendar: GalaxyCalendar,
): string {
  const following = shapeAfter(region, shape);
  return following ? `until ${startName(following, calendar)}` : "on";
}

/** Starts drawing a region, and how its borders meet its neighbors'. */
export function RegionTools({
  editor,
  busy,
  onDraw,
}: {
  editor: RegionEditor;
  /** Why drawing can't start now, or null when it can. */
  busy: string | null;
  onDraw: () => void;
}) {
  return (
    <section aria-label="Regions" className="space-y-2">
      <h2 className="text-sm font-semibold">Regions</h2>
      {editor.drawing ? (
        <Button variant="outline" size="sm" onClick={editor.close}>
          <X />
          Stop drawing
        </Button>
      ) : (
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={onDraw}
          >
            <Hexagon />
            Draw a region
          </Button>
          {busy && <p className="text-xs text-muted-foreground">{busy}</p>}
        </>
      )}
      <ToolOption
        id="map-region-snap"
        label="Snap to neighboring regions"
        hint="Corners join the borders next to them, and a new region follows a border between two points on it. Hold Alt to place a corner freely."
        checked={editor.snapping}
        onChange={editor.setSnapping}
      />
      <ToolOption
        id="map-region-link"
        label="Move shared borders together"
        hint="When you move a corner that regions share, it moves in all of them, for the same part of the story."
        checked={editor.linked}
        onChange={editor.setLinked}
      />
    </section>
  );
}

function ToolOption({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        aria-describedby={`${id}-hint`}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <div>
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-hint`} className="mt-0.5 text-xs text-muted-foreground">
          {hint}
        </p>
      </div>
    </div>
  );
}

/**
 * What to do while a region is being drawn, with its keys: Enter closes it,
 * Backspace takes back a corner, and Escape stops.
 */
export function DrawingHint({
  corners,
  onFinish,
  onTakeBack,
  onStop,
}: {
  corners: number;
  onFinish: () => void;
  onTakeBack: () => void;
  onStop: () => void;
}) {
  const canFinish = corners >= MIN_REGION_POINTS;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, [contenteditable]")) return;
      // Enter on a button or link is a press of that button.
      if (event.key === "Enter" && canFinish && !target?.closest("button, a")) {
        onFinish();
      } else if (event.key === "Backspace") {
        onTakeBack();
      } else if (event.key === "Escape") {
        onStop();
      } else {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <p
      role="status"
      className="pointer-events-none absolute bottom-3 left-3 mr-16 rounded-lg border bg-card px-3 py-2 text-sm"
    >
      {canFinish
        ? "Click the first corner or press Enter to finish."
        : "Click each corner of the region."}{" "}
      Backspace removes the last corner, and Escape cancels.
    </p>
  );
}
