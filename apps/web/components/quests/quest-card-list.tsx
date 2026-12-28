"use client";

import { ChevronRight, Lock } from "lucide-react";
import { factPhrase } from "@loreum/references";
import type { Quest, QuestNode, StoryCondition } from "@loreum/types";
import { cardKind } from "@/components/quests/icons";
import {
  cardTitle,
  pathLabel,
  pathRows,
  type PathKey,
  type PathRow,
} from "@/lib/quests/flow";
import { readingOrder } from "@/lib/quests/layout";
import { cn } from "@/lib/utils";

const rowClass =
  "flex w-full items-center justify-between gap-4 px-3.5 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** The conditions of a path on one line, with a lock. */
export function PathConditions({
  conditions,
}: {
  conditions: readonly StoryCondition[];
}) {
  if (conditions.length === 0) return null;
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
      <Lock aria-hidden className="size-[11px] shrink-0" />
      <span className="sr-only">Only if </span>
      <span className="truncate">{conditions.map(factPhrase).join(", ")}</span>
    </span>
  );
}

function CardItem({
  quest,
  node,
  selected,
  onOpenCard,
  onOpenPath,
}: {
  quest: Quest;
  node: QuestNode;
  selected: boolean;
  onOpenCard: (id: string) => void;
  onOpenPath: (path: PathKey) => void;
}) {
  const { icon: Icon, label } = cardKind(node.kind);
  const target = (row: PathRow) =>
    quest.nodes.find((other) => other.id === row.toNodeId);
  return (
    <li
      className={cn(
        "divide-y overflow-hidden rounded-xl border bg-card",
        selected && "border-primary",
      )}
    >
      <button
        type="button"
        onClick={() => onOpenCard(node.id)}
        className={cn(rowClass, "py-3")}
      >
        <span className="min-w-0 space-y-1">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Icon aria-hidden className="size-[13px]" />
            {label}
          </span>
          <span className="block font-display text-[15px] font-semibold tracking-[-0.01em] break-words">
            {cardTitle(node)}
          </span>
        </span>
      </button>
      {pathRows(quest, node.id).map((row) => {
        const to = target(row);
        return (
          <button
            key={row.key}
            type="button"
            onClick={() => onOpenPath(row)}
            className={cn(rowClass, "min-h-11 py-1.5 text-sm")}
          >
            <span className="min-w-0">
              <span className="block break-words">{pathLabel(row)}</span>
              <PathConditions conditions={row.conditions} />
            </span>
            <span
              className={cn(
                "flex max-w-[55%] shrink-0 items-center gap-2 text-[13px]",
                to ? "text-muted-foreground" : "text-signal-text",
              )}
            >
              <span className="sr-only">leads to </span>
              <span className="truncate">
                {to ? cardTitle(to) : "Nowhere yet"}
              </span>
              <ChevronRight aria-hidden className="size-3.5" />
            </span>
          </button>
        );
      })}
    </li>
  );
}

/**
 * The flowchart as a list, from the start of the quest to its endings. It
 * reaches everything the canvas does, on a phone or without a pointer.
 */
export function QuestCardList({
  quest,
  selectedIds,
  onOpenCard,
  onOpenPath,
}: {
  quest: Quest;
  selectedIds: string[];
  onOpenCard: (id: string) => void;
  onOpenPath: (path: PathKey) => void;
}) {
  return (
    <ol aria-label="Cards" className="space-y-2.5">
      {readingOrder(quest).map((node) => (
        <CardItem
          key={node.id}
          quest={quest}
          node={node}
          selected={selectedIds.includes(node.id)}
          onOpenCard={onOpenCard}
          onOpenPath={onOpenPath}
        />
      ))}
    </ol>
  );
}
