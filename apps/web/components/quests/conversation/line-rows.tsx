"use client";

import { useEffect, useRef, type ReactNode } from "react";
import {
  Check,
  ChevronsUpDown,
  CornerDownRight,
  CornerUpLeft,
  Dices,
  Flag,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { factPhrase, returnsToReplies } from "@loreum/references";
import type { CheckOutcome, ConversationLine } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { InlineReferences } from "@/components/references/inline-references";
import {
  DragHandle,
  type DragHandleProps,
} from "@/components/storyboard/sortable";
import { cn } from "@/lib/utils";
import { CONVERSATION_TEXT_LIMITS } from "@/lib/quests/conversations-api";
import {
  followersAt,
  moveUnderChange,
  quoted,
} from "@/lib/quests/conversations-tree";
import { FactChip } from "../fact-chip";
import { PersonAvatar } from "../person-avatar";
import { useConversation, useTypedText } from "./editor-context";
import { EndingDestinations } from "./ending-destinations";
import { LineMenu } from "./line-menu";
import { LINE_KINDS, LineTextField } from "./line-text-field";
import { DropLine, useMovable } from "./move-lines";
import { GoToMenu } from "./next-steps";
import { SpeakerField } from "./speaker-field";

/*
 * One line of each kind, as the outline and the flowchart show it. What
 * follows a line is for each view to place.
 */

const short = (text: string) =>
  text.length > 60 ? `${text.slice(0, 57).trimEnd()}...` : text;

/** What a screen reader calls a line. */
export function lineName(line: ConversationLine): string {
  if (line.kind === "JUMP") return "Jump";
  if (line.kind === "CHECK") {
    return ["Check:", line.text, line.difficulty].filter(Boolean).join(" ");
  }
  const { name } = LINE_KINDS[line.kind];
  const by =
    line.kind === "LINE" && line.speaker ? ` by ${line.speaker.name}` : "";
  return line.text ? `${name}${by}: ${short(line.text)}` : `${name}${by}`;
}

/** The controls beside a line: hidden until it is pointed at or selected. */
function RowControls({
  line,
  handle,
  className,
}: {
  line: ConversationLine;
  handle: DragHandleProps | null;
  className?: string;
}) {
  const { readOnly, pick, selectedId, detailsInSheet, openDetails } =
    useConversation();
  if (readOnly || pick) return null;
  const selected = selectedId === line.id;
  const name = lineName(line);
  return (
    <span
      className={cn(
        "flex shrink-0 items-center transition-opacity",
        // On touch screens nothing hovers, so only the selected line has them.
        !selected &&
          "pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 max-md:hidden",
        className,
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
          label={`Move ${name}`}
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

function Conditions({ line }: { line: ConversationLine }) {
  return line.conditions.map((condition, index) => (
    <FactChip key={index} kind="condition" text={factPhrase(condition)} />
  ));
}

function Results({ line }: { line: ConversationLine }) {
  return line.outcomes.map((outcome, index) => (
    <FactChip key={index} kind="outcome" text={factPhrase(outcome)} />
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
/** In the flowchart every line is a card of its own. */
const CHART_CARD = "border-border bg-card";

/** A LINE: who says it, how, and what. */
export function SpokenLine({ line }: { line: ConversationLine }) {
  const { snapshot, pick, finishPick, view } = useConversation();
  const { selected, rowProps } = useRow(line);
  const { rowRef, handle, moving, dropSide } = useMovable(line);
  const chart = view === "flowchart";
  const pickable =
    pick !== null &&
    (pick.kind !== "move" ||
      moveUnderChange(snapshot.tree, pick.replyId, line.id) !== null);
  return (
    <div
      {...rowProps}
      ref={rowRef}
      className={cn(
        "group/row relative flex gap-3 rounded-xl border-2 border-transparent px-2 py-2.5 outline-none focus-visible:border-ring md:px-3",
        chart && CHART_CARD,
        selected && SELECTED,
        moving && "opacity-45",
      )}
    >
      <DropLine side={dropSide} />
      {!chart && (
        <PersonAvatar
          person={line.speaker}
          className="size-7 text-[11px] md:size-8 md:text-xs"
        />
      )}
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
          className={cn(
            "mt-1",
            chart ? "text-[15px] leading-[22px]" : "text-base leading-6",
          )}
        />
        {(line.conditions.length > 0 || line.outcomes.length > 0) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Conditions line={line} />
            <Results line={line} />
          </div>
        )}
      </div>
      {pickable && (
        <button
          type="button"
          aria-label={`${pick.kind === "move" ? "Move under" : "Go to"} ${lineName(line)}`}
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

/** A REPLY, with its conditions beside it or, in the flowchart, below it. */
export function ReplyRow({
  line,
  before,
  after,
}: {
  line: ConversationLine;
  /** The button that collapses it, in the outline. */
  before?: ReactNode;
  after?: ReactNode;
}) {
  const { view } = useConversation();
  const { selected, rowProps } = useRow(line);
  const { rowRef, handle, moving, dropSide } = useMovable(line);
  const chart = view === "flowchart";
  return (
    <div
      {...rowProps}
      ref={rowRef}
      className={cn(
        "group/row relative flex items-start gap-1.5 rounded-xl outline-none focus-visible:outline-2 focus-visible:outline-ring md:gap-2.5",
        moving && "opacity-45",
      )}
    >
      <DropLine side={dropSide} across={chart} />
      {before}
      <div
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5",
          (selected || chart) && "flex-1",
        )}
      >
        <div
          className={cn(
            "min-w-0 max-w-full rounded-xl border-2 border-transparent bg-muted px-3 py-1.5",
            chart && "w-full",
            selected && cn("w-full", SELECTED),
          )}
        >
          <LineText
            line={line}
            decorate={quoted}
            className="text-[15px] leading-6 font-medium"
          />
          {chart && (
            // Over the card's edge, so short replies stay short.
            <RowControls
              line={line}
              handle={handle}
              className="absolute right-2 -bottom-4 z-10 rounded-lg border bg-popover"
            />
          )}
        </div>
        {line.direction && (
          <span className="text-[13px] text-muted-foreground">
            {line.direction}
          </span>
        )}
        <Conditions line={line} />
        <Results line={line} />
        {after}
      </div>
      {!chart && (
        <span className="mt-1.5">
          <RowControls line={line} handle={handle} />
        </span>
      )}
    </div>
  );
}

/** The frame of an ending, a jump, or a check. */
function QuietRow({
  line,
  icon: Icon,
  children,
}: {
  line: ConversationLine;
  icon: typeof Flag;
  children: ReactNode;
}) {
  const { view } = useConversation();
  const { selected, rowProps } = useRow(line);
  return (
    <div
      {...rowProps}
      className={cn(
        "group/row flex items-start gap-2 rounded-xl border-2 border-transparent py-1 pr-2 pl-2 text-sm text-muted-foreground outline-none focus-visible:border-ring",
        view === "flowchart" && CHART_CARD,
        selected && SELECTED,
      )}
    >
      <Icon aria-hidden className="mt-1.5 size-3.5 shrink-0" />
      <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        {children}
      </div>
      <RowControls line={line} handle={null} />
    </div>
  );
}

/** An ENDING, with where each quest goes from it. */
export function EndingLine({ line }: { line: ConversationLine }) {
  const { snapshot, quests, view } = useConversation();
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
            selected && "min-w-32",
          )}
        />
        {quests.length > 0 && !isNew && !selected && view === "outline" && (
          <span className="-ml-1">, then</span>
        )}
      </span>
      {!isNew && <EndingDestinations lineId={line.id} />}
      <Conditions line={line} />
      <Results line={line} />
    </QuietRow>
  );
}

/** A JUMP, saying where the conversation goes on. */
export function JumpLine({ line }: { line: ConversationLine }) {
  const { snapshot, select, readOnly, pick } = useConversation();
  const back = returnsToReplies(snapshot.lines, line.id);
  const target = snapshot.tree.byId.get(line.goesToId ?? "");
  const place =
    target?.kind === "SECTION"
      ? target.text || "an unnamed section"
      : target
        ? quoted(short(target.text))
        : "a line that is gone";
  const fixed = readOnly || pick !== null;
  return (
    <QuietRow line={line} icon={back ? CornerUpLeft : CornerDownRight}>
      {back ? (
        fixed ? (
          <span>Back to the replies</span>
        ) : (
          <button
            type="button"
            className="rounded text-left focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => select(line.id)}
          >
            Back to the replies
          </button>
        )
      ) : (
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0">Goes to</span>
          {fixed ? (
            <span className="font-semibold text-foreground">{place}</span>
          ) : (
            <GoToMenu
              jump={{ kind: "change", jumpId: line.id }}
              trigger={
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto min-h-7 shrink py-0.5 text-left whitespace-normal"
                >
                  {place}
                  <ChevronsUpDown className="text-muted-foreground" />
                </Button>
              }
            />
          )}
        </span>
      )}
      <Conditions line={line} />
      <Results line={line} />
    </QuietRow>
  );
}

/** A CHECK: what is rolled, and what the roll has to reach. */
export function CheckLine({ line }: { line: ConversationLine }) {
  const { editor, readOnly, selectedId, select, add, focusRequest, pick } =
    useConversation();
  const typed = useTypedText(editor, line.id);
  const skill = useRef<HTMLInputElement>(null);
  const reach = useRef<HTMLInputElement>(null);
  const selected = selectedId === line.id;

  useEffect(() => {
    if (selected && focusRequest > 0) skill.current?.focus();
  }, [selected, focusRequest]);

  const goOn = () => {
    editor.leave();
    const { tree } = editor.getSnapshot();
    const place = { parentId: line.id, outcome: "PASS" } as const;
    const [follower] = followersAt(tree, place);
    if (follower) select(follower.id, { focus: true });
    else add("LINE", place);
  };
  const field = {
    onBlur: editor.flush,
    onFocus: () => {
      if (!selected) select(line.id);
    },
  };
  return (
    <QuietRow line={line} icon={Dices}>
      {readOnly || pick ? (
        <span>
          Roll{" "}
          <span className="font-semibold text-foreground">
            {[line.text || "a check", line.difficulty]
              .filter(Boolean)
              .join(" ")}
          </span>
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="shrink-0">Roll</span>
          <Input
            ref={skill}
            aria-label="What they roll"
            placeholder="Charisma"
            value={typed?.text ?? line.text}
            onChange={(event) =>
              editor.type(line.id, { text: event.target.value })
            }
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing)
                return;
              event.preventDefault();
              reach.current?.focus();
            }}
            className="h-7 w-36 min-w-0 shrink px-2 font-medium text-foreground"
            {...field}
          />
          <Input
            ref={reach}
            aria-label="What it has to reach"
            placeholder="13"
            maxLength={CONVERSATION_TEXT_LIMITS.difficulty}
            value={typed?.difficulty ?? line.difficulty ?? ""}
            onChange={(event) =>
              editor.type(line.id, { difficulty: event.target.value })
            }
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing)
                return;
              event.preventDefault();
              goOn();
            }}
            className="h-7 w-16 min-w-10 shrink px-2 font-medium text-foreground"
            {...field}
          />
        </span>
      )}
      <Conditions line={line} />
      <Results line={line} />
    </QuietRow>
  );
}

/** Names the way a check goes. */
export function OutcomeLabel({ outcome }: { outcome: CheckOutcome }) {
  const passed = outcome === "PASS";
  const Icon = passed ? Check : X;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-[13px] font-semibold",
        passed
          ? "text-emerald-700 dark:text-emerald-400"
          : "text-red-700 dark:text-red-400",
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {passed ? "Pass" : "Fail"}
    </span>
  );
}

/** The line itself, whatever its kind; a REPLY has more around it. */
export function LineRow({ line }: { line: ConversationLine }) {
  switch (line.kind) {
    case "LINE":
      return <SpokenLine line={line} />;
    case "REPLY":
      return <ReplyRow line={line} />;
    case "CHECK":
      return <CheckLine line={line} />;
    case "ENDING":
      return <EndingLine line={line} />;
    case "JUMP":
      return <JumpLine line={line} />;
    case "SECTION":
      return null;
  }
}
