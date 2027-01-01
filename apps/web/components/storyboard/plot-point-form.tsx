"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { PLOT_STRUCTURE_LIMITS, type Scene, type Work } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@loreum/ui/collapsible";
import { Combobox, type ComboboxOption } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { Textarea } from "@loreum/ui/textarea";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { api } from "@/lib/api";
import { INVALID_POSITION, positionFrom } from "@/lib/plotlines/places";
import { EditConflicts } from "@/components/workspace/edit-conflicts";
import type { OpenConflict } from "@/lib/live/use-meanwhile";

export interface EntityOption {
  id: string;
  name: string;
  slug: string;
  type: string;
}

export interface TimelineOption {
  id: string;
  name: string;
  date: string;
}

const PLOT_POINT_TYPES = [
  "hook",
  "inciting incident",
  "first plot point",
  "rising action",
  "midpoint",
  "second plot point",
  "crisis",
  "climax",
  "resolution",
  "denouement",
];

export interface PointFormValues {
  title: string;
  description: string;
  label: string;
  entitySlugs: string[];
  locationSlug: string;
  timelineEventId: string;
  sceneId: string;
  guidance: string;
  /** The usual position in percent, as typed. */
  position: string;
}

export const emptyPoint: PointFormValues = {
  title: "",
  description: "",
  label: "",
  entitySlugs: [],
  locationSlug: "",
  timelineEventId: "",
  sceneId: "",
  guidance: "",
  position: "",
};

/** The stored fields the form needs besides its own values. */
export interface SavedPoint {
  label: string | null;
  targetPosition: number | null;
  scene: { id: string; title: string | null } | null;
}

/**
 * Every scene of the world by work, in reading order. The plot point's own
 * scene is there from the start, so its name shows while the rest load, or
 * if they fail to.
 */
function useSceneOptions(
  projectSlug: string,
  current: SavedPoint["scene"],
): ComboboxOption[] {
  const [scenes, setScenes] = useState<ComboboxOption[]>([]);
  useEffect(() => {
    let stale = false;
    const storyboard = `/projects/${projectSlug}/storyboard`;
    void (async () => {
      const works = await api<Work[]>(`${storyboard}/works`);
      const lists = await Promise.all(
        works.map(async (work) =>
          (await api<Scene[]>(`${storyboard}/scenes?workId=${work.id}`)).map(
            (scene) => ({
              value: scene.id,
              label: scene.title || `Scene ${scene.sequenceNumber}`,
              sublabel: work.title,
            }),
          ),
        ),
      );
      if (!stale) setScenes(lists.flat());
    })().catch(() => {});
    return () => {
      stale = true;
    };
  }, [projectSlug]);
  return current && !scenes.some(({ value }) => value === current.id)
    ? [
        { value: current.id, label: current.title || "Untitled scene" },
        ...scenes,
      ]
    : scenes;
}

