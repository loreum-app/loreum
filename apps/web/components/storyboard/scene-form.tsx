"use client";

import { useEffect, useState } from "react";
import type { SceneCharacterRef, SceneDraftStatus } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { X } from "lucide-react";
import { api } from "@/lib/api";
import { DRAFT_STATUSES } from "@/lib/storyboard";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { ReferenceTextarea } from "@/components/references/reference-textarea";

/** A scene as the outline shows it: everything but the prose. */
export interface OutlineScene {
  id: string;
  chapterId: string;
  title: string | null;
  sequenceNumber: number;
  description: string | null;
  styleNotes: string | null;
  wordCount: number;
  draftStatus: SceneDraftStatus;
  plotline: { id: string; name: string; slug: string } | null;
  characters: {
    entityId: string;
    role: string | null;
    isPov: boolean;
    entity: SceneCharacterRef["entity"];
  }[];
  location: { id: string; name: string; slug: string } | null;
  /** Every location, main first. */
  locations: { id: string; name: string; slug: string }[];
  /** Every plotline, main first. */
  plotlines: { id: string; name: string; slug: string }[];
  timelineEvent: { id: string; name: string; date: string } | null;
}

export interface SceneFormValues {
  title: string;
  description: string;
  draftStatus: SceneDraftStatus;
  /** Main first. */
  plotlineSlugs: string[];
  povSlugs: string[];
  /** Main first. */
  locationSlugs: string[];
  timelineEventId: string;
  characterSlugs: string[];
  styleNotes: string;
}

export function sceneFormValues(scene?: OutlineScene): SceneFormValues {
  return {
    title: scene?.title ?? "",
    description: scene?.description ?? "",
    draftStatus: scene?.draftStatus ?? "outline",
    plotlineSlugs: scene?.plotlines.map((p) => p.slug) ?? [],
    povSlugs:
      scene?.characters.filter((c) => c.isPov).map((c) => c.entity.slug) ?? [],
    locationSlugs: scene?.locations.map((l) => l.slug) ?? [],
    timelineEventId: scene?.timelineEvent?.id ?? "",
    characterSlugs:
      scene?.characters.filter((c) => !c.isPov).map((c) => c.entity.slug) ?? [],
    styleNotes: scene?.styleNotes ?? "",
  };
}

/** The PATCH body for an edit; empty fields clear their value. */
export function sceneUpdateBody(values: SceneFormValues) {
  return {
    title: values.title.trim() || null,
    description: values.description.trim() || null,
    draftStatus: values.draftStatus,
    plotlineSlugs: values.plotlineSlugs,
    povCharacterSlugs: values.povSlugs,
    locationSlugs: values.locationSlugs,
    timelineEventId: values.timelineEventId || null,
    styleNotes: values.styleNotes.trim() || null,
    characterSlugs: values.characterSlugs,
  };
}

/** The POST body for a new scene; empty fields are left out. */
export function sceneCreateBody(values: SceneFormValues) {
  return {
    title: values.title.trim() || undefined,
    description: values.description.trim() || undefined,
    draftStatus: values.draftStatus,
    plotlineSlugs: nonEmpty(values.plotlineSlugs),
    povCharacterSlugs: nonEmpty(values.povSlugs),
    locationSlugs: nonEmpty(values.locationSlugs),
    timelineEventId: values.timelineEventId || undefined,
    styleNotes: values.styleNotes.trim() || undefined,
    characterSlugs: nonEmpty(values.characterSlugs),
  };
}

const nonEmpty = (slugs: string[]) => (slugs.length ? slugs : undefined);

interface EntityOption {
  id: string;
  name: string;
  slug: string;
  type: string;
}

export interface ScenePickers {
  plotlines: { id: string; name: string; slug: string }[];
  characters: EntityOption[];
  /** Who can be in the cast besides the POV: characters and items (droids). */
  castMembers: EntityOption[];
  locations: EntityOption[];
  timelineEvents: { id: string; name: string; date: string }[];
  createEntity: (
    name: string,
    type: "CHARACTER" | "LOCATION",
    select: (slug: string) => void,
  ) => void;
  createPlotline: (name: string, select: (slug: string) => void) => void;
  createTimelineEvent: (name: string, select: (id: string) => void) => void;
}

