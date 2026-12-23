"use client";

import { Fragment, useMemo, type ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  CornerUpLeft,
  Flag,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { returnsToReplies } from "@loreum/references";
import type { ConversationLine } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { InlineReferences } from "@/components/references/inline-references";
import {
  DragHandle,
  reorderAnnouncements,
  reorderInstructions,
  SortableRow,
  useReorderSensors,
  type DragHandleProps,
} from "@/components/storyboard/sortable";
import { cn } from "@/lib/utils";
import { CONVERSATION_TEXT_LIMITS } from "@/lib/quests/conversations-api";
import {
  branchOf,
  childrenOf,
  kindsAllowedAfter,
  kindsInPlaceOf,
  moveLineChange,
  quoted,
} from "@/lib/quests/conversations-tree";
import { PhraseChip } from "../phrase-chip";
import { SpeakerAvatar } from "../speaker-avatar";
import { useConversation, useTypedText } from "./editor-context";
import { EndingDestinations } from "./ending-destinations";
import { ADDITIONS, LineMenu, useAddAfter } from "./line-menu";
import { LINE_KINDS, LineTextField } from "./line-text-field";
import { SpeakerField } from "./speaker-field";

const short = (text: string) =>
  text.length > 60 ? `${text.slice(0, 57).trimEnd()}...` : text;

/** What a screen reader calls a line. */
function lineName(line: ConversationLine): string {
  if (line.kind === "JUMP") return "Jump";
  const { name } = LINE_KINDS[line.kind];
  const by =
    line.kind === "LINE" && line.speaker ? ` by ${line.speaker.name}` : "";
  return line.text ? `${name}${by}: ${short(line.text)}` : `${name}${by}`;
}

/** The whole conversation, as it reads. */
export function ConversationTree() {
  const { snapshot, readOnly, add } = useConversation();
  const openings = childrenOf(snapshot.tree, null);
  return (
    <div className="space-y-3.5">
      {openings.length > 1 && (
        <p className="px-3.5 text-sm text-muted-foreground">
          The first opening line whose conditions hold is spoken.
        </p>
      )}
      <SiblingList lines={openings} label="Opening lines">
        {(line, handle) => (
          <LineAndAfter line={line} handle={handle} depth={0} />
        )}
      </SiblingList>
      {openings.length === 0 && readOnly && (
        <p className="py-12 text-center text-sm text-muted-foreground">
          This conversation has no lines yet.
        </p>
      )}
      {openings.length === 0 && !readOnly && (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-sm text-muted-foreground">
            This conversation has no lines yet.
          </p>
          <Button onClick={() => add("LINE", { parentId: null })}>
            Write the first line
          </Button>
        </div>
      )}
    </div>
  );
}

/** Lines beside each other, reordered by dragging or from the keyboard. */
function SiblingList({
  lines,
  label,
  className,
  children,
}: {
  lines: readonly ConversationLine[];
  label: string;
  className?: string;
  children: (
    line: ConversationLine,
    handle: DragHandleProps | null,
  ) => ReactNode;
}) {
  const { editor, snapshot, readOnly } = useConversation();
  const sensors = useReorderSensors();
  const ids = lines.map((line) => line.id);
  const nameOf = (id: UniqueIdentifier) => {
    const line = snapshot.tree.byId.get(String(id));
    return line ? lineName(line) : "the line";
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    editor.leave();
    const change = moveLineChange(
      editor.getSnapshot().tree,
      String(active.id),
      ids.indexOf(String(over.id)),
    );
    if (change) editor.change(change);
  };
  if (lines.length === 0) return null;
  const sortable = !readOnly && lines.length > 1 && !snapshot.newLineId;
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{
        announcements: reorderAnnouncements(nameOf),
        screenReaderInstructions: reorderInstructions,
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol aria-label={label} className={cn("space-y-3.5", className)}>
          {lines.map((line) => (
            <SortableRow
              key={line.id}
              id={line.id}
              disabled={!sortable}
              className="rounded-xl"
            >
              {(handle) => children(line, sortable ? handle : null)}
            </SortableRow>
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

/**
 * How far a list of replies and what follows a reply are indented. Deep
 * replies are indented less, so a long exchange keeps room for its text.
 */
function indents(depth: number): { list: string; follow: string } {
  if (depth < 4) {
    return { list: "md:ml-7", follow: "ml-[11px] pl-2 md:pl-[22px]" };
  }
  return depth < 12
    ? { list: "", follow: "ml-1 pl-1 md:ml-[11px] md:pl-3" }
    : { list: "", follow: "ml-0 pl-1" };
}

/** A line and everything that follows it. */
function LineAndAfter({
  line,
  handle,
  depth,
}: {
  line: ConversationLine;
  handle?: DragHandleProps | null;
  depth: number;
}) {
  return (
    <>
      <SpokenLine line={line} handle={handle ?? null} />
      <Following parentId={line.id} depth={depth} />
    </>
  );
}

/** What follows a line or a reply. Lines after lines are not indented. */
function Following({ parentId, depth }: { parentId: string; depth: number }) {
  const { snapshot } = useConversation();
  const lines = childrenOf(snapshot.tree, parentId);
  const [first] = lines;
  if (!first) return <AddFollowing parentId={parentId} />;
  if (first.kind === "REPLY") {
    return <Replies parentId={parentId} lines={lines} depth={depth} />;
  }
  return lines.map((line) => (
    <Fragment key={line.id}>
      {line.kind === "LINE" ? (
        <LineAndAfter line={line} depth={depth} />
      ) : line.kind === "ENDING" ? (
        <EndingLine line={line} />
      ) : (
        <JumpLine line={line} />
      )}
    </Fragment>
  ));
}

function Replies({
  parentId,
  lines,
  depth,
}: {
  parentId: string;
  lines: readonly ConversationLine[];
  depth: number;
}) {
  const { add, readOnly, selectedId } = useConversation();
  const { list } = indents(depth);
  // The first replies always offer another; deeper ones do while the author
  // works on them, and from the line's menu.
  const offersReply =
    !readOnly &&
    (depth === 0 ||
      selectedId === parentId ||
      lines.some((line) => line.id === selectedId));
  return (
    <div className={cn("mt-3.5 space-y-3.5", list)}>
      <SiblingList lines={lines} label="Replies">
        {(line, handle) => (
          <ReplyAndAfter line={line} handle={handle} depth={depth} />
        )}
      </SiblingList>
      {offersReply && (
        <Button
          variant="outline"
          size={depth === 0 ? "lg" : "sm"}
          onClick={() => add("REPLY", { parentId })}
        >
          <Plus />
          Add reply
        </Button>
      )}
    </div>
  );
}

/** Buttons for what can follow a line that nothing follows yet. */
function AddFollowing({ parentId }: { parentId: string }) {
  const { snapshot, readOnly, pick } = useConversation();
  const addAfter = useAddAfter();
  if (pick) return null;
  if (readOnly) {
    return (
      <p className="mt-2 pl-3 text-sm text-muted-foreground md:pl-[60px]">
        Nothing follows this yet.
      </p>
    );
  }
  // A new line without text can't be followed yet.
  if (snapshot.newLineId === parentId) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-1 pl-1 md:pl-[52px]">
      {kindsAllowedAfter(snapshot.tree, parentId).map((kind) => {
        const { label, icon: Icon } = ADDITIONS[kind];
        return (
          <Button
            key={kind}
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => addAfter(kind, parentId)}
          >
            <Icon />
            {kind === "LINE" ? "Add a line" : label}
          </Button>
        );
      })}
    </div>
  );
}

/** The controls beside a line: hidden until it is pointed at or selected. */
function RowControls({
  line,
  handle,
}: {
  line: ConversationLine;
  handle: DragHandleProps | null;
}) {
  const { readOnly, selectedId, detailsInSheet, openDetails } =
    useConversation();
  if (readOnly) return null;
  const selected = selectedId === line.id;
  const name = lineName(line);
  return (
    <span
      className={cn(
        "flex shrink-0 items-center transition-opacity",
        // On touch screens nothing hovers, so only the selected line has them.
        !selected &&
          "pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 max-md:hidden",
      )}
    >
      {selected && detailsInSheet && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Open details"
          className="text-muted-foreground"
          onClick={openDetails}
        >
          <SlidersHorizontal />
        </Button>
      )}
      {handle && (
        <DragHandle
          label={`Reorder ${name}`}
          handle={selected ? handle : { ...handle, tabIndex: -1 }}
        />
      )}
      <LineMenu
        line={line}
        label={`Actions for ${name}`}
        tabIndex={selected ? undefined : -1}
        className="text-muted-foreground"
      />
    </span>
  );
}

/**
 * A line's text: a field while the line is selected, and otherwise plain
 * text with its [[links]], which turns into the field when it gets focus.
 */
function LineText({
  line,
  className,
  decorate = (text) => text,
}: {
  line: ConversationLine;
  className?: string;
  decorate?: (text: string) => string;
}) {
  const { editor, projectSlug, readOnly, selectedId, select, pick } =
    useConversation();
  const typed = useTypedText(editor, line.id);
  if (selectedId === line.id && !readOnly && !pick) {
    return (
      <LineTextField line={line} label={lineName(line)} className={className} />
    );
  }
  const text = typed?.text ?? line.text;
  const content = (
    <InlineReferences projectSlug={projectSlug} text={decorate(text)} />
  );
  const classes = cn("whitespace-pre-wrap break-words", className);
  if (readOnly || pick) return <div className={classes}>{content}</div>;
  return (
    <div
      role="textbox"
      aria-multiline
      aria-label={lineName(line)}
      tabIndex={0}
      className={cn(classes, "cursor-text")}
      onFocus={(event) => {
        // A link inside takes focus for itself.
        if (event.target === event.currentTarget) {
          select(line.id, { focus: true });
        }
      }}
    >
      {content}
    </div>
  );
}

/** The kinds an empty new line can still become. */
function KindSwitch({ line }: { line: ConversationLine }) {
  const { editor, snapshot, startPick } = useConversation();
  const typed = useTypedText(editor, line.id);
  if (snapshot.newLineId !== line.id || typed?.text?.trim()) return null;
  const kinds = kindsInPlaceOf(snapshot.tree, line);
  if (kinds.length < 2) return null;
  return (
    <div
      role="group"
      aria-label="What this is"
      className="mt-2 flex flex-wrap items-center gap-1"
    >
      {kinds.map((kind) => (
        <Button
          key={kind}
          size="xs"
          variant={kind === line.kind ? "secondary" : "ghost"}
          aria-pressed={kind === line.kind}
          // Focus stays in the text field.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (kind !== "JUMP") {
              editor.setNewLineKind(kind);
              return;
            }
            const place = { parentId: line.parentId };
            editor.remove(line.id);
            startPick({ kind: "new", place });
          }}
        >
          {kind === "JUMP" ? "Go to another line" : LINE_KINDS[kind].name}
        </Button>
      ))}
    </div>
  );
}