export function PlotPointForm({
  idPrefix,
  projectSlug,
  values,
  onChange,
  entities,
  timelineEvents,
  savedPoint,
  createEntity,
  createTimelineEvent,
  onSubmit,
  onCancel,
  submitLabel,
  submitting,
  conflicts,
}: {
  idPrefix: string;
  projectSlug: string;
  values: PointFormValues;
  onChange: (values: PointFormValues) => void;
  entities: EntityOption[];
  timelineEvents: TimelineOption[];
  /** What the plot point being edited has now; null for a new one. */
  savedPoint: SavedPoint | null;
  createEntity: (
    name: string,
    type: "LOCATION" | undefined,
    select: (slug: string) => void,
  ) => void;
  createTimelineEvent: (name: string, select: (id: string) => void) => void;
  onSubmit: () => void;
  onCancel: () => void;
  submitLabel: string;
  submitting: boolean;
  /** What someone else changed too since the form opened. */
  conflicts: OpenConflict[];
}) {
  const titleInput = useRef<HTMLInputElement>(null);
  // A plot point from a structure starts with the beat's name as its title,
  // so typing replaces it.
  useEffect(() => {
    titleInput.current?.focus();
    titleInput.current?.select();
  }, []);
  const scenes = useSceneOptions(projectSlug, savedPoint?.scene ?? null);
  const labels = [
    ...(savedPoint?.label && !PLOT_POINT_TYPES.includes(savedPoint.label)
      ? [savedPoint.label]
      : []),
    ...PLOT_POINT_TYPES,
  ];
  const invalidPosition =
    positionFrom(values.position, savedPoint?.targetPosition) === undefined;
  const [showPlan, setShowPlan] = useState(false);
  const set = <K extends keyof PointFormValues>(
    key: K,
    value: PointFormValues[K],
  ) => onChange({ ...values, [key]: value });
  const addEntity = (slug: string) =>
    slug &&
    !values.entitySlugs.includes(slug) &&
    set("entitySlugs", [...values.entitySlugs, slug]);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_13rem]">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-title`}>Title</Label>
          <Input
            ref={titleInput}
            id={`${idPrefix}-title`}
            value={values.title}
            onChange={(e) => set("title", e.target.value)}
            placeholder="Plot point title"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-type`}>Type</Label>
          <Select
            value={values.label}
            onValueChange={(v) => set("label", v ?? "")}
          >
            <SelectTrigger id={`${idPrefix}-type`} className="w-full">
              <SelectValue placeholder="Select type..." />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={null}>None</SelectItem>
              {labels.map((l) => (
                <SelectItem key={l} value={l}>
                  {l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-description`}>What happens</Label>
        <ReferenceTextarea
          id={`${idPrefix}-description`}
          projectSlug={projectSlug}
          value={values.description}
          onValueChange={(v) => set("description", v)}
          rows={2}
          placeholder="What happens at this point in your story"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-scene`}>Scene</Label>
        <Combobox
          id={`${idPrefix}-scene`}
          options={scenes}
          value={values.sceneId}
          onValueChange={(v) => set("sceneId", v)}
          placeholder="No scene yet"
          searchPlaceholder="Search scenes..."
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-entities`}>Entities</Label>
        <div className="flex flex-wrap items-center gap-1.5">
          {values.entitySlugs.map((slug) => {
            const name = entities.find((e) => e.slug === slug)?.name ?? slug;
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
                      "entitySlugs",
                      values.entitySlugs.filter((s) => s !== slug),
                    )
                  }
                >
                  <X aria-hidden className="size-3" />
                </button>
              </span>
            );
          })}
          <Combobox
            id={`${idPrefix}-entities`}
            options={entities
              .filter((e) => !values.entitySlugs.includes(e.slug))
              .map((e) => ({ value: e.slug, label: e.name }))}
            value=""
            onValueChange={addEntity}
            placeholder="Add entity..."
            searchPlaceholder="Search entities..."
            createLabel="New entity"
            onCreate={(name) => createEntity(name, undefined, addEntity)}
          />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-location`}>Location</Label>
          <Combobox
            id={`${idPrefix}-location`}
            options={entities
              .filter((e) => e.type === "LOCATION")
              .map((e) => ({ value: e.slug, label: e.name }))}
            value={values.locationSlug}
            onValueChange={(v) => set("locationSlug", v)}
            placeholder="Link a location..."
            searchPlaceholder="Search locations..."
            createLabel="New location"
            onCreate={(name) =>
              createEntity(name, "LOCATION", (slug) =>
                set("locationSlug", slug),
              )
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-event`}>Timeline event</Label>
          <Combobox
            id={`${idPrefix}-event`}
            options={timelineEvents.map((e) => ({
              value: e.id,
              label: e.name,
              sublabel: e.date,
            }))}
            value={values.timelineEventId}
            onValueChange={(v) => set("timelineEventId", v)}
            placeholder="Link a timeline event..."
            searchPlaceholder="Search events..."
            createLabel="New timeline event"
            onCreate={(name) =>
              createTimelineEvent(name, (id) => set("timelineEventId", id))
            }
          />
        </div>
      </div>
      <Collapsible
        open={showPlan || invalidPosition}
        onOpenChange={setShowPlan}
      >
        <CollapsibleTrigger className="group flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronRight
            aria-hidden
            className="size-4 transition-transform group-data-panel-open:rotate-90"
          />
          Guidance and usual position
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid gap-4 p-1 pt-3 sm:grid-cols-[minmax(0,1fr)_13rem]">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-guidance`}>Guidance</Label>
              <Textarea
                id={`${idPrefix}-guidance`}
                value={values.guidance}
                maxLength={PLOT_STRUCTURE_LIMITS.guidance}
                onChange={(e) => set("guidance", e.target.value)}
                rows={2}
                placeholder="What this plot point is for"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-position`}>Usual position (%)</Label>
              <Input
                id={`${idPrefix}-position`}
                inputMode="decimal"
                value={values.position}
                onChange={(e) => set("position", e.target.value)}
                aria-invalid={invalidPosition || undefined}
                aria-describedby={`${idPrefix}-position-hint`}
                placeholder="50"
              />
              <p
                id={`${idPrefix}-position-hint`}
                className={
                  invalidPosition
                    ? "text-xs text-destructive"
                    : "text-xs text-muted-foreground"
                }
              >
                {invalidPosition
                  ? INVALID_POSITION
                  : "Where it usually falls in the story."}
              </p>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
      <EditConflicts conflicts={conflicts} />
      <div className="flex gap-2">
        <Button
          type="submit"
          disabled={
            submitting ||
            invalidPosition ||
            !values.title.trim() ||
            conflicts.length > 0
          }
        >
          {submitting ? "Saving..." : submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