/**
 * Options for the scene pickers, and create rows that add a new character,
 * location, plotline, or timeline event and select it. Render `dialog` once.
 */
export function useScenePickers(projectSlug: string) {
  const [entities, setEntities] = useState<EntityOption[]>([]);
  const [plotlines, setPlotlines] = useState<ScenePickers["plotlines"]>([]);
  const [timelineEvents, setTimelineEvents] = useState<
    ScenePickers["timelineEvents"]
  >([]);
  const { openCreate, dialog } = usePickerCreate(projectSlug);

  // Picker options are a convenience: if one list fails to load, its picker
  // starts empty and still offers its create row.
  useEffect(() => {
    let stale = false;
    api<EntityOption[]>(`/projects/${projectSlug}/entities`)
      .then((data) => !stale && setEntities(data))
      .catch(() => {});
    api<ScenePickers["plotlines"]>(
      `/projects/${projectSlug}/storyboard/plotlines`,
    )
      .then((data) => !stale && setPlotlines(data))
      .catch(() => {});
    api<ScenePickers["timelineEvents"]>(`/projects/${projectSlug}/timeline`)
      .then((data) => !stale && setTimelineEvents(data))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [projectSlug]);

  const pickers: ScenePickers = {
    plotlines,
    characters: entities.filter((e) => e.type === "CHARACTER"),
    castMembers: entities.filter(
      (e) => e.type === "CHARACTER" || e.type === "ITEM",
    ),
    locations: entities.filter((e) => e.type === "LOCATION"),
    timelineEvents,
    createEntity: (name, entityType, select) =>
      openCreate({
        kind: "entity",
        entityType,
        name,
        onCreated: (entity) => {
          setEntities((prev) => [...prev, entity]);
          select(entity.slug);
        },
      }),
    createPlotline: (name, select) =>
      openCreate({
        kind: "plotline",
        name,
        onCreated: (plotline) => {
          setPlotlines((prev) => [...prev, plotline]);
          select(plotline.slug);
        },
      }),
    createTimelineEvent: (name, select) =>
      openCreate({
        kind: "timeline-event",
        name,
        onCreated: (event) => {
          setTimelineEvents((prev) => [...prev, event]);
          select(event.id);
        },
      }),
  };
  return { pickers, dialog };
}

/** Fields of a scene's outline, for adding a scene or editing one. */
export function SceneForm({
  projectSlug,
  idPrefix,
  values,
  onChange,
  pickers,
  onSubmit,
  onCancel,
  submitLabel,
  submitting,
}: {
  projectSlug: string;
  /** Keeps label ids unique when several forms are open. */
  idPrefix: string;
  values: SceneFormValues;
  onChange: (values: SceneFormValues) => void;
  pickers: ScenePickers;
  onSubmit: () => void;
  onCancel: () => void;
  submitLabel: string;
  submitting: boolean;
}) {
  const set = <K extends keyof SceneFormValues>(
    key: K,
    value: SceneFormValues[K],
  ) => onChange({ ...values, [key]: value });
  const id = (field: string) => `${idPrefix}-${field}`;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
        <div className="space-y-1.5">
          <Label htmlFor={id("title")}>Title</Label>
          <Input
            id={id("title")}
            value={values.title}
            onChange={(e) => set("title", e.target.value)}
            placeholder="Untitled scene"
            autoFocus
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("status")}>Draft status</Label>
          <Select
            value={values.draftStatus}
            onValueChange={(v) =>
              v && set("draftStatus", v as SceneDraftStatus)
            }
          >
            <SelectTrigger id={id("status")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DRAFT_STATUSES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={id("description")}>Description</Label>
        <ReferenceTextarea
          id={id("description")}
          projectSlug={projectSlug}
          value={values.description}
          onValueChange={(v) => set("description", v)}
          rows={2}
          placeholder="What happens in this scene"
        />
      </div>
      <ChipPicker
        label="POV characters"
        selected={values.povSlugs}
        options={pickers.characters}
        onChange={(slugs) => set("povSlugs", slugs)}
        addLabel="Add POV character..."
        searchLabel="Search characters..."
        createLabel="New character"
        onCreate={(name, add) => pickers.createEntity(name, "CHARACTER", add)}
      />
      <ChipPicker
        label="Locations"
        hint="The first is the main location."
        selected={values.locationSlugs}
        options={pickers.locations}
        onChange={(slugs) => set("locationSlugs", slugs)}
        addLabel="Add location..."
        searchLabel="Search locations..."
        createLabel="New location"
        onCreate={(name, add) => pickers.createEntity(name, "LOCATION", add)}
      />
      <ChipPicker
        label="Plotlines"
        hint="The first is the main plotline."
        selected={values.plotlineSlugs}
        options={pickers.plotlines}
        onChange={(slugs) => set("plotlineSlugs", slugs)}
        addLabel="Add plotline..."
        searchLabel="Search plotlines..."
        createLabel="New plotline"
        onCreate={(name, add) => pickers.createPlotline(name, add)}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Timeline event</Label>
          <Combobox
            options={pickers.timelineEvents.map((e) => ({
              value: e.id,
              label: e.name,
              sublabel: e.date,
            }))}
            value={values.timelineEventId}
            onValueChange={(v) => set("timelineEventId", v)}
            placeholder="None"
            searchPlaceholder="Search events..."
            createLabel="New timeline event"
            onCreate={(name) =>
              pickers.createTimelineEvent(name, (eventId) =>
                set("timelineEventId", eventId),
              )
            }
          />
        </div>
      </div>
      <ChipPicker
        label="Characters"
        selected={values.characterSlugs}
        options={pickers.castMembers}
        exclude={values.povSlugs}
        onChange={(slugs) => set("characterSlugs", slugs)}
        addLabel="Add character or item..."
        searchLabel="Search characters and items..."
        createLabel="New character"
        onCreate={(name, add) => pickers.createEntity(name, "CHARACTER", add)}
      />
      <div className="space-y-1.5">
        <Label htmlFor={id("style")}>Style notes</Label>
        <ReferenceTextarea
          id={id("style")}
          projectSlug={projectSlug}
          value={values.styleNotes}
          onValueChange={(v) => set("styleNotes", v)}
          rows={2}
          placeholder="Scene-specific style guidance"
        />
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={submitting}>
          {submitting ? "Saving..." : submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * A list of chosen records as removable chips, with a picker that adds one.
 * The order is kept: a list whose first entry is the main one shows it first.
 */
function ChipPicker({
  label,
  hint,
  selected,
  options,
  exclude = [],
  onChange,
  addLabel,
  searchLabel,
  createLabel,
  onCreate,
}: {
  label: string;
  hint?: string;
  selected: string[];
  options: { slug: string; name: string }[];
  /** Slugs the picker doesn't offer, such as the POV in the cast. */
  exclude?: string[];
  onChange: (slugs: string[]) => void;
  addLabel: string;
  searchLabel: string;
  createLabel: string;
  onCreate: (name: string, add: (slug: string) => void) => void;
}) {
  const add = (slug: string) =>
    slug && !selected.includes(slug) && onChange([...selected, slug]);
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex flex-wrap items-center gap-1.5">
        {selected.map((slug) => {
          const name = options.find((o) => o.slug === slug)?.name ?? slug;
          return (
            <span
              key={slug}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs"
            >
              {name}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => onChange(selected.filter((s) => s !== slug))}
              >
                <X aria-hidden className="size-3" />
              </button>
            </span>
          );
        })}
        <Combobox
          options={options
            .filter(
              (o) => !selected.includes(o.slug) && !exclude.includes(o.slug),
            )
            .map((o) => ({ value: o.slug, label: o.name }))}
          value=""
          onValueChange={add}
          placeholder={addLabel}
          searchPlaceholder={searchLabel}
          createLabel={createLabel}
          onCreate={(name) => onCreate(name, add)}
        />
      </div>
      {hint && selected.length > 1 && (
        <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}
