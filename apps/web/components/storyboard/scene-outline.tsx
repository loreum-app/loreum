"use client";

import { useState } from "react";
import Link from "next/link";
import { ageText } from "@loreum/references";
import type { SceneCastSuggestion } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@loreum/ui/sheet";
import { ApiError } from "@/lib/api";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { appHrefForEntity } from "@/lib/references";
import { InlineReferences } from "@/components/references/inline-references";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import {
  SectionEditButton,
  sectionDraftKey,
  useSectionEdit,
} from "@/components/workspace/section-edit";
import { SmoothHeight } from "@/components/workspace/smooth-height";
import {
  SceneForm,
  sceneConflictWords,
  sceneFormValues,
  sceneUpdateBody,
  useScenePickers,
  type OutlineScene,
} from "./scene-form";

/** A scene's outline as the API sends it with the scene. */
export interface SceneOutlineRecord extends OutlineScene {
  /** People whom the text names and the cast lacks. */
  castSuggestions?: SceneCastSuggestion[];
}

/**
 * The outline of the scene being written, with its form: beside the text, or
 * over it in a drawer where there is no room. An open form keeps its changes
 * when the outline is hidden or moves.
 */
export function SceneOutline({
  projectSlug,
  scene,
  beside,
  drawerOpen,
  onDrawerOpenChange,
  drawerButton,
  save,
}: {
  projectSlug: string;
  scene: SceneOutlineRecord;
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

  // The form's choices load while it is open, and name what it chose.
  const [editing, setEditing] = useState(false);
  const { pickers, dialog } = useScenePickers(projectSlug, editing, scene);
  const section = useSectionEdit({
    draftKey: sectionDraftKey(project.id, scene.id, "outline"),
    initial: sceneFormValues(scene),
    meanwhile: sceneConflictWords(pickers),
    onSave: (values) => {
      // The status has its own control above the text.
      const update: Record<string, unknown> = sceneUpdateBody(values);
      delete update.draftStatus;
      return save(update);
    },
  });
  if (section.editing !== editing) setEditing(section.editing);

  const povs = scene.characters.filter((c) => c.isPov);
  const others = scene.characters.filter((c) => !c.isPov);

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

  const facts = (
    <>
      <div>
        {scene.description ? (
          <p className="leading-relaxed">
            <InlineReferences
              projectSlug={projectSlug}
              text={scene.description}
            />
          </p>
        ) : (
          <p className="text-muted-foreground">No description yet.</p>
        )}
      </div>
      <dl className="divide-y rounded-xl border">
        <OutlineFact label="POV">
          {povs.length
            ? povs.map((c, i) => (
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
                </span>
              ))
            : null}
        </OutlineFact>
        <OutlineFact
          label={scene.locations.length > 1 ? "Locations" : "Location"}
        >
          {scene.locations.length ? (
            <LinkList
              items={scene.locations.map((l) => ({
                key: l.id,
                name: l.name,
                href: `/projects/${projectSlug}/entities/locations/${l.slug}`,
              }))}
            />
          ) : null}
        </OutlineFact>
        <OutlineFact label="Characters">
          {others.length
            ? others.map((c, i) => (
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
                </span>
              ))
            : null}
        </OutlineFact>
        {!readOnly && scene.castSuggestions?.length ? (
          <OutlineFact label="Mentioned in the text">
            <span className="flex flex-wrap justify-end gap-1">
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
            </span>
            {castError ? (
              <span role="alert" className="block text-destructive">
                {castError}
              </span>
            ) : null}
          </OutlineFact>
        ) : null}
        <OutlineFact
          label={scene.plotlines.length > 1 ? "Plotlines" : "Plotline"}
        >
          {scene.plotlines.length ? (
            <LinkList
              items={scene.plotlines.map((p) => ({
                key: p.id,
                name: p.name,
                href: `/projects/${projectSlug}/storyboard/plotlines/${p.slug}`,
              }))}
            />
          ) : null}
        </OutlineFact>
        <OutlineFact label="Timeline event">
          {scene.timelineEvent?.name ?? null}
        </OutlineFact>
        <OutlineFact label="Saved words">
          {scene.wordCount.toLocaleString("en-US")}
        </OutlineFact>
      </dl>
      {!readOnly && (
        <Link
          href={`/projects/${projectSlug}/unlinked?in=Scene:${scene.id}`}
          className="block text-muted-foreground hover:text-foreground hover:underline"
        >
          Find names without a link
        </Link>
      )}
      {scene.styleNotes && (
        <div>
          <p className="eyebrow text-muted-foreground">Style notes</p>
          <p className="mt-2 leading-relaxed text-muted-foreground">
            <InlineReferences
              projectSlug={projectSlug}
              text={scene.styleNotes}
            />
          </p>
        </div>
      )}
    </>
  );

  const outline = (heading: React.ReactNode) => (
    <>
      <div className="flex min-h-7 items-center gap-2">
        {heading}
        <SectionEditButton section={section} label="outline" />
      </div>
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <div {...section.formProps}>
            {section.restoredDraft && <RestoredDraftNote className="mb-4" />}
            <SceneForm
              projectSlug={projectSlug}
              idPrefix="outline"
              values={section.values}
              onChange={section.setValues}
              pickers={pickers}
              onSubmit={() => void section.save()}
              onCancel={section.cancel}
              submitLabel="Save"
              submitting={section.saving}
              conflicts={section.conflicts}
              withStatus={false}
            />
            {section.error && (
              <p role="alert" className="mt-3 text-destructive">
                {section.error}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-5">{facts}</div>
        )}
      </SmoothHeight>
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
            {outline(<p className="eyebrow text-muted-foreground">Outline</p>)}
          </div>
        </aside>
      )}
      {/* Goes at once when the outline moves beside the text. A drawer that
          is still closing would show the form a second time. */}
      {!beside && (
        <Sheet open={drawerOpen} onOpenChange={onDrawerOpenChange}>
          <SheetContent
            side="right"
            className="overflow-y-auto p-5"
            finalFocus={drawerButton}
          >
            {outline(
              <SheetTitle className="eyebrow text-muted-foreground">
                Outline
              </SheetTitle>,
            )}
          </SheetContent>
        </Sheet>
      )}
      {dialog}
    </>
  );
}

function OutlineFact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-3 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">
        {children ?? <span className="text-muted-foreground">None</span>}
      </dd>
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
