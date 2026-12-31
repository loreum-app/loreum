"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { ApiError } from "@/lib/api";
import {
  isChangedMeanwhile,
  useIsLive,
  useTellEditing,
} from "@/lib/live/live-page";
import {
  useCloseOtherSections,
  useClosesForOthers,
} from "@/lib/live/open-sections";
import { SAVE_RETRIES } from "@/lib/live/use-record-form";
import {
  labelled,
  useMeanwhile,
  type ConflictWords,
  type OpenConflict,
} from "@/lib/live/use-meanwhile";
import {
  adoptDraft,
  clearDraft,
  draftKey,
  readDraft,
  readDraftOpened,
  matchesShape,
  sameValues,
  writeDraft,
} from "@/lib/drafts";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { useMembership } from "@/lib/membership-context";
import { useWorldReadOnly } from "@/lib/project-context";
import { cn } from "@/lib/utils";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import { EditConflicts } from "./edit-conflicts";
import { WorkspaceSection } from "./section";
import { SmoothHeight } from "./smooth-height";

/*
 * Per-section editing for record pages. Each section opens its own form and
 * saves only its own fields. Opening one closes the page's other sections
 * (see lib/live/open-sections), except those with unsaved changes, so several
 * can still be open at once.
 *
 * - Ctrl+S, Cmd+S, and Ctrl+Enter save the section that has focus; Escape
 *   cancels it when nothing has changed.
 * - While a section has unsaved changes, its values are kept in localStorage
 *   under its draft key (see lib/drafts), and leaving the page asks first
 *   (see useUnsavedChangesGuard). A stored draft reopens its section with
 *   the draft's values the next time the section mounts.
 * - On a page that stays up to date (see lib/live), Save merges the form with
 *   what someone else saved while it was open, and first asks about values
 *   that both changed.
 */

const NO_WORDS = labelled({ "": "This text" });

/**
 * The storage key of one section of one record. It uses ids, which a rename
 * does not change, so the drafts of other open sections survive a rename of
 * the record or the project.
 */
export function sectionDraftKey(
  projectId: string,
  recordId: string,
  section: string,
): string {
  return draftKey(projectId, recordId, section);
}

/**
 * 0.5.0 keyed section drafts by the project's slug in place of its id. The
 * first time a section looks for its draft, a draft stored that way for the
 * same record and section moves to the id-based key. Record ids are unique
 * across projects, so the record id and section identify the draft.
 */
