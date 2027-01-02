"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { InlineReferences } from "@/components/references/inline-references";
import { TYPING_PAUSE_MS } from "@/lib/quests/change-queue";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";

/**
 * Text being typed. It is saved after a pause, when the person leaves the
 * field, and when the field or the page goes away. The field keeps showing
 * what was typed until the person leaves it, or until another value replaces
 * the one it saved. `onSave` receives trimmed text that differs from the saved
 * text.
 */
function useDraft(saved: string, onSave: (text: string) => void) {
  const [draft, setDraftState] = useState<string | null>(null);
  // The saved text that the draft was last saved as, until more is typed.
  const [savedAs, setSavedAs] = useState<string | null>(null);
  if (draft !== null && savedAs === null && draft.trim() === saved.trim())
    setSavedAs(saved);
  if (draft !== null && savedAs !== null && savedAs !== saved) {
    setDraftState(null);
    setSavedAs(null);
  }
  const latest = useRef({ draft, saved, onSave });
  useEffect(() => {
    latest.current = { draft: latest.current.draft, saved, onSave };
  });

  // Before the next event, so a draft that was replaced isn't saved after all.
  useLayoutEffect(() => {
    latest.current.draft = draft;
  }, [draft]);

  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  const send = useCallback(() => {
    clearTimeout(pause.current);
    const { draft: text, saved: before, onSave: save } = latest.current;
    if (text !== null && text.trim() !== before.trim()) save(text.trim());
  }, []);
  const keep = useCallback((text: string | null) => {
    latest.current.draft = text;
    setDraftState(text);
    setSavedAs(null);
  }, []);
  const setDraft = useCallback(
    (text: string) => {
      keep(text);
      clearTimeout(pause.current);
      pause.current = setTimeout(send, TYPING_PAUSE_MS);
    },
    [keep, send],
  );
  const save = useCallback(() => {
    send();
    keep(null);
  }, [keep, send]);

  useEffect(() => {
    window.addEventListener("pagehide", send);
    return () => {
      window.removeEventListener("pagehide", send);
      save();
    };
  }, [save, send]);
  useUnsavedChangesGuard(
    draft !== null && draft.trim() !== saved.trim(),
    () => {
      clearTimeout(pause.current);
      keep(null);
    },
  );
  return { text: draft ?? saved, setDraft, save };
}

/** A one-line field with its label above. */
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
    if (text || !required) onSave(text);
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

/** A long text field with its label above. */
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
  const field = useDraft(value ?? "", (text) => onSave(text || null));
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
