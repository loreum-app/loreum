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
  timelineEvent: { id: string; name: string; date: string } | null;
}

export interface SceneFormValues {
  title: string;
  description: string;
  draftStatus: SceneDraftStatus;
  plotlineSlug: string;
  povSlug: string;
  locationSlug: string;
  timelineEventId: string;
  characterSlugs: string[];
  styleNotes: string;
}

export function sceneFormValues(scene?: OutlineScene): SceneFormValues {
  return {
    title: scene?.title ?? "",
    description: scene?.description ?? "",
    draftStatus: scene?.draftStatus ?? "outline",
    plotlineSlug: scene?.plotline?.slug ?? "",
    povSlug: scene?.characters.find((c) => c.isPov)?.entity.slug ?? "",
    locationSlug: scene?.location?.slug ?? "",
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
    plotlineSlug: values.plotlineSlug || null,
    povCharacterSlug: values.povSlug || null,
    locationSlug: values.locationSlug || null,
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
    plotlineSlug: values.plotlineSlug || undefined,
    povCharacterSlug: values.povSlug || undefined,
    locationSlug: values.locationSlug || undefined,
    timelineEventId: values.timelineEventId || undefined,
    styleNotes: values.styleNotes.trim() || undefined,
    characterSlugs: values.characterSlugs.length
      ? values.characterSlugs
      : undefined,
  };
}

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
  const addCharacter = (slug: string) =>
    slug &&
    !values.characterSlugs.includes(slug) &&
    set("characterSlugs", [...values.characterSlugs, slug]);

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
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>POV character</Label>
          <Combobox
            options={pickers.characters.map((e) => ({
              value: e.slug,
              label: e.name,
            }))}
            value={values.povSlug}
            onValueChange={(v) => set("povSlug", v)}
            placeholder="None"
            searchPlaceholder="Search characters..."
            createLabel="New character"
            onCreate={(name) =>
              pickers.createEntity(name, "CHARACTER", (slug) =>
                set("povSlug", slug),
              )
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label>Location</Label>
          <Combobox
            options={pickers.locations.map((e) => ({
              value: e.slug,
              label: e.name,
            }))}
            value={values.locationSlug}
            onValueChange={(v) => set("locationSlug", v)}
            placeholder="None"
            searchPlaceholder="Search locations..."
            createLabel="New location"
            onCreate={(name) =>
              pickers.createEntity(name, "LOCATION", (slug) =>
                set("locationSlug", slug),
              )
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label>Plotline</Label>
          <Combobox
            options={pickers.plotlines.map((p) => ({
              value: p.slug,
              label: p.name,
            }))}
            value={values.plotlineSlug}
            onValueChange={(v) => set("plotlineSlug", v)}
            placeholder="None"
            searchPlaceholder="Search plotlines..."
            createLabel="New plotline"
            onCreate={(name) =>
              pickers.createPlotline(name, (slug) => set("plotlineSlug", slug))
            }
          />
        </div>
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
      <div className="space-y-1.5">
        <Label>Characters</Label>
        <div className="flex flex-wrap items-center gap-1.5">
          {values.characterSlugs.map((slug) => {
            const name =
              pickers.castMembers.find((c) => c.slug === slug)?.name ?? slug;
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
                  onClick={() =>
                    set(
                      "characterSlugs",
                      values.characterSlugs.filter((s) => s !== slug),
                    )
                  }
                >
                  <X aria-hidden className="size-3" />
                </button>
              </span>
            );
          })}
          <Combobox
            options={pickers.castMembers
              .filter(
                (c) =>
                  c.slug !== values.povSlug &&
                  !values.characterSlugs.includes(c.slug),
              )
              .map((c) => ({ value: c.slug, label: c.name }))}
            value=""
            onValueChange={addCharacter}
            placeholder="Add character or item..."
            searchPlaceholder="Search characters and items..."
            createLabel="New character"
            onCreate={(name) =>
              pickers.createEntity(name, "CHARACTER", addCharacter)
            }
          />
        </div>
      </div>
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
