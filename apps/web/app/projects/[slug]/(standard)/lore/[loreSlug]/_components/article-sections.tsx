"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import type {
  Era,
  LoreArticle,
  LoreArticleSummary,
  LoreInfoboxField,
  TimelineEvent,
  SecretSection,
  SecretSectionInput,
} from "@loreum/types";
import { Boxes, X } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import { api, ApiError } from "@/lib/api";
import { appHrefForEntity } from "@/lib/references";
import { selfAndDescendants } from "@/lib/lore-tree";
import {
  sectionedText,
  sectionsToSave,
  upgradeTextDraft,
} from "@/lib/text-sections";
import { wordsOf } from "@/lib/live/use-meanwhile";
import {
  EditedTogether,
  type RecordText,
} from "@/components/co-editing/edited-together";
import { CategoryPicker } from "@/components/lore/category-picker";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { SignalPanel } from "@/components/signal-panel";
import { WorkspaceSection } from "@/components/workspace/section";
import {
  SectionEditButton,
  SectionForm,
  useSectionEdit,
} from "@/components/workspace/section-edit";
import { InfoboxEditor, InfoboxRows } from "./article-infobox";
import { SmoothHeight } from "@/components/workspace/smooth-height";

interface EntityOption {
  id: string;
  name: string;
  slug: string;
  type: string;
}

type LinkedEntity = NonNullable<
  NonNullable<LoreArticle["entities"]>[number]["entity"]
>;

/** Loads a list for a form when it opens; a failure leaves it empty. */
function useOptions<T>(url: string, enabled: boolean, what: string) {
  const [options, setOptions] = useState<T[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    api<T[]>(url)
      .then((loaded) => {
        if (stale) return;
        setOptions(loaded);
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError
            ? `Couldn't load the ${what}: ${err.message}`
            : `Couldn't load the ${what}`,
        );
      });
    return () => {
      stale = true;
    };
  }, [url, enabled, what]);
  return { options, setOptions, error };
}

// ── Infobox ──

interface InfoboxValues {
  category: string;
  parentSlug: string;
  timelineEventId: string;
  eraSlug: string;
  infobox: LoreInfoboxField[];
}

/** What the infobox panel saves. */
export interface InfoboxChange {
  category: string | null;
  parentArticleSlug: string | null;
  timelineEventId: string | null;
  eraSlug: string | null;
  infobox: LoreInfoboxField[];
}

/**
 * The rail panel of an article: its facts, category, and parent, edited as
 * one section with its Edit button in the panel's header.
 */
