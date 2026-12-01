"use client";

import { useRef, useState } from "react";
import { Textarea } from "@loreum/ui/textarea";
import { openReferenceAt } from "./record-search";
import { RecordPicker, useRecordPicker } from "./record-picker";

type Props = React.ComponentProps<typeof Textarea> & {
  projectSlug: string;
  value: string;
  onValueChange: (value: string) => void;
};

/**
 * A plain Markdown textarea that offers records to link when you type "[[".
 * The menu works as in the rich text editor: Up and Down move, Enter inserts,
 * Tab and Shift+Tab switch the type filter, and Escape dismisses. The rich
 * text editor uses it for its Markdown source view.
 */
export function ReferenceSourceTextarea({
  projectSlug,
  value,
  onValueChange,
  onKeyDown,
  ...props
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // The open "[[" before the caret and what was typed after it.
  const [open, setOpen] = useState<{
    start: number;
    typed: string;
  } | null>(null);

  const track = (el: HTMLTextAreaElement) => {
    setOpen(openReferenceAt(el.value, el.selectionStart ?? el.value.length));
  };

  /**
   * Replaces "[[" and what was typed after it with `insert` and puts the
   * caret `caretOffset` characters into it, focusing the textarea if asked.
   */
  const replaceOpen = (insert: string, caretOffset: number, focus: boolean) => {
    const el = ref.current;
    if (!el || !open) return;
    const end = open.start + 2 + open.typed.length;
    onValueChange(value.slice(0, open.start) + insert + value.slice(end));
    const at = open.start + caretOffset;
    requestAnimationFrame(() => {
      if (focus) el.focus();
      el.setSelectionRange(at, at);
    });
  };

  const picker = useRecordPicker({
    projectSlug,
    query: open?.typed ?? "",
    enabled: Boolean(open),
    tabSwitchesType: true,
    onChoose: (target) => {
      const insert = `[[${target}]]`;
      replaceOpen(insert, insert.length, true);
      setOpen(null);
    },
    onClose: () => {
      setOpen(null);
      ref.current?.focus();
    },
  });

  /** The menu's search field edits what was typed after "[[". */
  const setTyped = (typed: string) => {
    if (!open) return;
    const insert = `[[${typed}`;
    const end = open.start + 2 + open.typed.length;
    const next = value.slice(0, open.start) + insert + value.slice(end);
    // Typing "]]" or "|" ends the reference, so the menu closes and the
    // caret goes back to the text.
    const stillOpen = openReferenceAt(next, open.start + insert.length);
    replaceOpen(insert, insert.length, !stillOpen);
    setOpen(stillOpen);
  };

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(null);
      }}
    >
      <Textarea
        {...props}
        ref={ref}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={Boolean(open) && picker.options.length > 0}
        aria-controls={open ? picker.listId : undefined}
        aria-activedescendant={
          open && picker.options.length
            ? picker.optionId(picker.active)
            : undefined
        }
        onChange={(e) => {
          onValueChange(e.target.value);
          track(e.target);
        }}
        onSelect={(e) => track(e.currentTarget)}
        onKeyDown={(e) => {
          if (open && picker.handleKey(e)) {
            e.preventDefault();
            return;
          }
          onKeyDown?.(e);
        }}
      />
      {open && (
        <div
          role="dialog"
          aria-label="Link to a record"
          className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-lg border bg-popover text-sm text-popover-foreground shadow-lg"
          onMouseDown={(e) => {
            if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
          }}
        >
          <RecordPicker
            picker={picker}
            onQueryChange={setTyped}
            emptyHint="Nothing in this world matches. Finish with ]] to link it anyway."
          />
        </div>
      )}
    </div>
  );
}
