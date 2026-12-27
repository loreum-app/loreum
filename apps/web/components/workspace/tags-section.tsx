"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Combobox } from "@loreum/ui/combobox";
import { api, ApiError } from "@/lib/api";
import { wordsOf } from "@/lib/live/use-meanwhile";
import { SectionEditButton, SectionForm, useSectionEdit } from "./section-edit";
import { SmoothHeight } from "./smooth-height";

interface Tag {
  id: string;
  name: string;
  color: string | null;
}

function TagChip({ tag }: { tag: Pick<Tag, "name" | "color"> }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs">
      {tag.color && (
        <span
          aria-hidden
          className="size-2 rounded-full"
          style={{ backgroundColor: tag.color }}
        />
      )}
      {tag.name}
    </span>
  );
}

/**
 * A record's tags with their own Edit button. Saving sends the full list of
 * tag names; the API creates tags that do not exist yet.
 */
export function TagsSection({
  projectSlug,
  tags,
  draftKey,
  onSave,
  className,
}: {
  projectSlug: string;
  tags: Tag[];
  /** From sectionDraftKey. */
  draftKey: string;
  onSave: (names: string[]) => Promise<void>;
  className?: string;
}) {
  const section = useSectionEdit({
    draftKey,
    initial: tags.map((t) => t.name),
    meanwhile: wordsOf({ "": "Tags" }),
    onSave,
  });

  return (
    <SmoothHeight view={section.editing} className={className}>
      {section.editing ? (
        <SectionForm section={section} className="max-w-md">
          <TagPicker
            projectSlug={projectSlug}
            selected={section.values}
            onChange={section.setValues}
          />
        </SectionForm>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.length > 0 ? (
            tags.map((tag) => <TagChip key={tag.id} tag={tag} />)
          ) : (
            <span className="text-xs text-muted-foreground">No tags</span>
          )}
          <SectionEditButton section={section} label="tags" />
        </div>
      )}
    </SmoothHeight>
  );
}

function TagPicker({
  projectSlug,
  selected,
  onChange,
}: {
  projectSlug: string;
  selected: string[];
  onChange: (names: string[]) => void;
}) {
  const [existing, setExisting] = useState<Tag[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    api<Tag[]>(`/projects/${projectSlug}/tags`)
      .then((loaded) => {
        if (!stale) setExisting(loaded);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError
            ? `Couldn't load the world's tags: ${err.message}`
            : "Couldn't load the world's tags",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug]);

  const add = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const taken = selected.some((s) => s.toLowerCase() === clean.toLowerCase());
    if (!taken) onChange([...selected, clean]);
  };
  const colorOf = (name: string) =>
    existing.find((t) => t.name === name)?.color ?? null;

  return (
    <div className="space-y-3">
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {selected.map((name) => (
            <li
              key={name}
              className="inline-flex items-center gap-1 rounded-full border py-0.5 pl-2.5 pr-1 text-xs"
            >
              {colorOf(name) && (
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ backgroundColor: colorOf(name) ?? undefined }}
                />
              )}
              {name}
              <button
                type="button"
                aria-label={`Remove tag ${name}`}
                className="rounded-full p-0.5 text-muted-foreground hover:text-destructive"
                onClick={() => onChange(selected.filter((s) => s !== name))}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Combobox
        options={existing
          .filter((t) => !selected.includes(t.name))
          .map((t) => ({ value: t.name, label: t.name }))}
        value=""
        onValueChange={add}
        placeholder="Add a tag..."
        searchPlaceholder="Search tags..."
        createLabel="New tag"
        onCreate={add}
      />
      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      )}
    </div>
  );
}
