"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { CollabModel, SecretSection } from "@loreum/types";
import { useAuth } from "@/lib/auth-context";
import { leftCopies, type TextPlace } from "@/lib/co-editing/kept-copies";
import type { Ending } from "@/lib/co-editing/shared-text";
import { clearDraft, readDraft } from "@/lib/drafts";
import { useTellEditing } from "@/lib/live/live-page";
import { useCloseOtherSections } from "@/lib/live/open-sections";
import { useProject, useWritesTogether } from "@/lib/project-context";
import { readableText, type SectionedText } from "@/lib/text-sections";
import { SectionGrantsContext } from "../rich-text/secret-section";
import { SectionEditButton } from "../workspace/section-edit";
import { SmoothHeight } from "../workspace/smooth-height";
import { ENDINGS } from "./messages";
import { TogetherLoader } from "./together-loader";
import { WordsPanel } from "./words-panel";

/** A record's text that authors write together. */
export interface RecordText {
  model: CollabModel;
  /** The record's id. */
  id: string;
  field: string;
  /** The record's name. */
  recordName: string;
  /** Loads the record again, after its text was saved. */
  reload: () => Promise<unknown>;
}

/** The text's place, for the open world and page. */
export function useTextPlace(
  { model, id, field, recordName }: Omit<RecordText, "reload">,
  title: string,
): TextPlace {
  const { project } = useProject();
  const href = usePathname();
  const label = `${recordName}: ${title}`;
  return useMemo(
    () => ({
      projectSlug: project.slug,
      projectId: project.id,
      model,
      id,
      field,
      label,
      href,
    }),
    [project.slug, project.id, model, id, field, label, href],
  );
}

interface Props {
  /** Left out for a text that has only the form. */
  text: RecordText | undefined;
  /** What the text is called on the page. */
  title: string;
  /** What the Edit button edits, for its accessible name. */
  editLabel: string;
  /** The key of the form's draft (sectionDraftKey). */
  draftKey: string;
  /** The stored text. */
  value: string | null;
  sections?: readonly SecretSection[];
  rows?: number;
  placeholder?: string;
  editorClassName?: string;
  /** Advice above the editor. The default says how to link records. */
  hint?: React.ReactNode;
  /** The section with today's form, opened at once if `startsOpen`. */
  form: (startsOpen: boolean) => React.ReactNode;
  /** The text as it reads while it isn't being edited. */
  readView: React.ReactNode;
  /** Places the Edit button, and the editor or the read view. */
  children: (
    editButton: React.ReactNode,
    body: React.ReactNode,
  ) => React.ReactNode;
}

/**
 * Chooses how a section's text is edited: together with others, saving by
 * itself, or in the form with Save. The form is also the way on for a text
 * that can't be edited together.
 */
export function EditedTogether({ text, form, ...props }: Props) {
  const together = useWritesTogether();
  const [inForm, setInForm] = useState<{ because?: Ending } | null>(null);
  if (!text || !together) return form(false);
  if (inForm)
    return (
      <>
        <WhyInForm because={inForm.because} />
        {form(true)}
      </>
    );
  return (
    <Together
      {...props}
      text={text}
      onUseForm={(because) => setInForm({ because })}
    />
  );
}

/** Says above the form why the text can't be edited together. */
export function WhyInForm({ because }: { because?: Ending }) {
  if (!because) return null;
  return (
    <p role="status" className="mb-3 rounded-lg border px-3 py-2.5 text-sm">
      {ENDINGS[because]}
    </p>
  );
}

const LINK_HINT = (
  <p className="text-xs text-muted-foreground">
    Type [[ to link to a character, place, or anything else in this world.
  </p>
);

function Together({
  text,
  title,
  editLabel,
  draftKey,
  value,
  sections,
  rows,
  placeholder,
  editorClassName,
  hint = LINK_HINT,
  onUseForm,
  readView,
  children,
}: Omit<Props, "text" | "form"> & {
  text: RecordText;
  onUseForm: (because?: Ending) => void;
}) {
  const userId = useAuth().user?.id;
  const place = useTextPlace(text, title);
  // "again" reopens it for changes that an earlier visit couldn't save, and
  // leaves the caret where it is.
  const [editing, setEditing] = useState<"opened" | "again" | null>(null);
  const [draft, dismissDraft] = useFormDraft(
    draftKey,
    readableText(value ?? "", sections ?? []),
  );
  const { model, id, field, reload } = text;

  useEffect(() => {
    if (!userId) return;
    let stale = false;
    void leftCopies(userId).then((copies) => {
      const left = copies.some(
        ({ place: at }) =>
          at.model === model && at.id === id && at.field === field,
      );
      if (left && !stale) setEditing((current) => current ?? "again");
    });
    return () => {
      stale = true;
    };
  }, [userId, model, id, field]);

  // Focus goes back to the Edit button when the text closes.
  const returnsFocus = useRef(false);
  const attachEditButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !returnsFocus.current) return;
    returnsFocus.current = false;
    button.focus();
  }, []);

  // A failure leaves the page as it was; the text itself is saved.
  const reloaded = () => reload().catch(() => {});

  const grants = useMemo(
    () =>
      new Map((sections ?? []).map((one) => [one.id, one.grantCount] as const)),
    [sections],
  );

  const closeOthers = useCloseOtherSections();
  const isOpen = editing !== null && userId !== undefined;
  useTellEditing(isOpen);
  return children(
    <SectionEditButton
      section={{
        editing: isOpen,
        open: () => {
          closeOthers();
          setEditing("opened");
        },
        attachEditButton,
      }}
      label={editLabel}
    />,
    <>
      {draft !== null && (
        <div className="mb-4">
          <WordsPanel
            message="You typed here before Loreum saved texts by itself, and this was never saved. Copy what you need into the text. This browser keeps it until you dismiss it or sign out."
            words={draft}
            onDismiss={dismissDraft}
          />
        </div>
      )}
      <SmoothHeight view={isOpen}>
        {isOpen ? (
          <SectionGrantsContext.Provider value={grants}>
            <div className="mb-3">{hint}</div>
            <TogetherLoader
              place={place}
              userId={userId}
              label={title}
              rows={rows}
              placeholder={placeholder}
              className={editorClassName}
              autoFocus={editing === "opened"}
              holdsEarlierChanges={editing === "again"}
              onDone={(by) =>
                void reloaded().then(() => {
                  returnsFocus.current = by === "author";
                  setEditing(null);
                })
              }
              // The form opens with the text as it is now.
              onUseForm={(because) =>
                void reloaded().then(() => onUseForm(because))
              }
            />
          </SectionGrantsContext.Provider>
        ) : (
          readView
        )}
      </SmoothHeight>
    </>,
  );
}

/**
 * Changes that the form with Save kept in this browser and never saved, to be
 * copied from now on. Null when there are none.
 */
function useFormDraft(
  key: string,
  saved: string,
): [words: string | null, dismiss: () => void] {
  // Read once: these sections render only in the browser, with the record.
  const [words, setWords] = useState(() => {
    const draft = readDraft(key) as string | Partial<SectionedText> | undefined;
    const text = typeof draft === "string" ? draft : draft?.text;
    if (typeof text !== "string") return null;
    const sections =
      typeof draft === "object" && Array.isArray(draft.sections)
        ? draft.sections
        : [];
    const kept = readableText(text, sections);
    return kept === saved ? null : kept;
  });
  const nothing = words === null;
  useEffect(() => {
    if (nothing) clearDraft(key);
  }, [nothing, key]);
  return [words, () => setWords(null)];
}
