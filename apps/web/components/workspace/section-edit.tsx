"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { WorkspaceSection } from "./section";

/*
 * Per-section editing for record pages. Each section opens its own form and
 * saves only its own fields, so several sections can be open at once.
 *
 * - Ctrl+S, Cmd+S, and Ctrl+Enter save the section that has focus; Escape
 *   cancels it when nothing has changed.
 * - While a section has unsaved changes, its values are kept in localStorage
 *   under its draft key, and leaving the page asks for confirmation. A stored
 *   draft reopens its section with the draft's values the next time the
 *   section mounts.
 */

const DRAFT_PREFIX = "loreum:section-draft:";

/**
 * The storage key of one section of one record. It uses the record's id,
 * which a rename does not change, so the drafts of other open sections
 * survive a rename.
 */
export function sectionDraftKey(
  projectSlug: string,
  recordId: string,
  section: string,
): string {
  return `${projectSlug}/${recordId}/${section}`;
}

// ── Drafts in localStorage ──
// Storage can be unavailable (private windows, blocked site data); every
// access is guarded, and the form keeps working without it.

function readDraft(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(DRAFT_PREFIX + key);
    if (raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && "values" in parsed
      ? parsed.values
      : undefined;
  } catch {
    return undefined;
  }
}

function writeDraft(key: string, values: unknown): void {
  try {
    window.localStorage.setItem(
      DRAFT_PREFIX + key,
      JSON.stringify({ values, at: new Date().toISOString() }),
    );
  } catch {
    // Storage full or blocked: the open form still holds the values.
  }
}