function Conditions({ line }: { line: ConversationLine }) {
  return line.onlyIf.map((text) => (
    <PhraseChip key={text} kind="needed" text={text} />
  ));
}

function Results({ line }: { line: ConversationLine }) {
  return line.makesTrue.map((text) => (
    <PhraseChip key={text} kind="made-true" text={text} />
  ));
}

function useRow(line: ConversationLine) {
  const { selectedId, select, readOnly, pick } = useConversation();
  const selectable = !readOnly && !pick;
  return {
    selected: selectedId === line.id && !readOnly,
    rowProps: {
      "data-line-row": line.id,
      tabIndex: -1,
      // A click beside the text selects the line too.
      onClick: (event: React.MouseEvent<HTMLElement>) => {
        const inControl = (event.target as HTMLElement).closest(
          "a, button, input, textarea, [role=menu]",
        );
        if (selectable && !inControl && selectedId !== line.id) {
          select(line.id, { focus: true });
        }
      },
    },
  };
}

const SELECTED = "border-signal bg-card";

/** A LINE: who says it, how, and what. */
function SpokenLine({
  line,
  handle,
}: {
  line: ConversationLine;
  handle: DragHandleProps | null;
}) {
  const { pick, finishPick } = useConversation();
  const { selected, rowProps } = useRow(line);
  return (
    <div
      {...rowProps}
      className={cn(
        "group/row relative flex gap-3 rounded-xl border-2 border-transparent px-2 py-2.5 outline-none focus-visible:border-ring md:px-3",
        selected && SELECTED,
      )}
    >
      <SpeakerAvatar
        speaker={line.speaker}
        className="size-7 text-[11px] md:size-8 md:text-xs"
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-h-5 items-center gap-2">
          {selected ? (
            <SelectedByline line={line} />
          ) : (
            <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">
              <span
                className={cn(
                  "font-semibold",
                  line.speaker && "text-foreground",
                )}
              >
                {line.speaker?.name ?? "Narrator"}
              </span>
              {line.direction && `, ${line.direction}`}
            </p>
          )}
          <span className="-my-1.5 ml-auto">
            <RowControls line={line} handle={handle} />
          </span>
        </div>
        <LineText
          line={line}
          decorate={line.speaker ? quoted : undefined}
          className="mt-1 text-base leading-6"
        />
        {(line.onlyIf.length > 0 || line.makesTrue.length > 0) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Conditions line={line} />
            <Results line={line} />
          </div>
        )}
        {selected && <KindSwitch line={line} />}
      </div>
      {pick && (
        <button
          type="button"
          aria-label={`Go to ${lineName(line)}`}
          onClick={() => finishPick(line.id)}
          className="absolute inset-0 cursor-pointer rounded-xl border-2 border-dashed border-signal/60 hover:bg-signal/10 focus-visible:bg-signal/10 focus-visible:outline-2 focus-visible:outline-ring"
        />
      )}
    </div>
  );
}

