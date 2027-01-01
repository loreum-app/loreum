"use client";

import { useState } from "react";
import Link from "next/link";
import { ageText } from "@loreum/references";
import type { SceneCastSuggestion, WorkFormat } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@loreum/ui/sheet";
import { ApiError } from "@/lib/api";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { appHrefForEntity } from "@/lib/references";
import { InlineReferences } from "@/components/references/inline-references";
import {
  EDIT_ON_HOVER,
  GIVES_WAY_ON_HOVER,
  SectionEditButton,
  SectionForm,
  type SectionEdit,
} from "@/components/workspace/section-edit";
import { SmoothHeight } from "@/components/workspace/smooth-height";
import { cn } from "@/lib/utils";
import { PovMark } from "./pov-mark";
import {
  CastField,
  DescriptionField,
  LocationsField,
  PlotlinesField,
  StyleNotesField,
  TimelineEventField,
} from "./scene-fields";
import {
  castOf,
  sceneConflictWords,
  useScenePickers,
  type OutlineScene,
} from "./scene-form";
import { splitOutlineDraft, useOutlineField } from "./scene-outline-fields";

/** A scene's outline as the API sends it with the scene. */
export interface SceneOutlineRecord extends OutlineScene {
  /** People whom the text names and the cast lacks. */
  castSuggestions?: SceneCastSuggestion[];
}

/**
 * The outline of the scene being written: beside the text, or over it in a
 * drawer where there is no room. Each part is edited by itself, in its place.
 * An open form keeps its changes when the outline is hidden or moves.
 */
export function SceneOutline({
  projectSlug,
  scene,
  format,
  beside,
  drawerOpen,
  onDrawerOpenChange,
  drawerButton,
  save,
}: {
  projectSlug: string;
  scene: SceneOutlineRecord;
  /** The format of the scene's work. */
  format: WorkFormat;
  beside: boolean;
  drawerOpen: boolean;
  onDrawerOpenChange: (open: boolean) => void;
  /** Gets the focus back when the drawer closes. */
  drawerButton: React.RefObject<HTMLButtonElement | null>;
  /** Saves an update of the scene, and shows the scene as saved. */
  save: (update: Record<string, unknown>) => Promise<void>;
}) {
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const [castError, setCastError] = useState<string | null>(null);
  /** Suggestions being added, whose buttons wait for the server. */
  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set());

  useState(() => splitOutlineDraft(project.id, scene));

  // The choices load while a form that needs them is open, and name what it
  // chose.
  const [choosing, setChoosing] = useState(false);
  const { pickers, dialog } = useScenePickers(projectSlug, choosing, scene);
  const shared = {
    projectId: project.id,
    scene,
    words: sceneConflictWords(pickers),
    save,
  };
  const description = useOutlineField("description", shared);
  const cast = useOutlineField("cast", shared);
  const locations = useOutlineField("locationSlugs", shared);
  const plotlines = useOutlineField("plotlineSlugs", shared);
  const timelineEvent = useOutlineField("timelineEventId", shared);
  const styleNotes = useOutlineField("styleNotes", shared);
  const chooses = [cast, locations, plotlines, timelineEvent].some(
    (section) => section.editing,
  );
  if (chooses !== choosing) setChoosing(chooses);
  /** Which forms are open, for sliding to the height of what is shown. */
  const openForms = [
    description,
    cast,
    locations,
    plotlines,
    timelineEvent,
    styleNotes,
  ]
    .map((section) => section.editing)
    .join();

  async function addToCast(suggestion: SceneCastSuggestion) {
    setCastError(null);
    setAdding((prev) => new Set(prev).add(suggestion.id));
    try {
      // Add-only: the server merges it into the stored cast, so another add
      // or an MCP edit made since this page loaded is kept.
      await save({ addCharacterSlugs: [suggestion.slug] });
    } catch (err) {
      setCastError(
        err instanceof ApiError ? err.message : "Couldn't add to the cast.",
      );
    } finally {
      setAdding((prev) => {
        const next = new Set(prev);
        next.delete(suggestion.id);
        return next;
      });
    }
  }

  const outline = (
    <>
      <SmoothHeight view={openForms}>
        <dl className="divide-y rounded-xl border">
          <OutlineRow
            label="Description"
            section={description}
            form={
              <DescriptionField
                {...description.input}
                projectSlug={projectSlug}
              />
            }
          >
            {scene.description && (
              <InlineReferences
                projectSlug={projectSlug}
                text={scene.description}
              />
            )}
          </OutlineRow>
          <OutlineRow
            label="Characters"
            section={cast}
            form={
              <CastField {...cast.input} pickers={pickers} format={format} />
            }
          >
            {scene.characters.length > 0 &&
              castOf(scene).map((c, i) => (
                <span key={c.entityId}>
                  {i > 0 && ", "}
                  <Link
                    className="hover:underline"
                    href={appHrefForEntity(projectSlug, c.entity)}
                  >
                    {c.entity.displayName ?? c.entity.name}
                  </Link>
                  {c.entity.age && (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      ({ageText(c.entity.age)})
                    </span>
                  )}
                  {c.isPov && (
                    <>
                      {" "}
                      <PovMark />
                    </>
                  )}
                </span>
              ))}
          </OutlineRow>
          {!readOnly && scene.castSuggestions?.length ? (
            <div className="space-y-2 px-3 py-2">
              <dt className="text-muted-foreground">Mentioned in the text</dt>
              <dd className="flex flex-wrap gap-1">
                {scene.castSuggestions.map((s) => (
                  <Button
                    key={s.id}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={adding.has(s.id)}
                    onClick={() => void addToCast(s)}
                  >
                    {adding.has(s.id) ? `Adding ${s.name}...` : `Add ${s.name}`}
                  </Button>
                ))}
                {castError ? (
                  <span role="alert" className="block text-destructive">
                    {castError}
                  </span>
                ) : null}
              </dd>
            </div>
          ) : null}
          <OutlineRow
            label={scene.locations.length > 1 ? "Locations" : "Location"}
            section={locations}
            form={<LocationsField {...locations.input} pickers={pickers} />}
          >
            {scene.locations.length > 0 && (
              <LinkList
                items={scene.locations.map((l) => ({
                  key: l.id,
                  name: l.name,
                  href: `/projects/${projectSlug}/entities/locations/${l.slug}`,
                }))}
              />
            )}
          </OutlineRow>
          <OutlineRow
            label={scene.plotlines.length > 1 ? "Plotlines" : "Plotline"}
            section={plotlines}
            form={<PlotlinesField {...plotlines.input} pickers={pickers} />}
          >
            {scene.plotlines.length > 0 && (
              <LinkList
                items={scene.plotlines.map((p) => ({
                  key: p.id,
                  name: p.name,
                  href: `/projects/${projectSlug}/storyboard/plotlines/${p.slug}`,
                }))}
              />
            )}
          </OutlineRow>
          <OutlineRow
            label="Timeline event"
            section={timelineEvent}
            form={
              <TimelineEventField {...timelineEvent.input} pickers={pickers} />
            }
          >
            {scene.timelineEvent?.name}
          </OutlineRow>
          <OutlineRow
            label="Style notes"
            section={styleNotes}
            form={
              <StyleNotesField
                {...styleNotes.input}
                projectSlug={projectSlug}
              />
            }
          >
            {scene.styleNotes && (
              <InlineReferences
                projectSlug={projectSlug}
                text={scene.styleNotes}
              />
            )}
          </OutlineRow>
          <div className="flex justify-between gap-4 px-3 py-2">
            <dt className="text-muted-foreground">Saved words</dt>
            <dd className="font-medium">
              {scene.wordCount.toLocaleString("en-US")}
            </dd>
          </div>
        </dl>
      </SmoothHeight>
      {!readOnly && (
        <Link
          href={`/projects/${projectSlug}/unlinked?in=Scene:${scene.id}`}
          className="inline-block text-muted-foreground hover:text-foreground hover:underline"
        >
          Find names without a link
        </Link>
      )}
    </>
  );

  return (
    <>
      {beside && (
        <aside aria-label="Scene outline" className="text-sm">
          {/* Scrolls by itself, so the form's buttons are in reach however
              long the text is. Its height leaves out the bars above it. The
              padding leaves room for focus rings. */}
          <div className="-m-1 space-y-3 p-1 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-13rem)] lg:overflow-y-auto">
            <p className="eyebrow text-muted-foreground">Outline</p>
            {outline}
          </div>
        </aside>
      )}
      {/* Goes at once when the outline moves beside the text. A drawer that
          is still closing would show the form a second time. */}
      {!beside && (
        <Sheet open={drawerOpen} onOpenChange={onDrawerOpenChange}>
          <SheetContent
            side="right"
            className="block space-y-3 overflow-y-auto p-5"
            finalFocus={drawerButton}
          >
            <SheetTitle className="eyebrow text-muted-foreground">
              Outline
            </SheetTitle>
            {outline}
          </SheetContent>
        </Sheet>
      )}
      {dialog}
    </>
  );
}