function clearDraft(key: string): void {
  try {
    window.localStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Whether a stored draft has the structure of the section's values, so a
 * draft written by an older form is dropped instead of reaching the inputs.
 * Values typed as unknown (custom field values) are checked only for being
 * present; the API validates them on save.
 */
function matchesShape<T>(template: T, candidate: unknown): candidate is T {
  if (Array.isArray(template)) return Array.isArray(candidate);
  if (isPlainObject(template)) {
    if (!isPlainObject(candidate)) return false;
    return Object.entries(template).every(
      ([key, value]) =>
        value === null ||
        value === undefined ||
        (key in candidate && matchesShape(value, candidate[key])),
    );
  }
  if (template === null || template === undefined) return true;
  return typeof candidate === typeof template;
}

function sameValues(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ── Leaving with unsaved changes ──
// One listener pair serves every dirty section on the page, so leaving asks
// once however many sections have changes.

const LEAVE_MESSAGE = "You have unsaved changes. Leave this page?";
const unsavedSections = new Set<string>();

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  // Older browsers show the prompt only when returnValue is set.
  event.returnValue = "";
}

/**
 * Asks before an in-app link navigates away. The Next.js router has no
 * navigation event to cancel, so this runs in the capture phase, before the
 * Link's own click handler, and stops the click when the user stays.
 */
function confirmLinkNavigation(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return;
  if (anchor.target && anchor.target !== "_self") return;
  if (anchor.hasAttribute("download")) return;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return;
  // In-page anchors such as the contents list do not leave the page.
  if (
    url.pathname === window.location.pathname &&
    url.search === window.location.search
  ) {
    return;
  }
  if (window.confirm(LEAVE_MESSAGE)) return;
  event.preventDefault();
  event.stopPropagation();
}

function markUnsaved(key: string): () => void {
  if (unsavedSections.size === 0) {
    window.addEventListener("beforeunload", warnBeforeUnload);
    document.addEventListener("click", confirmLinkNavigation, true);
  }
  unsavedSections.add(key);
  return () => {
    unsavedSections.delete(key);
    if (unsavedSections.size === 0) {
      window.removeEventListener("beforeunload", warnBeforeUnload);
      document.removeEventListener("click", confirmLinkNavigation, true);
    }
  };
}

// ── The hook ──

export interface SectionEdit<T> {
  editing: boolean;
  /** The form's values while editing. */
  values: T;
  setValues: (next: T | ((current: T) => T)) => void;
  /** True while the values differ from those the form opened with. */
  dirty: boolean;
  saving: boolean;
  error: string | null;
  /** True when the form opened with a draft kept from an earlier visit. */
  restoredDraft: boolean;
  open: () => void;
  /** Closes the form and discards its values and draft. */
  cancel: () => void;
  /** Saves and closes; closes without a request when nothing changed. */
  save: () => Promise<void>;
  /** Spread on the element wrapping the form for the keyboard shortcuts. */
  formProps: {
    ref: React.RefObject<HTMLDivElement | null>;
    onKeyDownCapture: (event: React.KeyboardEvent) => void;
    onKeyDown: (event: React.KeyboardEvent) => void;
  };
  /** Attach to the Edit button so focus returns to it when the form closes. */
  attachEditButton: (button: HTMLButtonElement | null) => void;
}

export function useSectionEdit<T>({
  draftKey,
  initial,
  onSave,
  validate,
}: {
  /** From sectionDraftKey: unique per project, record, and section. */
  draftKey: string;
  /** The stored values; the form opens with these. */
  initial: T;
  /** Saves the values; a rejection keeps the form open with its message. */
  onSave: (values: T) => Promise<void>;
  /** Returns a message to show instead of saving, or null when valid. */
  validate?: (values: T) => string | null;
}): SectionEdit<T> {
  // A draft kept from an earlier visit reopens the form with its values. Read
  // once, on the first render: record pages render their sections only after
  // the record loads in the browser, so storage is readable here.
  const [restorable] = useState<{ draft: T } | null>(() => {
    const draft = readDraft(draftKey);
    return draft !== undefined &&
      matchesShape(initial, draft) &&
      !sameValues(draft, initial)
      ? { draft }
      : null;
  });
  const [editing, setEditing] = useState(restorable !== null);
  const [values, setValues] = useState<T>(restorable?.draft ?? initial);
  // The values the form opened with, for the dirty check.
  const [baseline, setBaseline] = useState<T>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoredDraft, setRestoredDraft] = useState(restorable !== null);
  const formRef = useRef<HTMLDivElement | null>(null);
  const editButton = useRef<HTMLButtonElement | null>(null);
  const attachEditButton = useCallback((button: HTMLButtonElement | null) => {
    editButton.current = button;
  }, []);
  // Focus moves into the form when the user opens it, and back to the Edit
  // button when it closes; a draft restored on load leaves focus alone.
  const focusOnRender = useRef<"form" | "button" | null>(null);

  const dirty = editing && !sameValues(values, baseline);

  // Drops a draft that no longer fits the form or matches what is stored.
  useEffect(() => {
    if (restorable === null) clearDraft(draftKey);
  }, [restorable, draftKey]);

  useEffect(() => {
    if (!editing) return;
    if (dirty) writeDraft(draftKey, values);
    else clearDraft(draftKey);
  }, [editing, dirty, draftKey, values]);

  useEffect(() => {
    if (!dirty) return;
    return markUnsaved(draftKey);
  }, [dirty, draftKey]);

  useEffect(() => {
    const target = focusOnRender.current;
    focusOnRender.current = null;
    if (target === "button") editButton.current?.focus();
    if (target === "form") {
      formRef.current
        ?.querySelector<HTMLElement>(
          'input:not([type="hidden"]), textarea, [contenteditable="true"], [role="combobox"], button',
        )
        ?.focus();
    }
  }, [editing]);

  const open = useCallback(() => {
    setBaseline(initial);
    setValues(initial);
    setRestoredDraft(false);
    setError(null);
    focusOnRender.current = "form";
    setEditing(true);
  }, [initial]);

  const close = useCallback(() => {
    clearDraft(draftKey);
    setRestoredDraft(false);
    setError(null);
    focusOnRender.current = "button";
    setEditing(false);
  }, [draftKey]);

  const save = useCallback(async () => {
    if (saving || !editing) return;
    if (sameValues(values, baseline)) {
      close();
      return;
    }
    const invalid = validate?.(values) ?? null;
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(values);
      close();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't save. Try again.",
      );
    } finally {
      setSaving(false);
    }
  }, [saving, editing, values, baseline, validate, onSave, close]);

  const onKeyDownCapture = (event: React.KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey;
    if (!mod || event.altKey) return;
    if (event.key.toLowerCase() !== "s" && event.key !== "Enter") return;
    // Capture phase, so the editor never sees the keys: TipTap would insert
    // a line break for Ctrl+Enter, and the browser would open its save dialog.
    event.preventDefault();
    event.stopPropagation();
    void save();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || dirty || saving) {
      return;
    }
    // Menus render in portals outside the form; their Escape closes the menu.
    if (!(event.target instanceof Node)) return;
    if (!formRef.current?.contains(event.target)) return;
    event.preventDefault();
    close();
  };

  return {
    editing,
    values,
    setValues,
    dirty,
    saving,
    error,
    restoredDraft,
    open,
    cancel: close,
    save,
    formProps: { ref: formRef, onKeyDownCapture, onKeyDown },
    attachEditButton,
  };
}

