"use client";

import {
  ArrowDown,
  ArrowUp,
  CornerUpLeft,
  Flag,
  MessageSquarePlus,
  MoreHorizontal,
  Reply,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { ConversationLine, ConversationLineKind } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { childrenOf, kindsAllowedAfter } from "@/lib/quests/conversations-tree";
import { useConversation } from "./editor-context";

/** What can be added after a line, as its menu and buttons name it. */
export const ADDITIONS: Record<
  ConversationLineKind,
  { label: string; icon: LucideIcon }
> = {
  REPLY: { label: "Add a reply", icon: Reply },
  LINE: { label: "Add a line after it", icon: MessageSquarePlus },
  ENDING: { label: "End here", icon: Flag },
  JUMP: { label: "Go to another line", icon: CornerUpLeft },
};

/** Adds a line of any kind after another; a jump first asks where to. */
export function useAddAfter() {
  const { add, startPick } = useConversation();
  return (kind: ConversationLineKind, parentId: string | null) => {
    const place = { parentId };
    if (kind === "JUMP") startPick({ kind: "new", place });
    else add(kind, place);
  };
}

/** Everything that can be done to a line, for the mouse, touch, and keyboard. */
export function LineMenu({
  line,
  label,
  className,
  tabIndex,
}: {
  line: ConversationLine;
  label: string;
  className?: string;
  tabIndex?: number;
}) {
  const { snapshot, move, requestDelete, startPick } = useConversation();
  const addAfter = useAddAfter();
  const siblings = childrenOf(snapshot.tree, line.parentId);
  const place = siblings.findIndex((sibling) => sibling.id === line.id);
  const isNew = snapshot.newLineId === line.id;
  const additions = isNew ? [] : kindsAllowedAfter(snapshot.tree, line.id);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={label}
            tabIndex={tabIndex}
            className={className}
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {additions.map((kind) => {
          const { label: text, icon: Icon } = ADDITIONS[kind];
          return (
            <DropdownMenuItem
              key={kind}
              onClick={() => addAfter(kind, line.id)}
            >
              <Icon />
              {text}
            </DropdownMenuItem>
          );
        })}
        {line.kind === "JUMP" && (
          <DropdownMenuItem
            onClick={() => startPick({ kind: "change", jumpId: line.id })}
          >
            <CornerUpLeft />
            Choose another line
          </DropdownMenuItem>
        )}
        {!isNew && siblings.length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={place === 0}
              onClick={() => move(line.id, -1)}
            >
              <ArrowUp />
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={place === siblings.length - 1}
              onClick={() => move(line.id, 1)}
            >
              <ArrowDown />
              Move down
            </DropdownMenuItem>
          </>
        )}
        {(additions.length > 0 || line.kind === "JUMP") && (
          <DropdownMenuSeparator />
        )}
        <DropdownMenuItem
          variant="destructive"
          onClick={() => requestDelete(line.id)}
        >
          <Trash2 />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