export function InfoboxPanel({
  projectSlug,
  article,
  categories,
  extraRows,
  draftKey,
  onSave,
}: {
  projectSlug: string;
  article: LoreArticle;
  /** Category names for the picker. */
  categories: string[];
  /** Read-only rows after the facts: category, parent, and last edit. */
  extraRows: React.ComponentProps<typeof InfoboxRows>["extraRows"];
  /** From sectionDraftKey. */
  draftKey: string;
  onSave: (change: InfoboxChange) => Promise<void>;
}) {
  // The form's choices load while it is open, and name what it chose.
  const [editing, setEditing] = useState(false);
  const articles = useOptions<LoreArticleSummary>(
    `/projects/${projectSlug}/lore`,
    editing,
    "articles",
  );

  const events = useOptions<TimelineEvent>(
    `/projects/${projectSlug}/timeline`,
    editing,
    "timeline events",
  );
  const eras = useOptions<Era>(
    `/projects/${projectSlug}/timeline/eras`,
    editing,
    "eras",
  );

  const section = useSectionEdit<InfoboxValues>({
    draftKey,
    meanwhile: wordsOf(
      {
        category: "Category",
        parentSlug: "Sub-article of",
        timelineEventId: "Timeline event",
        eraSlug: "Era",
        infobox: "Facts",
      },
      {
        parentSlug: (slug) =>
          articles.options.find((one) => one.slug === slug)?.title,
        timelineEventId: (id) =>
          events.options.find((one) => one.id === id)?.name,
        eraSlug: (slug) => eras.options.find((one) => one.slug === slug)?.name,
        infobox: (facts) =>
          (facts as LoreInfoboxField[])
            .map(({ label, value }) => `${label}: ${value}`)
            .join("\n") || undefined,
      },
    ),
    initial: {
      category: article.category ?? "",
      parentSlug: article.parentArticle?.slug ?? "",
      timelineEventId: article.timelineEvent?.id ?? "",
      eraSlug: article.era?.slug ?? "",
      infobox: article.infobox,
    },
    onSave: (edited) =>
      onSave({
        category: edited.category.trim() || null,
        parentArticleSlug: edited.parentSlug || null,
        timelineEventId: edited.timelineEventId || null,
        eraSlug: edited.eraSlug || null,
        infobox: edited.infobox
          .map((f) => ({ label: f.label.trim(), value: f.value.trim() }))
          .filter((f) => f.label && f.value),
      }),
  });
  if (section.editing !== editing) setEditing(section.editing);

  const blockedParents = selfAndDescendants(article.id, articles.options);
  const parentOptions = articles.options
    .filter((a) => !blockedParents.has(a.id))
    .map((a) => ({
      value: a.slug,
      label: a.title,
      sublabel: a.category ?? undefined,
    }));
  const { values, setValues } = section;

  return (
    <SignalPanel
      label="Infobox"
      action={<SectionEditButton section={section} label="infobox" />}
    >
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section} className="p-4">
            <div className="space-y-4">
              <div className="space-y-1">
                <Label htmlFor="lore-category">Category</Label>
                <CategoryPicker
                  id="lore-category"
                  categories={categories}
                  value={values.category}
                  onValueChange={(category) =>
                    setValues((v) => ({ ...v, category }))
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lore-parent">Sub-article of</Label>
                <div className="flex items-center gap-1.5">
                  <Combobox
                    id="lore-parent"
                    options={parentOptions}
                    value={values.parentSlug}
                    onValueChange={(parentSlug) =>
                      setValues((v) => ({ ...v, parentSlug }))
                    }
                    placeholder="None (top level)"
                    searchPlaceholder="Search articles..."
                  />
                  {values.parentSlug && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Clear parent article"
                      onClick={() =>
                        setValues((v) => ({ ...v, parentSlug: "" }))
                      }
                    >
                      <X />
                    </Button>
                  )}
                </div>
                {articles.error && (
                  <p role="alert" className="text-sm text-destructive">
                    {articles.error}
                  </p>
                )}
              </div>
              <OptionalPicker
                label="About the event"
                clearLabel="Clear the event"
                options={events.options.map((e) => ({
                  value: e.id,
                  label: e.name,
                  sublabel: e.date,
                }))}
                value={values.timelineEventId}
                onValueChange={(timelineEventId) =>
                  setValues((v) => ({ ...v, timelineEventId }))
                }
                placeholder="None"
                searchPlaceholder="Search events..."
                error={events.error}
              />
              <OptionalPicker
                label="About the era"
                clearLabel="Clear the era"
                options={eras.options.map((e) => ({
                  value: e.slug,
                  label: e.name,
                }))}
                value={values.eraSlug}
                onValueChange={(eraSlug) =>
                  setValues((v) => ({ ...v, eraSlug }))
                }
                placeholder="None"
                searchPlaceholder="Search eras..."
                error={eras.error}
              />
              <div className="space-y-1">
                <Label>Facts</Label>
                <InfoboxEditor
                  fields={values.infobox}
                  onChange={(infobox) => setValues((v) => ({ ...v, infobox }))}
                />
              </div>
            </div>
          </SectionForm>
        ) : (
          <InfoboxRows
            projectSlug={projectSlug}
            fields={article.infobox}
            extraRows={extraRows}
          />
        )}
      </SmoothHeight>
    </SignalPanel>
  );
}