/** Who speaks and how, edited in place on the selected line. */
function SelectedByline({ line }: { line: ConversationLine }) {
  const { editor } = useConversation();
  const typed = useTypedText(editor, line.id);
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
      <SpeakerField
        line={line}
        className="h-6 w-auto max-w-full rounded-md border-transparent bg-transparent px-1 py-0 text-[13px] font-semibold -ml-1 hover:bg-muted dark:bg-transparent"
      />
      <Input
        aria-label="How it’s said"
        placeholder="How it’s said"
        maxLength={CONVERSATION_TEXT_LIMITS.direction}
        value={typed?.direction ?? line.direction ?? ""}
        onChange={(event) =>
          editor.type(line.id, { direction: event.target.value })
        }
        onBlur={editor.flush}
        className="h-6 w-auto min-w-24 max-w-full flex-1 rounded-md border-transparent bg-transparent px-1 py-0 text-[13px] text-muted-foreground hover:bg-muted md:text-[13px] dark:bg-transparent"
      />
    </div>
  );
}

/** A REPLY and what it leads to, which can be collapsed. */
function ReplyAndAfter({
  line,
  handle,
  depth,
}: {
  line: ConversationLine;
  handle: DragHandleProps | null;
  depth: number;
}) {
  const { snapshot, collapsed, toggleCollapsed } = useConversation();
  const { selected, rowProps } = useRow(line);
  const isCollapsed = collapsed.has(line.id);
  const under = useMemo(
    () => (isCollapsed ? branchOf(snapshot.tree, line.id).length - 1 : 0),
    [isCollapsed, snapshot.tree, line.id],
  );
  const { follow } = indents(depth);
  const Chevron = isCollapsed ? ChevronRight : ChevronDown;
  return (
    <div className="space-y-2">
      <div
        {...rowProps}
        className="group/row flex items-start gap-1.5 rounded-xl outline-none focus-visible:outline-2 focus-visible:outline-ring md:gap-2.5"
      >
        <button
          type="button"
          aria-label={
            isCollapsed ? "Show what follows this reply" : "Collapse this reply"
          }
          aria-expanded={!isCollapsed}
          onClick={() => toggleCollapsed(line.id)}
          className="mt-2 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Chevron aria-hidden className="size-4" />
        </button>
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5",
            selected && "flex-1",
          )}
        >
          <div
            className={cn(
              "min-w-0 max-w-full rounded-xl border-2 border-transparent bg-muted px-3 py-1.5",
              selected && cn("w-full", SELECTED),
            )}
          >
            <LineText
              line={line}
              decorate={quoted}
              className="text-[15px] leading-6 font-medium"
            />
            {selected && <KindSwitch line={line} />}
          </div>
          {line.direction && (
            <span className="text-[13px] text-muted-foreground">
              {line.direction}
            </span>
          )}
          <Conditions line={line} />
          <Results line={line} />
          {under > 0 && (
            <button
              type="button"
              onClick={() => toggleCollapsed(line.id)}
              className="rounded-md text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              {under} {under === 1 ? "line" : "lines"} hidden
            </button>
          )}
        </div>
        <span className="mt-1.5">
          <RowControls line={line} handle={handle} />
        </span>
      </div>
      {!isCollapsed && (
        <div className={cn("border-l", follow)}>
          <Following parentId={line.id} depth={depth + 1} />
        </div>
      )}
    </div>
  );
}

