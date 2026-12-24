"use client";

import type { DraftSection } from "@loreum/rich-text/section-markers";
import { ReferenceTextarea } from "@/components/references/reference-textarea";

/** The editor with the [[ link hint, for a section's form. */
export function RichTextField({
  projectSlug,
  id,
  label,
  value,
  onChange,
  sections,
  rows,
  placeholder,
}: {
  projectSlug: string;
  /** Set when a <Label htmlFor> names the editor; otherwise label does. */
  id?: string;
  label: string;
  value: string;
  onChange: (value: string, sections: DraftSection[]) => void;
  /** For a field that can hold secret sections. */
  sections?: readonly DraftSection[] | null;
  rows?: number;
  placeholder?: string;
}) {
  return (
    <>
      <ReferenceTextarea
        projectSlug={projectSlug}
        id={id}
        aria-label={id ? undefined : label}
        value={value}
        onValueChange={onChange}
        sections={sections}
        rows={rows}
        placeholder={placeholder}
      />
      <p className="mt-1.5 text-xs text-muted-foreground">
        Type [[ to link to a character, place, or anything else in this world.
      </p>
    </>
  );
}
