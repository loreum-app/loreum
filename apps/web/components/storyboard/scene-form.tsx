"use client";

import { useEffect, useState } from "react";
import type {
  SceneCharacterRef,
  SceneDraftStatus,
  WorkFormat,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { api } from "@/lib/api";
import { DRAFT_STATUSES } from "@/lib/storyboard";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { EditConflicts } from "@/components/workspace/edit-conflicts";
import type { ConflictWords, OpenConflict } from "@/lib/live/use-meanwhile";
import {
  CastField,
  DescriptionField,
  LocationsField,
  PlotlinesField,
  StyleNotesField,
  TimelineEventField,
  TitleField,
} from "./scene-fields";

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

/**
 * Someone in the scene: a character, or an item such as a droid. `rowId` is
 * the slug, so what two people change merges person by person.
 */
export interface CastChoice {
  rowId: string;
  isPov: boolean;
}

export interface SceneFormValues {
  title: string;
  description: string;
  draftStatus: SceneDraftStatus;
  /** Main first. */
  plotlineSlugs: string[];
  /** Everyone in the scene, by slug. */
  cast: CastChoice[];
  /** Main first. */
  locationSlugs: string[];
  timelineEventId: string;
  styleNotes: string;
}

const bySlug = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The scene's cast in the order the form and the outline show it. */
export function castOf(
  scene: Pick<OutlineScene, "characters">,
): OutlineScene["characters"] {
  return [...scene.characters].sort((a, b) =>
    bySlug(a.entity.slug, b.entity.slug),
  );
}

export function sceneFormValues(scene?: OutlineScene): SceneFormValues {
  return {
    title: scene?.title ?? "",
    description: scene?.description ?? "",
    draftStatus: scene?.draftStatus ?? "outline",
    plotlineSlugs: scene?.plotlines.map((p) => p.slug) ?? [],
    cast: scene
      ? castOf(scene).map(({ entity, isPov }) => ({
          rowId: entity.slug,
          isPov,
        }))
      : [],
    locationSlugs: scene?.locations.map((l) => l.slug) ?? [],
    timelineEventId: scene?.timelineEvent?.id ?? "",
    styleNotes: scene?.styleNotes ?? "",
  };
}

/**
 * Values that 0.18.0 or an earlier version kept as a draft, when the POV
 * characters were a field of their own, in today's shape.
 */
export function upgradeSceneValues(values: unknown): unknown {
  if (values === null || typeof values !== "object" || "cast" in values)
    return values;
  const { povSlugs, characterSlugs, ...rest } = values as {
    povSlugs?: unknown;
    characterSlugs?: unknown;
  };
  if (!isSlugs(povSlugs) || !isSlugs(characterSlugs)) return values;
  const cast: CastChoice[] = [...new Set([...povSlugs, ...characterSlugs])]
    .sort(bySlug)
    .map((slug) => ({ rowId: slug, isPov: povSlugs.includes(slug) }));
  return { ...rest, cast };
}

const isSlugs = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((slug) => typeof slug === "string");

/** The cast as the API takes it: the POV characters, and everyone else. */
function castBody(cast: CastChoice[]) {
  const slugs = (isPov: boolean) =>
    cast.filter((choice) => choice.isPov === isPov).map((c) => c.rowId);
  return { povCharacterSlugs: slugs(true), characterSlugs: slugs(false) };
}

/**
 * The PATCH body for an edit of these fields; empty ones clear their value.
 * The two lists of the cast are always sent together, since taking someone
 * out of one can put them in the other.
 */
export function sceneUpdateBody({
  title,
  description,
  draftStatus,
  plotlineSlugs,
  cast,
  locationSlugs,
  timelineEventId,
  styleNotes,
}: Partial<SceneFormValues>) {
  return {
    ...(title !== undefined && { title: title.trim() || null }),
    ...(description !== undefined && {
      description: description.trim() || null,
    }),
    ...(draftStatus !== undefined && { draftStatus }),
    ...(plotlineSlugs !== undefined && { plotlineSlugs }),
    ...(cast !== undefined && castBody(cast)),
    ...(locationSlugs !== undefined && { locationSlugs }),
    ...(timelineEventId !== undefined && {
      timelineEventId: timelineEventId || null,
    }),
    ...(styleNotes !== undefined && { styleNotes: styleNotes.trim() || null }),
  };
}

/** What the fields of a scene's update are called in the scene. */
export const SCENE_NAMES = {
  plotlineSlugs: "plotlines",
  povCharacterSlugs: "characters",
  characterSlugs: "characters",
  locationSlugs: "locations",
  timelineEventId: "timelineEvent",
};

const SCENE_LABELS: Record<keyof SceneFormValues, string> = {
  title: "Title",
  description: "Description",
  draftStatus: "Draft status",
  plotlineSlugs: "Plotlines",
  cast: "Characters",
  locationSlugs: "Locations",
  timelineEventId: "Timeline event",
  styleNotes: "Style notes",
};

export function sceneConflictWords(pickers: ScenePickers): ConflictWords {
  const nameIn = (options: PickerOption[], slug: string) =>
    options.find((o) => o.slug === slug)?.name ?? slug;
  const namesIn = (options: PickerOption[], slugs: unknown) =>
    (slugs as string[]).map((slug) => nameIn(options, slug)).join(", ") ||
    undefined;
  return {
    label: ([field, slug]) => {
      const label = SCENE_LABELS[field as keyof SceneFormValues];
      return slug === undefined
        ? label
        : `${label}: ${nameIn(pickers.castMembers, slug)}`;
    },
    show: ([field], value) => {
      switch (field) {
        case "draftStatus":
          return DRAFT_STATUSES.find((s) => s.value === value)?.label;
        case "plotlineSlugs":
          return namesIn(pickers.plotlines, value);
        case "locationSlugs":
          return namesIn(pickers.locations, value);
        case "timelineEventId":
          return pickers.timelineEvents.find((event) => event.id === value)
            ?.name;
        case "cast":
          return value === undefined
            ? undefined
            : (value as CastChoice).isPov
              ? "POV"
              : "Not POV";
      }
    },
  };
}

/** The POST body for a new scene; empty fields are left out. */
export function sceneCreateBody(values: SceneFormValues) {
  const { povCharacterSlugs, characterSlugs } = castBody(values.cast);
  return {
    title: values.title.trim() || undefined,
    description: values.description.trim() || undefined,
    draftStatus: values.draftStatus,
    plotlineSlugs: nonEmpty(values.plotlineSlugs),
    povCharacterSlugs: nonEmpty(povCharacterSlugs),
    locationSlugs: nonEmpty(values.locationSlugs),
    timelineEventId: values.timelineEventId || undefined,
    styleNotes: values.styleNotes.trim() || undefined,
    characterSlugs: nonEmpty(characterSlugs),
  };
}

const nonEmpty = (slugs: string[]) => (slugs.length ? slugs : undefined);

interface PickerOption {
  id: string;
  name: string;
  slug: string;
}

interface EntityOption extends PickerOption {
  type: string;
}

export interface ScenePickers {
  plotlines: PickerOption[];
  /** Who can be a POV. */
  characters: PickerOption[];
  /** Who can be in the scene: characters and items (droids). */
  castMembers: PickerOption[];
  locations: PickerOption[];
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
 * The options load once `needed`. What `scene` has chosen is among them from
 * the start, so the form shows its names while they load.
 */
export function useScenePickers(
  projectSlug: string,
  needed = true,
  scene?: OutlineScene,
) {
  const [entities, setEntities] = useState<EntityOption[]>([]);
  const [plotlines, setPlotlines] = useState<ScenePickers["plotlines"]>([]);
  const [timelineEvents, setTimelineEvents] = useState<
    ScenePickers["timelineEvents"]
  >([]);
  const { openCreate, dialog } = usePickerCreate(projectSlug);

  // Picker options are a convenience: if one list fails to load, its picker
  // starts empty and still offers its create row.
  useEffect(() => {
    if (!needed) return;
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
  }, [projectSlug, needed]);

  const cast = scene?.characters.map((c) => c.entity) ?? [];
  const event = scene?.timelineEvent;
  const pickers: ScenePickers = {
    plotlines: withChosen(plotlines, scene?.plotlines),
    characters: withChosen(
      entities.filter((e) => e.type === "CHARACTER"),
      cast.filter((e) => e.type === "CHARACTER"),
    ),
    castMembers: withChosen(
      entities.filter((e) => e.type === "CHARACTER" || e.type === "ITEM"),
      cast,
    ),
    locations: withChosen(
      entities.filter((e) => e.type === "LOCATION"),
      scene?.locations,
    ),
    timelineEvents: withChosen(timelineEvents, event ? [event] : []),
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

/** The options, with the chosen ones that aren't among them. */
function withChosen<T extends { id: string }>(
  options: T[],
  chosen: T[] = [],
): T[] {
  const missing = chosen.filter((c) => !options.some((o) => o.id === c.id));
  return missing.length ? [...options, ...missing] : options;
}

/** All fields of a scene's outline, for adding a scene or editing one. */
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
  conflicts = [],
  format,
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
  /** What someone else changed too since the form opened. */
  conflicts?: OpenConflict[];
  /** The format of the scene's work. */
  format: WorkFormat;
}) {
  const field = <K extends keyof SceneFormValues>(key: K) => ({
    id: `${idPrefix}-${key}`,
    value: values[key],
    onChange: (value: SceneFormValues[K]) =>
      onChange({ ...values, [key]: value }),
  });
  const status = field("draftStatus");

  return (
    <form
      // Its columns follow the width of the form, which can be a side panel.
      className="@container space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="grid gap-4 @md:grid-cols-[minmax(0,1fr)_11rem]">
        <TitleField {...field("title")} />
        <div className="space-y-1.5">
          <Label htmlFor={status.id}>Draft status</Label>
          <Select
            items={DRAFT_STATUSES}
            value={status.value}
            onValueChange={(v) => v && status.onChange(v as SceneDraftStatus)}
          >
            <SelectTrigger id={status.id} className="w-full">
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
      <DescriptionField {...field("description")} projectSlug={projectSlug} />
      <CastField {...field("cast")} pickers={pickers} format={format} />
      <LocationsField {...field("locationSlugs")} pickers={pickers} />
      <PlotlinesField {...field("plotlineSlugs")} pickers={pickers} />
      <TimelineEventField {...field("timelineEventId")} pickers={pickers} />
      <StyleNotesField {...field("styleNotes")} projectSlug={projectSlug} />
      <EditConflicts conflicts={conflicts} />
      <div className="flex gap-2">
        <Button type="submit" disabled={submitting || conflicts.length > 0}>
          {submitting ? "Saving..." : submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
