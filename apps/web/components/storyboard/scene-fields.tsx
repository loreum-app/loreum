"use client";

import { useState } from "react";
import { WORK_FORMAT_RULES, type WorkFormat } from "@loreum/types";
import { Combobox } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ChipPicker } from "@/components/chip-picker";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { cn } from "@/lib/utils";
import type { CastChoice, ScenePickers } from "./scene-form";

/*
 * The fields of a scene's outline. The Work page shows them together in
 * SceneForm, and the scene's own page opens each one by itself.
 */

interface FieldProps<T> {
  id: string;
  value: T;
  onChange: (value: T) => void;
}

export function TitleField({ id, value, onChange }: FieldProps<string>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Title</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Untitled scene"
        autoFocus
      />
    </div>
  );
}

function TextField({
  id,
  value,
  onChange,
  projectSlug,
  label,
  placeholder,
}: FieldProps<string> & {
  projectSlug: string;
  label: string;
  placeholder: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <ReferenceTextarea
        id={id}
        projectSlug={projectSlug}
        value={value}
        onValueChange={onChange}
        rows={2}
        placeholder={placeholder}
      />
    </div>
  );
}

export function DescriptionField(
  props: FieldProps<string> & { projectSlug: string },
) {
  return (
    <TextField
      {...props}
      label="Description"
      placeholder="What happens in this scene"
    />
  );
}

export function StyleNotesField(
  props: FieldProps<string> & { projectSlug: string },
) {
  return (
    <TextField
      {...props}
      label="Style notes"
      placeholder="Scene-specific style guidance"
    />
  );
}

type PickerFieldProps<T> = FieldProps<T> & { pickers: ScenePickers };

/**
 * Who is in the scene. A character can be marked as the POV where the work's
 * format has one. In another format only a mark that the scene already has is
 * shown, so it can be taken off.
 */
export function CastField({
  id,
  value,
  onChange,
  pickers,
  format,
}: PickerFieldProps<CastChoice[]> & { format: WorkFormat }) {
  const [openedWith] = useState(value);
  const find = (cast: CastChoice[], slug: string) =>
    cast.find((choice) => choice.rowId === slug);

  const offersPov = (slug: string) =>
    find(value, slug)?.isPov ||
    (pickers.characters.some((character) => character.slug === slug) &&
      (WORK_FORMAT_RULES[format].pov ||
        find(openedWith, slug)?.isPov === true));

  return (
    <ChipPicker
      id={id}
      label="Characters"
      selected={value.map((choice) => choice.rowId)}
      options={pickers.castMembers}
      onChange={(slugs) =>
        onChange(
          slugs.map(
            (slug) => find(value, slug) ?? { rowId: slug, isPov: false },
          ),
        )
      }
      chipAction={({ slug, name }) =>
        offersPov(slug) && (
          <PovToggle
            name={name}
            pressed={find(value, slug)?.isPov ?? false}
            onToggle={(isPov) =>
              onChange(
                value.map((choice) =>
                  choice.rowId === slug ? { ...choice, isPov } : choice,
                ),
              )
            }
          />
        )
      }
      addLabel="Add character or item..."
      searchLabel="Search characters and items..."
      createLabel="New character"
      onCreate={(name, add) => pickers.createEntity(name, "CHARACTER", add)}
    />
  );
}

function PovToggle({
  name,
  pressed,
  onToggle,
}: {
  name: string;
  pressed: boolean;
  onToggle: (pressed: boolean) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={`POV: ${name}`}
      title="Point of view"
      onClick={() => onToggle(!pressed)}
      className={cn(
        "ml-0.5 rounded-md border px-1 text-[10px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring",
        pressed
          ? "border-primary bg-primary text-primary-foreground"
          : "border-dashed border-muted-foreground/60 text-muted-foreground hover:border-foreground hover:text-foreground",
      )}
    >
      POV
    </button>
  );
}

export function LocationsField({
  id,
  value,
  onChange,
  pickers,
}: PickerFieldProps<string[]>) {
  return (
    <ChipPicker
      id={id}
      label="Locations"
      hint="The first is the main location."
      selected={value}
      options={pickers.locations}
      onChange={onChange}
      addLabel="Add location..."
      searchLabel="Search locations..."
      createLabel="New location"
      onCreate={(name, add) => pickers.createEntity(name, "LOCATION", add)}
    />
  );
}

export function PlotlinesField({
  id,
  value,
  onChange,
  pickers,
}: PickerFieldProps<string[]>) {
  return (
    <ChipPicker
      id={id}
      label="Plotlines"
      hint="The first is the main plotline."
      selected={value}
      options={pickers.plotlines}
      onChange={onChange}
      addLabel="Add plotline..."
      searchLabel="Search plotlines..."
      createLabel="New plotline"
      onCreate={(name, add) => pickers.createPlotline(name, add)}
    />
  );
}

export function TimelineEventField({
  id,
  value,
  onChange,
  pickers,
}: PickerFieldProps<string>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Timeline event</Label>
      <Combobox
        id={id}
        options={pickers.timelineEvents.map((event) => ({
          value: event.id,
          label: event.name,
          sublabel: event.date,
        }))}
        value={value}
        onValueChange={onChange}
        placeholder="None"
        searchPlaceholder="Search events..."
        createLabel="New timeline event"
        onCreate={(name) => pickers.createTimelineEvent(name, onChange)}
      />
    </div>
  );
}
