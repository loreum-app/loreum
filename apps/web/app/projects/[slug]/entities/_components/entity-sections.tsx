"use client";

import { useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import type { Relationship as FullRelationship } from "@loreum/types";
import { EditRelationshipDialog } from "@/components/edit-relationship-dialog";
import { WorkspaceSection } from "@/components/workspace/section";
import { useParams } from "next/navigation";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";
import {
  ArrowRight,
  ArrowLeftRight,
  Clock,
  ScrollText,
  Network,
} from "lucide-react";

const TYPE_ROUTE: Record<string, string> = {
  CHARACTER: "entities/characters",
  LOCATION: "entities/locations",
  ORGANIZATION: "entities/organizations",
  ITEM: "entities/items",
};

// ── Shared types for entity hub data ──

interface RelEntity {
  id: string;
  name: string;
  slug: string;
  type: string;
}

interface Relationship {
  id: string;
  label: string;
  description: string | null;
  bidirectional: boolean;
  otherEntity: RelEntity;
}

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

interface TagLink {
  tag: { id: string; name: string; color: string | null };
}

// ── Helper to merge source/target relationships ──

export function mergeRelationships(
  source: {
    id: string;
    label: string;
    description: string | null;
    bidirectional: boolean;
    targetEntity: RelEntity;
  }[],
  target: {
    id: string;
    label: string;
    description: string | null;
    bidirectional: boolean;
    sourceEntity: RelEntity;
  }[],
): Relationship[] {
  const sourceRels = (source ?? []).map((r) => ({
    id: r.id,
    label: r.label,
    description: r.description,
    bidirectional: r.bidirectional,
    otherEntity: r.targetEntity,
  }));
  const sourceIds = new Set(sourceRels.map((r) => r.id));
  const targetRels = (target ?? [])
    .filter((r) => !sourceIds.has(r.id))
    .map((r) => ({
      id: r.id,
      label: r.label,
      description: r.description,
      bidirectional: r.bidirectional,
      otherEntity: r.sourceEntity,
    }));
  return [...sourceRels, ...targetRels];
}

// ── Tags ──

export function EntityTags({ tags }: { tags: TagLink[] }) {
  if (!tags.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {tags.map((et) => (
        <span
          key={et.tag.id}
          className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs"
        >
          {et.tag.color && (
            <div
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: et.tag.color }}
            />
          )}
          {et.tag.name}
        </span>
      ))}
    </div>
  );
}

// ── Relationships ──

/**
 * Owns the edit dialog so every entity page gets relationship editing without
 * repeating the wiring. Tells the parent to refetch on change: the entity's
 * relationships live in the parent's fetched state.
 */
export function RelationshipsSection({
  relationships,
  projectSlug,
  onChanged,
}: {
  relationships: Relationship[];
  projectSlug: string;
  /** Called after an edit or delete so the page can refetch the entity. */
  onChanged?: () => void;
}) {
  const [editing, setEditing] = useState<FullRelationship | null>(null);

  // The entity payload carries a flattened relationship (just the other end),
  // while the dialog needs the full record, so fetch it on demand.
  const open = async (rel: Relationship) => {
    try {
      setEditing(
        await api<FullRelationship>(
          `/projects/${projectSlug}/relationships/${rel.id}`,
        ),
      );
    } catch {
      setEditing(null);
    }
  };

  return (
    <>
      <RelationshipList
        relationships={relationships}
        projectSlug={projectSlug}
        onEdit={open}
      />
      <EditRelationshipDialog
        open={editing !== null}
        onOpenChange={(isOpen) => !isOpen && setEditing(null)}
        projectSlug={projectSlug}
        relationship={editing}
        onUpdated={() => {
          setEditing(null);
          onChanged?.();
        }}
        onDeleted={() => {
          setEditing(null);
          onChanged?.();
        }}
      />
    </>
  );
}

function RelationshipList({
  relationships,
  projectSlug,
  onEdit,
}: {
  relationships: Relationship[];
  projectSlug: string;
  onEdit: (relationship: Relationship) => void;
}) {
  if (!relationships.length) return null;
  return (
    <WorkspaceSection
      title="Relationships"
      icon={Network}
      count={relationships.length}
    >
      <ul className="divide-y rounded-xl border">
        {relationships.map((rel) => (
          <li key={rel.id} className="px-4 py-3 text-sm">
            {/*
             * Two separate targets: the name goes to the other entity, the
             * label opens this relationship. They used to share one link, so
             * clicking the label navigated away instead of editing.
             */}
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/projects/${projectSlug}/${TYPE_ROUTE[rel.otherEntity.type] ?? "entities"}/${rel.otherEntity.slug}`}
                className="font-medium underline decoration-border underline-offset-4 hover:decoration-signal"
              >
                {rel.otherEntity.name}
              </Link>
              {rel.bidirectional ? (
                <ArrowLeftRight className="h-3 w-3 shrink-0 text-muted-foreground" />
              ) : (
                <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" />
              )}
              <button
                type="button"
                onClick={() => onEdit(rel)}
                className="rounded-md px-1.5 py-0.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {rel.label}
              </button>
            </div>
            {rel.description && (
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {rel.description}
              </p>
            )}
          </li>
        ))}
      </ul>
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

// ── Rich text section (summary, description, backstory, secrets, notes) ──

export function RichTextSection({
  title,
  value,
  editing,
  editValue,
  onEditChange,
  rows = 6,
  placeholder,
  isSummary,
  privateNote,
}: {
  title: string;
  value: string | null;
  editing: boolean;
  editValue: string;
  onEditChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  /** Renders as the record's lede: no heading, larger muted text. */
  isSummary?: boolean;
  /** Marks content the public wiki never shows. */
  privateNote?: string;
}) {
  const { slug } = useParams<{ slug: string }>();

  if (editing) {
    const field = (
      <>
        <ReferenceTextarea
          projectSlug={slug}
          aria-label={title}
          value={editValue}
          onValueChange={onEditChange}
          rows={rows}
          placeholder={placeholder}
        />
        <p className="mt-1.5 text-xs text-muted-foreground">
          Type [[ to link to a character, place, or anything else in this world.
        </p>
      </>
    );
    if (isSummary) return <div>{field}</div>;
    return (
      <WorkspaceSection title={title} privateNote={privateNote}>
        {field}
      </WorkspaceSection>
    );
  }

  if (!value) return null;

  if (isSummary) {
    return (
      <ProjectReferenceMarkdown
        projectSlug={slug}
        className="text-lg leading-relaxed text-muted-foreground"
      >
        {value}
      </ProjectReferenceMarkdown>
    );
  }

  return (
    <WorkspaceSection title={title} privateNote={privateNote}>
      <ProjectReferenceMarkdown projectSlug={slug} className="max-w-[72ch]">
        {value}
      </ProjectReferenceMarkdown>
    </WorkspaceSection>
  );
}
