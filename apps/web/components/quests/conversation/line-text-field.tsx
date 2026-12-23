"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import type { ConversationLine } from "@loreum/types";
import { cn } from "@/lib/utils";
import {
  anotherReply,
  childrenOf,
  kindsInPlaceOf,
  stepAfter,
} from "@/lib/quests/conversations-tree";
import { useConversation, useTypedText } from "./editor-context";

/** What a line of each kind is called, and what its empty field asks for. */
export const LINE_KINDS = {
  LINE: { name: "Line", placeholder: "What do they say?" },
  REPLY: { name: "Reply", placeholder: "What can be answered?" },
  ENDING: { name: "Ending", placeholder: "Name this ending" },
  JUMP: { name: "Jump", placeholder: "" },
} as const;

/**
 * The text of the selected line, edited in place. Enter goes on to the next
 * line, Ctrl+Enter starts another reply, and Shift+Enter breaks the line. On
 * an empty new line, Enter changes its kind and Backspace removes it.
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

  const changeKind = () => {
    const kinds = kindsInPlaceOf(snapshot.tree, line).filter(
      (kind) => kind !== "JUMP",
    );
    const next = kinds[(kinds.indexOf(line.kind as never) + 1) % kinds.length];
    if (next && next !== line.kind) editor.setNewLineKind(next);
  };

  const goOn = (toAnotherReply: boolean) => {
    editor.leave();
    const { tree } = editor.getSnapshot();
    // A new line left without text is gone, so go on from the one above it.
    const from = tree.byId.has(line.id) ? line.id : line.parentId;
    if (from === null) return;
    const step = toAnotherReply
      ? anotherReply(tree, from)
      : stepAfter(tree, from);
    if (step?.kind === "go") select(step.lineId, { focus: true });
    else if (step) add(step.line, step.place);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter while an input method is composing accepts its suggestion.
    if (event.nativeEvent.isComposing) return;
    const emptyNewLine = snapshot.newLineId === line.id && text.trim() === "";
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const modifier = event.ctrlKey || event.metaKey;
      if (emptyNewLine && !modifier) changeKind();
      else goOn(modifier);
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