function adoptSlugKeyedDraft(key: string): void {
  const [projectId, recordId, ...section] = key.split("/");
  adoptDraft(key, (stored) => {
    const [first, storedRecordId, ...storedSection] = stored.split("/");
    return (
      first !== projectId &&
      storedRecordId === recordId &&
      storedSection.join("/") === section.join("/")
    );
  });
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
  /** What someone else changed too, to be decided before the form can save. */
  conflicts: OpenConflict[];
  /** True when the form opened with a draft kept from an earlier visit. */
  restoredDraft: boolean;
  /**
   * Opens the form with the stored values. Focus moves to the first field
   * of the named part (see formPartProps), or of the form given formProps.
   */
  open: (part?: string) => void;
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
  /**
   * The same shortcuts for another part of the form shown elsewhere on the
   * page, such as a record's sheet beside the rail: spread on the element
   * wrapping that part, and pass its name to open to focus it.
   */
  formPartProps: (part: string) => {
    ref: (element: HTMLDivElement | null) => void;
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
  upgradeDraft,
  startsOpen = false,
  meanwhile = NO_WORDS,
}: {
  /** From sectionDraftKey: unique per project, record, and section. */
  draftKey: string;
  /** The stored values; the form opens with these. */
  initial: T;
  /**
   * Saves the values. A rejection keeps the form open with its message;
   * resolving with false keeps it open without one, for a save the author
   * withdrew, such as Back in a confirmation the save asked for.
   */
  onSave: (values: T) => Promise<void | false>;
  /** Returns a message to show instead of saving, or null when valid. */
  validate?: (values: T) => string | null;
  /** Gives a draft kept by an earlier version of the form today's shape. */
  upgradeDraft?: (draft: unknown, initial: T) => unknown;
  /** Opens the form with the stored values when the section first shows. */
  startsOpen?: boolean;
  /**
   * How the form names its values when someone else changed one too, or null
   * for a form that never merges.
   */
  meanwhile?: ConflictWords | null;
}): SectionEdit<T> {
  // A draft kept from an earlier visit reopens the form with its values. Read
  // once, on the first render: record pages render their sections only after
  // the record loads in the browser, so storage is readable here.
  // While an author views the world as a player nothing can be saved, so the
  // form keeps no draft, and leaves the author's own draft alone.
  const keepsDrafts = useMembership()?.viewingAs == null;
  const live = useIsLive() && meanwhile !== null;
  const [restorable] = useState<{ draft: T; opened: T } | null>(() => {
    if (!keepsDrafts) return null;
    adoptSlugKeyedDraft(draftKey);
    const stored = readDraft(draftKey);
    const draft =
      stored !== undefined && upgradeDraft
        ? upgradeDraft(stored, initial)
        : stored;
    if (
      draft === undefined ||
      !matchesShape(initial, draft) ||
      sameValues(draft, initial)
    )
      return null;
    const opened = live ? readDraftOpened(draftKey) : undefined;
    return {
      draft,
      opened: matchesShape(initial, opened) ? opened : initial,
    };
  });
  // A read-only world keeps any draft but never opens the form, since the
  // API would refuse the save.
  const readOnly = useWorldReadOnly();
  const [editing, setEditing] = useState(
    (startsOpen || restorable !== null) && !readOnly,
  );
  const [values, setValues] = useState<T>(restorable?.draft ?? initial);
  // The values the form opened with, for the dirty check.
  const [baseline, setBaseline] = useState<T>(restorable?.opened ?? initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoredDraft, setRestoredDraft] = useState(restorable !== null);
  const formRef = useRef<HTMLDivElement | null>(null);
  // The other parts of the form, by name (see formPartProps).
  const formParts = useRef(new Map<string, HTMLElement>());
  const editButton = useRef<HTMLButtonElement | null>(null);
  const attachEditButton = useCallback((button: HTMLButtonElement | null) => {
    editButton.current = button;
  }, []);
  // Focus moves into the form, or the part it was opened from, when the user
  // opens it, and back to the Edit button when it closes; a draft restored
  // on load leaves focus alone.
  const focusOnRender = useRef<{ part: string | undefined } | "button" | null>(
    null,
  );

  const dirty = editing && !sameValues(values, baseline);
  useTellEditing(editing);
  const {
    conflicts,
    settle,
    reset: resetConflicts,
  } = useMeanwhile({
    live: live && editing,
    opened: baseline,
    values,
    stored: initial,
    words: meanwhile ?? NO_WORDS,
    change: (next, opened) => {
      setValues(next);
      setBaseline(opened);
    },
  });

  // Drops a draft that no longer fits the form or matches what is stored.
  useEffect(() => {
    if (keepsDrafts && restorable === null) clearDraft(draftKey);
  }, [keepsDrafts, restorable, draftKey]);

  useEffect(() => {
    if (!editing || !keepsDrafts) return;
    if (dirty) writeDraft(draftKey, values, live ? baseline : undefined);
    else clearDraft(draftKey);
  }, [editing, keepsDrafts, dirty, draftKey, values, live, baseline]);

  useEffect(() => {
    const target = focusOnRender.current;
    focusOnRender.current = null;
    if (target === "button") editButton.current?.focus();
    if (target && target !== "button") {
      const container =
        (target.part && formParts.current.get(target.part)) || formRef.current;
      container
        ?.querySelector<HTMLElement>(
          'input:not([type="hidden"]), textarea, [contenteditable="true"], [role="combobox"], button',
        )
        ?.focus();
    }
  }, [editing]);

  const closeOthers = useCloseOtherSections();
  const open = useCallback(
    (part?: string) => {
      if (readOnly) return;
      if (!editing) closeOthers();
      setBaseline(initial);
      setValues(initial);
      setRestoredDraft(false);
      setError(null);
      focusOnRender.current = { part };
      setEditing(true);
    },
    [initial, readOnly, editing, closeOthers],
  );

  const closeForm = useCallback(() => {
    if (keepsDrafts) clearDraft(draftKey);
    setRestoredDraft(false);
    setError(null);
    resetConflicts();
    setEditing(false);
  }, [keepsDrafts, draftKey, resetConflicts]);

  const close = useCallback(() => {
    focusOnRender.current = "button";
    closeForm();
  }, [closeForm]);

  useClosesForOthers(editing, () => {
    if (!dirty && !saving && conflicts.length === 0) closeForm();
  });

  // Leaving the page asks first; Discard closes the form and drops its draft.
  useUnsavedChangesGuard(dirty, close);

  // Counts the refusals of one save because the record changed under it.
  const refusals = useRef(0);
  const [attempt, setAttempt] = useState(0);

  const trySave = useCallback(async () => {
    if (saving || !editing) return;
    if (sameValues(values, baseline)) {
      close();
      return;
    }
    const settled = settle();
    if (settled === null) {
      setError(null);
      return;
    }
    const invalid = validate?.(settled.values) ?? null;
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const outcome = await onSave(settled.values);
      if (outcome !== false) close();
    } catch (err) {
      if (isChangedMeanwhile(err) && refusals.current < SAVE_RETRIES) {
        // The page shows the newer values by now, so the form merges again.
        refusals.current += 1;
        setAttempt((count) => count + 1);
        return;
      }
      setError(
        err instanceof ApiError ? err.message : "Couldn't save. Try again.",
      );
    } finally {
      setSaving(false);
    }
  }, [saving, editing, values, baseline, settle, validate, onSave, close]);

  // The next try waits for the render that brings the newer values.
  const latestTry = useRef(trySave);
  useEffect(() => {
    latestTry.current = trySave;
  });
  useEffect(() => {
    if (attempt > 0) void latestTry.current();
  }, [attempt]);

  const save = useCallback(() => {
    refusals.current = 0;
    return trySave();
  }, [trySave]);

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
    const target = event.target;
    const inForm =
      formRef.current?.contains(target) ||
      [...formParts.current.values()].some((part) => part.contains(target));
    if (!inForm) return;
    event.preventDefault();
    close();
  };

  const formPartProps = (part: string) => ({
    ref: (element: HTMLDivElement | null) => {
      if (element) formParts.current.set(part, element);
      else formParts.current.delete(part);
    },
    onKeyDownCapture,
    onKeyDown,
  });

  return {
    editing,
    values,
    setValues,
    dirty,
    saving,
    error,
    conflicts,
    restoredDraft,
    open,
    cancel: close,
    save,
    formProps: { ref: formRef, onKeyDownCapture, onKeyDown },
    formPartProps,
    attachEditButton,
  };
}