/** The frame of an ending or a jump, in line with the text above it. */
function QuietRow({
  line,
  icon: Icon,
  children,
}: {
  line: ConversationLine;
  icon: typeof Flag;
  children: ReactNode;
}) {
  const { selected, rowProps } = useRow(line);
  return (
    <div
      {...rowProps}
      className={cn(
        "group/row flex items-start gap-2 rounded-xl border-2 border-transparent py-1 pr-2 pl-2 text-sm text-muted-foreground outline-none focus-visible:border-ring md:ml-[46px] md:pl-3",
        selected && SELECTED,
      )}
    >
      <Icon aria-hidden className="mt-1 size-3.5 shrink-0" />
      <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        {children}
      </div>
      <RowControls line={line} handle={null} />
    </div>
  );
}

/** An ENDING, with where each quest goes from it. */
function EndingLine({ line }: { line: ConversationLine }) {
  const { snapshot, quests } = useConversation();
  const { selected } = useRow(line);
  const isNew = snapshot.newLineId === line.id;
  return (
    <QuietRow line={line} icon={Flag}>
      <span className="flex min-w-0 items-baseline gap-1">
        <span className="shrink-0">Ends with</span>
        <LineText
          line={line}
          className={cn(
            "font-semibold text-foreground",
            selected && "min-w-48",
          )}
        />
        {quests.length > 0 && !isNew && !selected && (
          <span className="-ml-1">, then</span>
        )}
      </span>
      {!isNew && <EndingDestinations lineId={line.id} />}
      <Conditions line={line} />
      <Results line={line} />
      {selected && <KindSwitch line={line} />}
    </QuietRow>
  );
}

/** A JUMP, saying where the conversation goes on. */
function JumpLine({ line }: { line: ConversationLine }) {
  const { snapshot, select, readOnly } = useConversation();
  const back = returnsToReplies(snapshot.lines, line.id);
  const target = snapshot.tree.byId.get(line.goesToId ?? "");
  const text = back
    ? "Goes back to the replies above"
    : `Goes to ${target ? quoted(short(target.text)) : "a line that is gone"}`;
  return (
    <QuietRow line={line} icon={back ? CornerUpLeft : CornerDownRight}>
      {readOnly ? (
        <span>{text}</span>
      ) : (
        <button
          type="button"
          className="rounded text-left break-words focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => select(line.id)}
        >
          {text}
        </button>
      )}
      <Conditions line={line} />
      <Results line={line} />
    </QuietRow>
  );
}
