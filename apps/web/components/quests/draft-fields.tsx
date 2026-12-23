"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { InlineReferences } from "@/components/references/inline-references";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";

/**
 * Text being typed, saved as one change when the person leaves the field or
 * the field goes away, such as when they select another card.
 */
function useDraft(saved: string, onSave: (text: string) => void) {
  const [draft, setDraftState] = useState<string | null>(null);
  const latest = useRef({ draft, saved, onSave });
  useEffect(() => {
    latest.current = { draft: latest.current.draft, saved, onSave };
  });

  const setDraft = useCallback((text: string | null) => {
    latest.current.draft = text;
    setDraftState(text);
  }, []);
  const save = useCallback(() => {
    const { draft: text, saved: before, onSave: send } = latest.current;
    setDraft(null);
    if (text !== null && text !== before) send(text);
  }, [setDraft]);

  useEffect(() => () => save(), [save]);
  useUnsavedChangesGuard(draft !== null && draft !== saved, () =>
    setDraft(null),
  );
  return { text: draft ?? saved, setDraft, save };
}

/** A one-line field with its label above, saved when the person leaves it. */
export function DraftInput({
  id,
  label,
  value,
  onSave,
  required = false,
  readOnly,
  maxLength = 200,
  placeholder,
  autoFocus,
}: {
  id: string;
  label: string;
  value: string;
  /** Receives trimmed text. */
  onSave: (text: string) => void;
  /** Keeps the saved text when the field is left empty. */
  required?: boolean;
  readOnly: boolean;
  maxLength?: number;
  placeholder?: string;
  /** Focuses the field and selects its text when it first shows. */
  autoFocus?: boolean;
}) {
  const field = useDraft(value, (text) => {
    const trimmed = text.trim();
    if (trimmed !== value && (trimmed || !required)) onSave(trimmed);
  });
  if (readOnly) {
    return value ? (
      <div>
        <p className="text-[13px] font-medium">{label}</p>
        <p className="mt-1 text-sm">{value}</p>
      </div>
    ) : null;
  }
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      <Input
        id={id}
        value={field.text}
        onChange={(event) => field.setDraft(event.target.value)}
        onBlur={field.save}
        onKeyDown={(event) => {
          if (event.key === "Enter") field.save();
        }}
        maxLength={maxLength}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onFocus={
          autoFocus ? (event) => event.currentTarget.select() : undefined
        }
        className="h-9"
      />
    </div>
  );
}

/** A long text field, saved when the person leaves it. */
export function DraftText({
  id,
  label,
  projectSlug,
  value,
  onSave,
  readOnly,
  rows,
  placeholder,
}: {
  id: string;
  label: string;
  projectSlug: string;
  value: string | null;
  /** Receives trimmed text, or null when the field was emptied. */
  onSave: (text: string | null) => void;
  readOnly: boolean;
  rows?: number;
  placeholder?: string;
}) {
  const field = useDraft(value ?? "", (text) => onSave(text.trim() || null));
  if (readOnly) {
    return value ? (
      <div>
        <p className="text-[13px] font-medium">{label}</p>
        <p className="mt-1 text-sm whitespace-pre-line">
          <InlineReferences projectSlug={projectSlug} text={value} />
        </p>
      </div>
    ) : null;
  }
  return (
    <div
      className="space-y-1.5"
      onBlur={(event) => {
        // Moving from the text to the editor's link panel isn't leaving.
        if (!event.currentTarget.contains(event.relatedTarget)) field.save();
      }}
    >
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      <ReferenceTextarea
        projectSlug={projectSlug}
        id={id}
        value={field.text}
        onValueChange={field.setDraft}
        hideToolbar
        rows={rows}
        placeholder={placeholder}
      />
    </div>
  );
}