// ── Pieces for the section's markup ──

/**
 * The pencil button in a section heading; hidden while the form is open and
 * in a read-only world.
 */
export function SectionEditButton({
  section,
  label,
  empty = false,
  className,
}: {
  section: Pick<SectionEdit<unknown>, "editing" | "open" | "attachEditButton">;
  /** What the button edits, for its accessible name: "Edit {label}". */
  label: string;
  /** Nothing is stored yet, so the button says Add. */
  empty?: boolean;
  className?: string;
}) {
  const { editing, open, attachEditButton } = section;
  const readOnly = useWorldReadOnly();
  if (editing || readOnly) return null;
  return (
    <Button
      ref={attachEditButton}
      variant="ghost"
      size="sm"
      aria-label={`${empty ? "Add" : "Edit"} ${label}`}
      onClick={() => open()}
      className={cn("text-muted-foreground", className)}
    >
      {empty ? <Plus /> : <Pencil />}
      {empty ? "Add" : "Edit"}
    </Button>
  );
}

/**
 * For a SectionEditButton that shows while the pointer is over its part of
 * the page, which has the class group/part, or a keyboard moves through it.
 * Screens without a pointer always show it.
 */
export const EDIT_ON_HOVER =
  "opacity-0 group-hover/part:opacity-100 group-has-focus-visible/part:opacity-100 [@media(hover:none)]:opacity-100";

/**
 * For what an EDIT_ON_HOVER button takes the place of. It takes no clicks, as
 * it would otherwise cover the button while faded.
 */
export const GIVES_WAY_ON_HOVER =
  "pointer-events-none group-hover/part:opacity-0 group-has-focus-visible/part:opacity-0 [@media(hover:none)]:opacity-0";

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
      <SectionFormFooter section={section} className={footerClassName} />
    </div>
  );
}

/**
 * The restored-draft note, any save error, and Cancel and Save, as
 * SectionForm shows them under its inputs. A section whose inputs are split
 * across the page shows one under each part.
 */
export function SectionFormFooter<T>({
  section,
  className,
}: {
  section: SectionEdit<T>;
  className?: string;
}) {
  return (
    <div className={className}>
      {section.restoredDraft && <RestoredDraftNote className="mt-3" />}
      <EditConflicts conflicts={section.conflicts} className="mt-3" />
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
        <Button
          onClick={() => void section.save()}
          disabled={section.saving || section.conflicts.length > 0}
        >
          {section.saving ? "Saving..." : "Save"}
        </Button>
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
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section}>{form}</SectionForm>
        ) : (
          children
        )}
      </SmoothHeight>
    </WorkspaceSection>
  );
}