/** A labelled picker whose value can be cleared, with its load error. */
function OptionalPicker({
  label,
  clearLabel,
  options,
  value,
  onValueChange,
  placeholder,
  searchPlaceholder,
  error,
}: {
  label: string;
  clearLabel: string;
  options: React.ComponentProps<typeof Combobox>["options"];
  value: string;
  onValueChange: (value: string) => void;
  placeholder: string;
  searchPlaceholder: string;
  error: string | null;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-1.5">
        <Combobox
          id={id}
          options={options}
          value={value}
          onValueChange={onValueChange}
          placeholder={placeholder}
          searchPlaceholder={searchPlaceholder}
        />
        {value && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={clearLabel}
            onClick={() => onValueChange("")}
          >
            <X />
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

// ── Article text ──

const ARTICLE_TEXT = "Article text";

const ARTICLE_HINT = (
  <p className="text-sm text-muted-foreground">
    Open with a short summary. Each ## heading starts a section and each ###
    heading a subsection; the contents list is built from them.
  </p>
);

/** The article's text as its own section: the rendered body, or the editor. */
export function ArticleTextSection({
  text,
  children,
  ...form
}: Omit<ArticleTextFormProps, "startsOpen" | "readView"> & {
  /** The text as authors write it together, where that is turned on. */
  text: RecordText;
  /** The read view. */
  children: React.ReactNode;
}) {
  return (
    <EditedTogether
      text={text}
      title={ARTICLE_TEXT}
      editLabel="article text"
      draftKey={form.draftKey}
      value={form.content}
      sections={form.secretSections}
      editorClassName="min-h-[480px]"
      hint={ARTICLE_HINT}
      readView={children}
      form={(startsOpen) => (
        <ArticleTextForm
          {...form}
          startsOpen={startsOpen}
          readView={children}
        />
      )}
    >
      {(editButton, body) => (
        <ArticleTextFrame editButton={editButton}>{body}</ArticleTextFrame>
      )}
    </EditedTogether>
  );
}

function ArticleTextFrame({
  editButton,
  children,
}: {
  editButton: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section aria-label="Article">
      <div className="mb-3 flex min-h-7 items-center justify-between gap-3">
        <span className="eyebrow text-muted-foreground">Article</span>
        {editButton}
      </div>
      {children}
    </section>
  );
}

interface ArticleTextFormProps {
  projectSlug: string;
  content: string;
  /** The article's secret sections as the API sent them. */
  secretSections: readonly SecretSection[] | undefined;
  /** From sectionDraftKey. */
  draftKey: string;
  /** Receives the trimmed text, and its sections to spread into the save. */
  onSave: (
    content: string,
    sections: { sections?: SecretSectionInput[] },
  ) => Promise<void>;
  startsOpen: boolean;
  readView: React.ReactNode;
}

/** The article's text with Cancel and Save. */
function ArticleTextForm({
  projectSlug,
  content,
  secretSections,
  draftKey,
  onSave,
  startsOpen,
  readView,
}: ArticleTextFormProps) {
  const section = useSectionEdit({
    draftKey,
    initial: sectionedText(content, secretSections),
    upgradeDraft: upgradeTextDraft,
    startsOpen,
    meanwhile: wordsOf({ "": ARTICLE_TEXT }),
    onSave: (edited) =>
      onSave(edited.text.trim(), sectionsToSave("content", edited)),
  });

  return (
    <ArticleTextFrame
      editButton={<SectionEditButton section={section} label="article text" />}
    >
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section}>
            <div className="space-y-2">
              <Label htmlFor="lore-content">{ARTICLE_TEXT}</Label>
              {ARTICLE_HINT}
              <ReferenceTextarea
                projectSlug={projectSlug}
                id="lore-content"
                value={section.values.text}
                sections={section.values.sections}
                onValueChange={(text, sections) =>
                  section.setValues((current) => ({
                    ...current,
                    text,
                    sections: current.sections && sections,
                  }))
                }
                className="min-h-[480px]"
              />
            </div>
          </SectionForm>
        ) : (
          readView
        )}
      </SmoothHeight>
    </ArticleTextFrame>
  );
}