// ── Pieces for the section's markup ──

/** The pencil button in a section heading; hidden while the form is open. */
export function SectionEditButton({
  section,
  label,
  className,
}: {
  section: Pick<SectionEdit<unknown>, "editing" | "open" | "attachEditButton">;
  /** What the button edits, for its accessible name: "Edit {label}". */
  label: string;
  className?: string;
}) {
  const { editing, open, attachEditButton } = section;
  if (editing) return null;
  return (
    <Button
      ref={attachEditButton}
      variant="ghost"
      size="sm"
      aria-label={`Edit ${label}`}
      onClick={open}
      className={cn("text-muted-foreground", className)}
    >
      <Pencil />
      Edit
    </Button>
  );
}

/**
 * Wraps a section's inputs with the keyboard shortcuts, then shows the
 * restored-draft note, any save error, and Cancel and Save beneath them.
 */
export function SectionForm<T>({
  section,
  children,
  className,
  footerClassName,
}: {
  section: SectionEdit<T>;
  children: React.ReactNode;
  className?: string;
  /** Padding for the note, error, and buttons when the inputs bring their own. */
  footerClassName?: string;
}) {
  return (
    <div {...section.formProps} className={className}>
      {children}
      <div className={footerClassName}>
        {section.restoredDraft && (
          <p className="mt-3 text-xs text-muted-foreground">
            Restored unsaved changes from your last visit.
          </p>
        )}
        {section.error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {section.error}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="ghost"
            onClick={section.cancel}
            disabled={section.saving}
          >
            Cancel
          </Button>
          <Button onClick={() => void section.save()} disabled={section.saving}>
            {section.saving ? "Saving..." : "Save"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * A titled workspace section with an Edit button in its heading: the read
 * view, or the form with Cancel and Save while editing.
 */
export function EditableSection<T>({
  section,
  title,
  icon,
  privateNote,
  form,
  children,
}: {
  section: SectionEdit<T>;
  title: string;
  icon?: React.ComponentProps<typeof WorkspaceSection>["icon"];
  privateNote?: string;
  /** The inputs, shown while editing. */
  form: React.ReactNode;
  /** The read view. */
  children: React.ReactNode;
}) {
  return (
    <WorkspaceSection
      title={title}
      icon={icon}
      privateNote={privateNote}
      action={
        <SectionEditButton section={section} label={title.toLowerCase()} />
      }
    >
      {section.editing ? (
        <SectionForm section={section}>{form}</SectionForm>
      ) : (
        children
      )}
    </WorkspaceSection>
  );
}
