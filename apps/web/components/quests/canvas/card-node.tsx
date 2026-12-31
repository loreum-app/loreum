"use client";

import { createContext, memo, useContext, useEffect, useRef } from "react";
import {
  Handle,
  Position,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { MapPin, MoreHorizontal, Plus, Users } from "lucide-react";
import type { QuestNode, QuestNodeKind } from "@loreum/types";
import {
  AddCardMenu,
  type ScreenPoint,
} from "@/components/quests/add-card-menu";
import { hasCardMenu } from "@/components/quests/canvas/card-menu";
import { cardKind } from "@/components/quests/icons";
import { People } from "@/components/quests/person-avatar";
import { PathConditions } from "@/components/quests/quest-card-list";
import { QuestChip } from "@/components/quests/quest-rows";
import { referenceWords } from "@/lib/article-outline";
import {
  CARD_WIDTH,
  cardTitle,
  onlyPath,
  pathLabel,
  type PathKey,
  type PathRow,
} from "@/lib/quests/flow";
import { cn } from "@/lib/utils";

/** How far below a card's top its own connection points are. */
export const TITLE_LINE = 38;

export type CardNodeType = Node<
  {
    node: QuestNode;
    rows: PathRow[];
    /** Whether the panel shows this card. */
    active: boolean;
    openKey: string | null;
    readOnly: boolean;
  },
  "card"
>;

export const CardActions = createContext<{
  openPath: (path: PathKey) => void;
  addNext: (kind: QuestNodeKind, from: PathRow) => void;
  addOutcome: (nodeId: string) => void;
  openMenu: (nodeId: string, point: ScreenPoint) => void;
}>({
  openPath: () => undefined,
  addNext: () => undefined,
  addOutcome: () => undefined,
  openMenu: () => undefined,
});

function PathStart({
  row,
  open,
  readOnly,
  top,
}: {
  row: PathRow;
  open: boolean;
  readOnly: boolean;
  top?: number;
}) {
  return (
    <Handle
      type="source"
      id={row.key}
      position={Position.Right}
      isConnectable={!readOnly}
      className="quest-path-start"
      data-tone={row.toNodeId === null ? "nowhere" : open ? "open" : undefined}
      style={top === undefined ? undefined : { top }}
    />
  );
}

const addButtonClass =
  "nodrag nopan -my-1 inline-flex shrink-0 items-center gap-1 rounded px-1 py-1 text-xs text-signal-text hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";

/** Adds the card a path leads to. Shown on paths that lead nowhere yet. */
function NextButton({ row }: { row: PathRow }) {
  const { addNext } = useContext(CardActions);
  return (
    <AddCardMenu
      trigger={
        <button
          type="button"
          aria-label={
            row.label ? `Next after "${pathLabel(row)}"` : "Next card"
          }
          // Keeps the row, which opens the path's fields, from taking it.
          onClick={(event) => event.stopPropagation()}
          className={addButtonClass}
        >
          <Plus aria-hidden className="size-3" />
          Next
        </button>
      }
      onAdd={(kind) => addNext(kind, row)}
    />
  );
}

/** Opens the menu a right click opens, for touch and for finding it. */
function MenuButton({ node, active }: { node: QuestNode; active: boolean }) {
  const { openMenu } = useContext(CardActions);
  return (
    <button
      type="button"
      aria-label={`Actions for ${cardTitle(node)}`}
      aria-haspopup="menu"
      onClick={(event) => {
        event.stopPropagation();
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        openMenu(node.id, { x: left, y: bottom });
      }}
      className={cn(
        "nodrag nopan -my-1 -mr-1.5 inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring",
        !active && "opacity-0 group-hover/card:opacity-100",
      )}
    >
      <MoreHorizontal aria-hidden className="size-3.5" />
    </button>
  );
}

export const CardNode = memo(function CardNode({
  id,
  data,
}: NodeProps<CardNodeType>) {
  const { node, rows, active, openKey, readOnly } = data;
  const { openPath, addOutcome } = useContext(CardActions);
  const { icon: Icon, label } = cardKind(node.kind);
  const ending = node.kind === "ENDING";
  const next = onlyPath(rows);

  // The library measures connection points when a card first shows, so it is
  // told when a row is added, moved, or changes height after that. Telling it
  // on the first render would fit the view before every card is measured.
  const updateNodeInternals = useUpdateNodeInternals();
  const points = rows
    .map((row) => `${row.key}:${row.conditions.length > 0}`)
    .join(" ");
  const measured = useRef(points);
  useEffect(() => {
    if (measured.current === points) return;
    measured.current = points;
    updateNodeInternals(id);
  }, [id, points, updateNodeInternals]);

  return (
    <div
      style={{ width: CARD_WIDTH, boxShadow: active ? "var(--glow)" : "none" }}
      className={cn(
        "group/card relative border text-left text-card-foreground",
        ending
          ? "min-h-[106px] rounded-[22px] border-input bg-secondary"
          : "rounded-[11px] bg-card",
        active && "border-signal ring-1 ring-signal",
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        isConnectableStart={false}
        className="quest-path-end"
        style={{ top: TITLE_LINE }}
      />
      <div className="flex flex-col gap-1 px-3.5 py-[11px]">
        <div
          className={cn(
            "flex items-center gap-1.5 text-xs leading-4",
            active ? "text-signal-text" : "text-muted-foreground",
          )}
        >
          <Icon aria-hidden className="size-[13px]" />
          {label}
          <span className="ml-auto flex items-center gap-1">
            {next?.toNodeId === null && !readOnly && <NextButton row={next} />}
            {hasCardMenu(node, readOnly) && (
              <MenuButton node={node} active={active} />
            )}
          </span>
        </div>
        <p className="line-clamp-2 font-display text-[14.5px] leading-5 font-semibold tracking-[-0.01em] break-words">
          {cardTitle(node)}
        </p>
        {node.description && (
          <p className="line-clamp-2 text-[12.5px] leading-[17px] break-words text-muted-foreground">
            {referenceWords(node.description)}
          </p>
        )}
        {node.conversation && node.conversation.speakers.length > 0 && (
          <div className="mt-1 text-[13px] text-muted-foreground">
            <People people={node.conversation.speakers} />
          </div>
        )}
        {node.kind === "STEP" &&
          (node.location || node.characters.length > 0) && (
            <div className="mt-2 flex gap-1.5">
              {node.location && (
                <QuestChip className="min-w-0 shrink">
                  <MapPin aria-hidden className="shrink-0" />
                  <span className="truncate">{node.location.name}</span>
                </QuestChip>
              )}
              {node.characters.length > 0 && (
                <QuestChip>
                  <Users aria-hidden />
                  {node.characters.length}
                  <span className="sr-only"> characters</span>
                </QuestChip>
              )}
            </div>
          )}
      </div>
      {next && (
        <PathStart
          row={next}
          open={openKey === next.key}
          readOnly={readOnly}
          top={TITLE_LINE}
        />
      )}
      {!next &&
        rows.map((row) => (
          <div
            key={row.key}
            onClick={(event) => {
              // With a modifier the click adds the card to the selection.
              if (event.shiftKey || event.ctrlKey || event.metaKey) return;
              openPath(row);
            }}
            className="relative flex min-h-9 flex-col justify-center border-t px-3.5 py-1.5 text-[13px] leading-[17px]"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">{pathLabel(row)}</span>
              {row.toNodeId === null && !readOnly && <NextButton row={row} />}
            </span>
            <PathConditions conditions={row.conditions} />
            <PathStart
              row={row}
              open={openKey === row.key}
              readOnly={readOnly}
            />
          </div>
        ))}
      {node.conversation && !readOnly && (
        <div className="flex min-h-9 items-center border-t px-2.5">
          <button
            type="button"
            aria-label="Add outcome"
            onClick={(event) => {
              event.stopPropagation();
              addOutcome(node.id);
            }}
            className={addButtonClass}
          >
            <Plus aria-hidden className="size-3" />
            Outcome
          </button>
        </div>
      )}
    </div>
  );
});