// ── Related entities ──

export function RelatedEntitiesSection({
  projectSlug,
  entities,
  draftKey,
  onSave,
}: {
  projectSlug: string;
  /** The linked entities as stored. */
  entities: LinkedEntity[];
  /** From sectionDraftKey. */
  draftKey: string;
  /** Receives the slugs of every related entity. */
  onSave: (entitySlugs: string[]) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const all = useOptions<EntityOption>(
    `/projects/${projectSlug}/entities`,
    editing,
    "entities",
  );
  const namesOf = (slugs: string[]) =>
    slugs
      .map(
        (slug) =>
          [...entities, ...all.options].find((one) => one.slug === slug)
            ?.name ?? slug,
      )
      .join(", ") || undefined;
  const section = useSectionEdit<string[]>({
    draftKey,
    initial: entities.map((e) => e.slug),
    onSave,
    meanwhile: wordsOf(
      { "": "Related entities" },
      { "": (slugs) => namesOf(slugs as string[]) },
    ),
  });
  if (section.editing !== editing) setEditing(section.editing);
  const { openCreate, dialog } = usePickerCreate(projectSlug);

  return (
    <WorkspaceSection
      title="Related entities"
      icon={Boxes}
      count={section.editing ? section.values.length : entities.length}
      action={<SectionEditButton section={section} label="related entities" />}
    >
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section}>
            <RelatedEntitiesEditor
              allEntities={[...entities, ...all.options]}
              selected={section.values}
              onChange={section.setValues}
              onCreate={(name) =>
                openCreate({
                  kind: "entity",
                  name,
                  onCreated: (entity) => {
                    all.setOptions((prev) => [...prev, entity]);
                    section.setValues((prev) => [...prev, entity.slug]);
                  },
                })
              }
            />
            {all.error && (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {all.error}
              </p>
            )}
          </SectionForm>
        ) : entities.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {entities.map((entity) => (
              <li key={entity.id}>
                <Link
                  href={appHrefForEntity(projectSlug, entity)}
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors hover:bg-muted/50"
                >
                  {entity.name}
                  <span className="text-xs capitalize text-muted-foreground">
                    {entity.type.toLowerCase()}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No related entities.</p>
        )}
      </SmoothHeight>
      {/* Outside the form, so keys typed in the dialog do not save it. */}
      {dialog}
    </WorkspaceSection>
  );
}

function RelatedEntitiesEditor({
  allEntities,
  selected,
  onChange,
  onCreate,
}: {
  /** May hold an entity twice; the first copy of each slug is used. */
  allEntities: EntityOption[];
  selected: string[];
  onChange: (slugs: string[]) => void;
  /** Opens the create dialog for a new entity named by the search text. */
  onCreate: (name: string) => void;
}) {
  const bySlug = new Map<string, EntityOption>();
  for (const entity of allEntities) {
    if (!bySlug.has(entity.slug)) bySlug.set(entity.slug, entity);
  }
  const nameOf = (slug: string) => bySlug.get(slug)?.name ?? slug;
  return (
    <div className="space-y-3">
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {selected.map((slug) => (
            <li
              key={slug}
              className="inline-flex items-center gap-1 rounded-md border py-0.5 pl-2.5 pr-1 text-sm"
            >
              {nameOf(slug)}
              <button
                type="button"
                aria-label={`Remove ${nameOf(slug)}`}
                className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                onClick={() => onChange(selected.filter((s) => s !== slug))}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Combobox
        options={[...bySlug.values()]
          .filter((e) => !selected.includes(e.slug))
          .map((e) => ({
            value: e.slug,
            label: e.name,
            sublabel: e.type.toLowerCase(),
          }))}
        value=""
        onValueChange={(slug) => {
          if (slug && !selected.includes(slug)) onChange([...selected, slug]);
        }}
        placeholder="Add an entity..."
        createLabel="New entity"
        onCreate={onCreate}
        searchPlaceholder="Search entities..."
        className="max-w-sm"
      />
    </div>
  );
}
