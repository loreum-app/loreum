"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import type { ConversationLine } from "@loreum/types";
import { cn } from "@/lib/utils";
import {
  anotherReply,
  childrenOf,
  stepAfter,
} from "@/lib/quests/conversations-tree";
import { useConversation, useTypedText } from "./editor-context";

/** What a line of each kind is called, and what its empty field asks for. */
export const LINE_KINDS = {
  LINE: { name: "Line", placeholder: "What do they say?" },
  REPLY: { name: "Reply", placeholder: "What can be answered?" },
  ENDING: { name: "Outcome", placeholder: "Name this outcome" },
  JUMP: { name: "Jump", placeholder: "" },
  CHECK: { name: "Check", placeholder: "" },
  SECTION: { name: "Section", placeholder: "Name this section" },
} as const;

/**
 * The text of the selected line, edited in place. Enter adds a reply, to a
 * line or after the reply being written; Ctrl+Enter goes to what follows, or
 * writes it; and Shift+Enter breaks the line. Backspace removes an empty new
 * line.
 */
export function LineTextField({
  line,
  label,
  className,
}: {
  line: ConversationLine;
  label: string;
  className?: string;
}) {
  const { editor, snapshot, select, add, move, focusRequest } =
    useConversation();
  const typed = useTypedText(editor, line.id);
  const ref = useRef<HTMLTextAreaElement>(null);
  const text = typed?.text ?? line.text;

  useEffect(() => {
    const field = ref.current;
    if (!field || focusRequest === 0) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [focusRequest]);

  const goOn = (toWhatFollows: boolean) => {
    editor.leave();
    const { tree } = editor.getSnapshot();
    const follows = stepAfter(tree, line.id);
    const step = toWhatFollows
      ? follows
      : (anotherReply(tree, line.id) ?? follows);
    if (step?.kind === "go") select(step.lineId, { focus: true });
    else if (step) add(step.line, step.place);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter while an input method is composing accepts its suggestion.
    if (event.nativeEvent.isComposing) return;
    const emptyNewLine = snapshot.newLineId === line.id && text.trim() === "";
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      // Going on would drop a new line that has no text.
      if (!emptyNewLine) goOn(event.ctrlKey || event.metaKey);
    } else if (event.key === "Backspace" && emptyNewLine) {
      event.preventDefault();
      const siblings = childrenOf(snapshot.tree, line.parentId);
      const before = siblings[siblings.indexOf(line) - 1];
      editor.remove(line.id);
      select(before?.id ?? line.parentId, { focus: true });
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      const row = event.currentTarget.closest<HTMLElement>("[data-line-row]");
      editor.leave();
      if (emptyNewLine) select(line.parentId);
      else row?.focus({ preventScroll: true });
    } else if (
      event.altKey &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      event.preventDefault();
      move(line.id, event.key === "ArrowUp" ? -1 : 1);
    }
  };

  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label={label}
      placeholder={LINE_KINDS[line.kind].placeholder}
      value={text}
      onChange={(event) => editor.type(line.id, { text: event.target.value })}
      onBlur={editor.flush}
      onKeyDown={onKeyDown}
      className={cn(
        "field-sizing-content block w-full min-w-0 resize-none bg-transparent outline-none placeholder:text-muted-foreground",
        className,
      )}
    />
  );
}
