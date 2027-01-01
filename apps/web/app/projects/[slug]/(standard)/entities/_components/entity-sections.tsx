"use client";

import { useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import type {
  EntityHub,
  EntityHubRelationship,
  Relationship,
  SecretSection,
  SecretSectionInput,
  SpeciesCharacters,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { EditRelationshipDialog } from "@/components/edit-relationship-dialog";
import { RelationshipFlags } from "@/components/relationships/relationship-list";
import {
  OTHER_CONNECTIONS,
  overlappingMembershipIds,
  relationshipFlags,
  sentenceParts,
  sideRows,
  type SideRow,
} from "@/components/relationships/relationship-text";
import { OnlyAuthorsReadContext } from "@/components/rich-text/secret-section";
import { WorkspaceSection } from "@/components/workspace/section";
import { familyTreePath, isFamilyTie } from "@/lib/family-tree/graph";
import { cn } from "@/lib/utils";
import {
  sectionedText,
  sectionsToSave,
  shownTextToSave,
  upgradeTextDraft,
  type TextSectionField,
} from "@/lib/text-sections";
import { useMembership } from "@/lib/membership-context";
import { useWorldReadOnly } from "@/lib/project-context";
import { useRouteParams } from "@/lib/use-route-params";
import { wordsOf } from "@/lib/live/use-meanwhile";
import {
  EditedTogether,
  type RecordText,
} from "@/components/co-editing/edited-together";
import { RichTextField } from "@/components/workspace/rich-text-field";
import {
  EditableSection,
  SectionEditButton,
  SectionForm,
  useSectionEdit,
} from "@/components/workspace/section-edit";
import { SignalPanel } from "@/components/signal-panel";
import { EntityFacts, type FieldConfig } from "@/components/entity-facts";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";
import { Clock, Network, Pencil, ScrollText, Users } from "lucide-react";
import { useSpeciesCharacters } from "@/lib/use-species-characters";
import { SmoothHeight } from "@/components/workspace/smooth-height";

const TYPE_ROUTE: Record<string, string> = {
  CHARACTER: "entities/characters",
  LOCATION: "entities/locations",
  ORGANIZATION: "entities/organizations",
  ITEM: "entities/items",
};

// ── Shared types for entity hub data ──

interface TimelineEventLink {
  timelineEvent: {
    id: string;
    name: string;
    date: string;
    significance: string;
  };
}

interface LoreArticleLink {
  loreArticle: {
    id: string;
    title: string;
    slug: string;
    category: string | null;
  };
}

// ── Relationships ──

/**
 * Opens a relationship in the edit dialog by id. The entity payload carries
 * each relationship without its two entities, while the dialog needs the full
 * record, so it is fetched on demand. `onChanged` runs after an edit or delete
 * so the page can refetch the entity.
 */
export function useRelationshipEditor(
  projectSlug: string,
  onChanged?: () => void,
) {
  const [editing, setEditing] = useState<Relationship | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const edit = async (id: string) => {
    setLoadError(null);
    try {
      setEditing(
        await api<Relationship>(`/projects/${projectSlug}/relationships/${id}`),
      );
    } catch (err) {
      setLoadError(
        err instanceof ApiError
          ? err.message
          : "Couldn't open this relationship. Try again.",
      );
    }
  };

  const close = () => {
    setEditing(null);
    setLoadError(null);
  };
  const closeChanged = () => {
    close();
    onChanged?.();
  };

  const dialog = (
    <EditRelationshipDialog
      open={editing !== null}
      onOpenChange={(isOpen) => !isOpen && close()}
      projectSlug={projectSlug}
      relationship={editing}
      onUpdated={closeChanged}
      onDeleted={closeChanged}
    />
  );

  /** Clears a load error, e.g. when the page refetches for another reason. */
  const clearLoadError = () => setLoadError(null);

  return { edit, loadError, clearLoadError, dialog };
}

/**
 * An entity's relationships, each read from the entity's side with its
 * period, the entity's age at the start, and what the author should fix.
 * Owns the edit dialog so every entity page gets relationship editing without
 * repeating the wiring.
 */
export function RelationshipsSection({
  entityName,
  sourceRelationships,
  targetRelationships,
  projectSlug,
  onChanged,
  familyOf,
}: {
  /** The name of the entity whose page this is. */
  entityName: string;
  sourceRelationships: EntityHub["sourceRelationships"];
  targetRelationships: EntityHub["targetRelationships"];
  projectSlug: string;
  /** Called after an edit or delete so the page can refetch the entity. */
  onChanged?: () => void;
  /** The slug of the character whose family tree the section links to. */
  familyOf?: string;
}) {
  const editor = useRelationshipEditor(projectSlug, onChanged);
  const readOnly = useWorldReadOnly();
  const rows = sideRows({
    name: entityName,
    sourceRelationships,
    targetRelationships,
  });
  // Authors can start a family from the link. Readers get it with a family.
  const hasFamily =
    sourceRelationships.some((rel) =>
      isFamilyTie({
        ...rel,
        sourceType: "CHARACTER",
        targetType: rel.targetEntity.type,
      }),
    ) ||
    targetRelationships.some((rel) =>
      isFamilyTie({
        ...rel,
        sourceType: rel.sourceEntity.type,
        targetType: "CHARACTER",
      }),
    );
  const familyLink = familyOf !== undefined && (hasFamily || !readOnly) && (
    <Link
      href={familyTreePath(`/projects/${projectSlug}`, familyOf)}
      className={buttonVariants({ variant: "outline", size: "sm" })}
    >
      Family tree
    </Link>
  );
  if (!rows.length && !familyLink) return null;

  const records = new Map<string, EntityHubRelationship>(
    [...sourceRelationships, ...targetRelationships].map((rel) => [
      rel.id,
      rel,
    ]),
  );
  const overlaps = overlappingMembershipIds([...records.values()]);
  // Rows where this entity has no label of its own come last, under their
  // own heading.
  const ownRows = rows.filter((row) => !row.oneWay);
  const otherRows = rows.filter((row) => row.oneWay);

  const list = (listRows: SideRow[], label: string) => (
    <ul aria-label={label} className="divide-y rounded-xl border">
      {listRows.map((row) => {
        const { before, name, after } = sentenceParts(row);
        const record = records.get(row.id);
        return (
          <li key={row.id} className="flex gap-2 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <p>
                {before}
                <Link
                  href={`/projects/${projectSlug}/${TYPE_ROUTE[row.other.type] ?? "entities"}/${row.other.slug}`}
                  className="font-medium underline decoration-border underline-offset-4 hover:decoration-signal"
                >
                  {name}
                </Link>
                <span className="text-muted-foreground">{after}</span>
              </p>
              {row.description && (
                <>
                  {" "}
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    {row.description}
                  </p>
                </>
              )}
              {record && (
                <RelationshipFlags
                  flags={relationshipFlags(record, overlaps)}
                />
              )}
            </div>
            {!readOnly && (
              <Button
                size="icon"
                variant="ghost"
                className="size-7 shrink-0"
                aria-label={`Edit relationship with ${row.other.name}`}
                onClick={() => editor.edit(row.id)}
              >
                <Pencil className="size-3.5" />
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <WorkspaceSection
      title="Relationships"
      icon={Network}
      count={rows.length}
      action={familyLink}
    >
      {rows.length === 0 && (
        <p className="text-sm text-muted-foreground">No relationships yet.</p>
      )}
      {editor.loadError && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {editor.loadError}
        </p>
      )}
      {ownRows.length > 0 && list(ownRows, "Relationships")}
      {otherRows.length > 0 && (
        <>
          <h3
            className={cn(
              "mb-2 text-xs font-medium text-muted-foreground",
              ownRows.length > 0 && "mt-5",
            )}
          >
            {OTHER_CONNECTIONS}
          </h3>
          {list(otherRows, OTHER_CONNECTIONS)}
        </>
      )}
      {editor.dialog}
    </WorkspaceSection>
  );
}

// ── Characters of a species ──

/** The characters whose species is this record; nothing when there are none. */
export function SpeciesCharactersSection({
  characters,
  ...address
}: {
  /** Undefined from an API that doesn't send the list yet. */
  characters: SpeciesCharacters | null | undefined;
  entitySlug: string;
  projectSlug: string;
}) {
  if (!characters) return null;
  return <SpeciesCharacterList first={characters} {...address} />;
}

function SpeciesCharacterList({
  first,
  entitySlug,
  projectSlug,
}: {
  first: SpeciesCharacters;
  entitySlug: string;
  projectSlug: string;
}) {
  const list = useSpeciesCharacters(
    first,
    `/projects/${projectSlug}/entities/${entitySlug}/species-characters`,
  );
  return (
    <WorkspaceSection title="Characters" icon={Users} count={list.total}>
      <ul className="divide-y rounded-xl border">
        {list.characters.map((character) => (
          <li key={character.id}>
            <Link
              href={`/projects/${projectSlug}/entities/characters/${character.slug}`}
              className="block px-4 py-3 text-sm font-medium transition-colors hover:bg-muted/50"
            >
              {character.name}
            </Link>
          </li>
        ))}
      </ul>
      {list.failed && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Couldn&apos;t load more characters. Try again.
        </p>
      )}
      {list.more && (
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          disabled={list.loading}
          onClick={() => void list.showMore()}
        >
          {list.loading ? "Loading..." : "Show more"}
        </Button>
      )}
    </WorkspaceSection>
  );
}

// ── Timeline Events ──

export function TimelineSection({
  events,
  projectSlug,
}: {
  events: TimelineEventLink[];
  projectSlug: string;
}) {
  if (!events.length) return null;
  return (
    <WorkspaceSection title="Timeline" icon={Clock} count={events.length}>
      <ul className="divide-y rounded-xl border">
        {events.map((link) => (
          <li key={link.timelineEvent.id}>
            <Link
              href={`/projects/${projectSlug}/timeline`}
              className="flex items-center justify-between gap-4 px-4 py-3 text-sm transition-colors hover:bg-muted/50"
            >
              <span className="font-medium">{link.timelineEvent.name}</span>
              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                {link.timelineEvent.date}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </WorkspaceSection>
  );
}

// ── Lore Articles ──

export function LoreSection({
  articles,
  projectSlug,
}: {
  articles: LoreArticleLink[];
  projectSlug: string;
}) {
  if (!articles.length) return null;
  return (
    <WorkspaceSection title="Lore" icon={ScrollText} count={articles.length}>
      <ul className="divide-y rounded-xl border">
        {articles.map((link) => (
          <li key={link.loreArticle.id}>
            <Link
              href={`/projects/${projectSlug}/lore/${link.loreArticle.slug}`}
              className="flex items-center justify-between gap-4 px-4 py-3 text-sm transition-colors hover:bg-muted/50"
            >
              <span className="font-medium">{link.loreArticle.title}</span>
              {link.loreArticle.category && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {link.loreArticle.category}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </WorkspaceSection>
  );
}

// ── Rich text section (description, backstory, secrets, notes, ...) ──

/**
 * One long-text field of a record as its own section, edited and saved on
 * its own. Saves an emptied field as null.
 */
export function RichTextSection({
  text,
  ...form
}: Omit<RichTextFormProps, "startsOpen" | "readView"> & {
  /**
   * The text as authors write it together, where that is turned on. Left out
   * for a text that is always saved with the form.
   */
  text?: RecordText;
}) {
  const { slug } = useRouteParams<{ slug: string }>();
  const { title, value, secretSections, privateNote } = form;
  const readView = value ? (
    <ProjectReferenceMarkdown
      projectSlug={slug}
      sections={secretSections?.sections}
      className="max-w-[72ch]"
    >
      {value}
    </ProjectReferenceMarkdown>
  ) : (
    <p className="text-sm text-muted-foreground">
      No {title.toLowerCase()} yet.
    </p>
  );
  const section = (
    <EditedTogether
      text={text}
      title={title}
      editLabel={title.toLowerCase()}
      draftKey={form.draftKey}
      value={value}
      sections={secretSections?.sections}
      rows={form.rows ?? DEFAULT_ROWS}
      placeholder={form.placeholder}
      readView={readView}
      form={(startsOpen) => (
        <RichTextForm {...form} startsOpen={startsOpen} readView={readView} />
      )}
    >
      {(editButton, body) => (
        <WorkspaceSection
          title={title}
          privateNote={privateNote}
          action={editButton}
        >
          {body}
        </WorkspaceSection>
      )}
    </EditedTogether>
  );
  return (
    <OnlyAuthorsReadContext value={secretSections?.field === "notes"}>
      {section}
    </OnlyAuthorsReadContext>
  );
}

const DEFAULT_ROWS = 6;

interface RichTextFormProps {
  title: string;
  value: string | null;
  /** From sectionDraftKey. */
  draftKey: string;
  /**
   * `sections` is spread into the save beside the text it belongs to; given
   * with `secretSections`. For a player it holds the text they were shown.
   */
  onSave: (
    value: string | null,
    sections?: {
      sections?: SecretSectionInput[];
      shownTexts?: Record<string, string>;
    },
  ) => Promise<void>;
  /**
   * For a field that can hold secret sections: its name, and the record's
   * sections as the API sent them.
   */
  secretSections?: {
    field: TextSectionField;
    sections: readonly SecretSection[] | undefined;
  };
  rows?: number;
  placeholder?: string;
  /** Marks content the public wiki never shows. */
  privateNote?: string;
  startsOpen: boolean;
  readView: React.ReactNode;
}

function RichTextForm({
  title,
  value,
  draftKey,
  onSave,
  secretSections,
  rows = DEFAULT_ROWS,
  placeholder,
  privateNote,
  startsOpen,
  readView,
}: RichTextFormProps) {
  const { slug } = useRouteParams<{ slug: string }>();
  const isPlayer = useMembership()?.role === "PLAYER";
  const section = useSectionEdit({
    draftKey,
    initial: sectionedText(value, secretSections?.sections),
    upgradeDraft: upgradeTextDraft,
    startsOpen,
    // The server compares the text of a player's form with what they read
    // now (see changedSince), so that form doesn't merge.
    meanwhile: isPlayer && secretSections ? null : wordsOf({ "": title }),
    onSave: (edited) => {
      const text = edited.text.trim() || null;
      if (!secretSections) return onSave(text);
      const { field } = secretSections;
      return onSave(text, {
        ...sectionsToSave(field, edited),
        ...(isPlayer && shownTextToSave(field, edited)),
      });
    },
  });
  // The server refuses such a save, and a reload restores the draft again.
  const { opened } = section.values;
  const changedSince =
    isPlayer &&
    secretSections !== undefined &&
    opened.textKnown &&
    opened.text !== (value ?? "");

  return (
    <EditableSection
      section={section}
      title={title}
      privateNote={privateNote}
      form={
        <>
          <RichTextField
            projectSlug={slug}
            label={title}
            value={section.values.text}
            sections={section.values.sections}
            onChange={(text, sections) =>
              section.setValues((current) => ({
                ...current,
                text,
                sections: current.sections && sections,
              }))
            }
            rows={rows}
            placeholder={placeholder}
          />
          {changedSince && (
            <p role="note" className="mt-3 text-sm">
              This text changed after you began your draft. Copy your changes,
              then choose Cancel to see the text as it is now.
            </p>
          )}
        </>
      }
    >
      {readView}
    </EditableSection>
  );
}

// ── Facts panel ──

/**
 * The rail panel of a record's built-in fields, with its Edit button in the
 * panel's header. Saves every field of the panel, emptied ones as null.
 * `children` (the custom fields) follow the facts inside the same panel.
 */
export function FactsPanel({
  label,
  fields,
  values,
  draftKey,
  onSave,
  extraRows,
  children,
}: {
  /** Mono label on the panel, e.g. "Dossier". */
  label: string;
  fields: FieldConfig[];
  /** Stored values keyed by field key. */
  values: Record<string, string | null | undefined>;
  /** From sectionDraftKey. */
  draftKey: string;
  onSave: (values: Record<string, string | null>) => Promise<void>;
  extraRows?: React.ComponentProps<typeof EntityFacts>["extraRows"];
  children?: React.ReactNode;
}) {
  const section = useSectionEdit<Record<string, string>>({
    draftKey,
    initial: Object.fromEntries(
      fields.map((field) => [field.key, values[field.key] ?? ""]),
    ),
    meanwhile: wordsOf(
      Object.fromEntries(fields.map((field) => [field.key, field.label])),
    ),
    onSave: (edited) =>
      onSave(
        Object.fromEntries(
          fields.map((field) => [
            field.key,
            (edited[field.key] ?? "").trim() || null,
          ]),
        ),
      ),
  });

  return (
    <SignalPanel
      label={label}
      action={
        <SectionEditButton section={section} label={label.toLowerCase()} />
      }
    >
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section} footerClassName="-mt-1 px-4 pb-4">
            <EntityFacts
              fields={fields}
              values={section.values}
              editing
              onChange={(key, value) =>
                section.setValues((current) => ({ ...current, [key]: value }))
              }
            />
          </SectionForm>
        ) : (
          <EntityFacts
            fields={fields}
            values={values}
            editing={false}
            extraRows={extraRows}
          />
        )}
      </SmoothHeight>
      {children}
    </SignalPanel>
  );
}
