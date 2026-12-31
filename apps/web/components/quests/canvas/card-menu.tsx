"use client";

import { MessagesSquare, Plus, Trash2 } from "lucide-react";
import type { QuestNode, QuestNodeKind } from "@loreum/types";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@loreum/ui/dropdown-menu";
import {
  anchorAt,
  CardKindItems,
  type ScreenPoint,
} from "@/components/quests/add-card-menu";
import { cardTitle, onlyPath, type PathRow } from "@/lib/quests/flow";

/** Whether a card's menu has anything in it. */
export const hasCardMenu = (
  node: Pick<QuestNode, "conversation">,
  readOnly: boolean,
) => !readOnly || node.conversation !== null;

/** What can be done to the cards at a point on the screen. */
export function CardMenuAt({
  open,
  point,
  node,
  rows,
  count,
  readOnly,
  full,
  onClose,
  onOpenConversation,
  onAddNext,
  onAddOption,
  onAddOutcome,
  onDelete,
}: {
  open: boolean;
  point: ScreenPoint;
  /** The card it was opened on; none before the first time. */
  node: QuestNode | undefined;
  rows: readonly PathRow[];
  /** How many cards are selected, this one included. */
  count: number;
  readOnly: boolean;
  /** Whether the quest has no room for another card. */
  full: boolean;
  onClose: () => void;
  onOpenConversation: (slug: string) => void;
  onAddNext: (kind: QuestNodeKind, from: PathRow) => void;
  onAddOption: (nodeId: string) => void;
  onAddOutcome: (nodeId: string) => void;
  onDelete: () => void;
}) {
  const conversation = node?.conversation ?? null;
  // A reader can only open the card they point at, whatever is selected.
  const single = readOnly || count <= 1;
  const next = onlyPath(rows);
  const opens = single && conversation !== null;
  const adds =
    single &&
    !readOnly &&
    ((next?.toNodeId === null && !full) || node?.kind === "CHOICE");
  return (
    <DropdownMenu open={open} onOpenChange={(next) => !next && onClose()}>
      <DropdownMenuContent
        aria-label={
          single && node
            ? `Actions for ${cardTitle(node)}`
            : "Actions for these cards"
        }
        anchor={anchorAt(point)}
        className="w-52"
      >
        {opens && (
          <DropdownMenuItem
            onClick={() => onOpenConversation(conversation.slug)}
          >
            <MessagesSquare />
            Open conversation
          </DropdownMenuItem>
        )}
        {opens && !readOnly && (
          <DropdownMenuItem onClick={() => onAddOutcome(node!.id)}>
            <Plus />
            Add outcome
          </DropdownMenuItem>
        )}
        {adds && next && (
          // Listed here and not in a submenu: a menu without a trigger closes
          // as soon as a submenu of it opens.
          <DropdownMenuGroup>
            {opens && <DropdownMenuSeparator />}
            <DropdownMenuLabel>Add next card</DropdownMenuLabel>
            <CardKindItems onAdd={(kind) => onAddNext(kind, next)} />
          </DropdownMenuGroup>
        )}
        {adds && node?.kind === "CHOICE" && (
          <DropdownMenuItem onClick={() => onAddOption(node.id)}>
            <Plus />
            Add choice
          </DropdownMenuItem>
        )}
        {!readOnly && (
          <>
            {(opens || adds) && <DropdownMenuSeparator />}
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 />
              {single ? "Delete card" : `Delete ${count} cards`}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