/**
 * One part of the outline: its value under its name, or None beside it. The
 * edit button has no room of its own, so nothing moves when it appears.
 */
function OutlineRow<T>({
  label,
  section,
  form,
  children,
}: {
  label: string;
  section: SectionEdit<T>;
  /** The input, shown while editing. */
  form: React.ReactNode;
  /** The value; nothing where there is none. */
  children?: React.ReactNode;
}) {
  const readOnly = useWorldReadOnly();
  const empty = !children;
  if (section.editing) {
    return (
      <div className="px-3 py-3">
        <dt className="sr-only">{label}</dt>
        <dd>
          <SectionForm section={section}>{form}</SectionForm>
        </dd>
      </div>
    );
  }
  return (
    <div
      className={cn(
        "group/part relative px-3 py-2",
        empty && "flex justify-between gap-4",
      )}
    >
      <dt className="text-muted-foreground">
        {label}
        <SectionEditButton
          section={section}
          label={label.toLowerCase()}
          empty={empty}
          className={cn("absolute top-1 right-1", EDIT_ON_HOVER)}
        />
      </dt>
      {empty ? (
        <dd
          className={cn(
            "text-muted-foreground",
            !readOnly && GIVES_WAY_ON_HOVER,
          )}
        >
          None
        </dd>
      ) : (
        <dd className="mt-0.5 leading-relaxed font-medium wrap-anywhere">
          {children}
        </dd>
      )}
    </div>
  );
}

/** Links separated by commas, for an outline fact with several values. */
function LinkList({
  items,
}: {
  items: { key: string; name: string; href: string }[];
}) {
  return (
    <>
      {items.map((item, i) => (
        <span key={item.key}>
          {i > 0 && ", "}
          <Link className="hover:underline" href={item.href}>
            {item.name}
          </Link>
        </span>
      ))}
    </>
  );
}
