"use client";

import type { LucideIcon } from "lucide-react";
import {
  EditedTogether,
  type RecordText,
} from "@/components/co-editing/edited-together";
import { InlineReferences } from "@/components/references/inline-references";
import { RichTextField } from "@/components/workspace/rich-text-field";
import { WorkspaceSection } from "@/components/workspace/section";
import {
  EditableSection,
  useSectionEdit,
} from "@/components/workspace/section-edit";
import { cn } from "@/lib/utils";
import { wordsOf } from "@/lib/live/use-meanwhile";

/**
 * One text field of a storyboard record (a synopsis, a description) as its
 * own section, edited and saved on its own. Saves an emptied field as null.
 */
export function RecordTextSection({
  text,
  ...form
}: Omit<FormProps, "startsOpen" | "readView"> & {
  /** The text as authors write it together, where that is turned on. */
  text: RecordText | undefined;
  /** Classes for the text in the read view. */
  textClassName?: string;
}) {
  const { projectSlug, title, icon, value, textClassName } = form;
  const readView = value ? (
    <p className={cn("max-w-[70ch] leading-relaxed", textClassName)}>
      <InlineReferences projectSlug={projectSlug} text={value} />
    </p>
  ) : (
    <p className="text-sm text-muted-foreground">
      No {title.toLowerCase()} yet.
    </p>
  );
  return (
    <EditedTogether
      text={text}
      title={title}
      editLabel={title.toLowerCase()}
      draftKey={form.draftKey}
      value={value}
      rows={form.rows}
      placeholder={form.placeholder}
      readView={readView}
      form={(startsOpen) => (
        <RecordTextForm {...form} startsOpen={startsOpen} readView={readView} />
      )}
    >
      {(editButton, body) => (
        <WorkspaceSection title={title} icon={icon} action={editButton}>
          {body}
        </WorkspaceSection>
      )}
    </EditedTogether>
  );
}

interface FormProps {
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
  startsOpen: boolean;
  readView: React.ReactNode;
}

function RecordTextForm({
  projectSlug,
  title,
  icon,
  value,
  draftKey,
  onSave,
  rows,
  placeholder,
  startsOpen,
  readView,
}: FormProps) {
  const section = useSectionEdit({
    draftKey,
    initial: value ?? "",
    meanwhile: wordsOf({ "": title }),
    startsOpen,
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
      {readView}
    </EditableSection>
  );
}
