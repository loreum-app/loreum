"use client";

import type { LucideIcon } from "lucide-react";
import { InlineReferences } from "@/components/references/inline-references";
import { RichTextField } from "@/components/workspace/rich-text-field";
import {
  EditableSection,
  useSectionEdit,
} from "@/components/workspace/section-edit";
import { cn } from "@/lib/utils";

/**
 * One text field of a storyboard record (a synopsis, a description) as its
 * own section, edited and saved on its own. Saves an emptied field as null.
 */
export function RecordTextSection({
  projectSlug,
  title,
  icon,
  value,
  draftKey,
  onSave,
  rows,
  placeholder,
  textClassName,
}: {
  projectSlug: string;
  title: string;
  icon?: LucideIcon;
  value: string | null;
  /** From sectionDraftKey. */
  draftKey: string;
  /** Receives the trimmed text, or null when emptied. */
  onSave: (value: string | null) => Promise<void>;
  rows?: number;
  placeholder?: string;
  /** Classes for the text in the read view. */
  textClassName?: string;
}) {
  const section = useSectionEdit({
    draftKey,
    initial: value ?? "",
    onSave: (edited) => onSave(edited.trim() || null),
  });

  return (
    <EditableSection
      section={section}
      title={title}
      icon={icon}
      form={
        <RichTextField
          projectSlug={projectSlug}
          label={title}
          value={section.values}
          onChange={section.setValues}
          rows={rows}
          placeholder={placeholder}
        />
      }
    >
      {value ? (
        <p className={cn("max-w-[70ch] leading-relaxed", textClassName)}>
          <InlineReferences projectSlug={projectSlug} text={value} />
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          No {title.toLowerCase()} yet.
        </p>
      )}
    </EditableSection>
  );
}
