"use client";

import {
  ArrowDown,
  ArrowUp,
  CornerDownRight,
  Dices,
  Flag,
  MessageSquarePlus,
  MoreHorizontal,
  MoveRight,
  PanelTop,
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
import {
  besideLine,
  holdsAlternatives,
  kindsAllowedAt,
  moveUnderChange,
} from "@/lib/quests/conversations-tree";
import { useConversation } from "./editor-context";

/** What can be added after a line, as its menu names it. */
const ADDITIONS: Record<
  Exclude<ConversationLineKind, "SECTION">,
  { label: string; icon: LucideIcon }
> = {
  REPLY: { label: "Add a reply", icon: Reply },
  LINE: { label: "Add a line after it", icon: MessageSquarePlus },
  CHECK: { label: "Roll a check after it", icon: Dices },
  ENDING: { label: "End with an outcome", icon: Flag },
  JUMP: { label: "Go to another line", icon: CornerDownRight },
};

/** Offers to move a reply, once the menu is open, if it can answer another line. */
function MoveReplyItem({ line }: { line: ConversationLine }) {
  const { snapshot, startPick } = useConversation();
  const { tree } = snapshot;
  const canMove = snapshot.lines.some(
    (other) => moveUnderChange(tree, line.id, other.id) !== null,
  );
  if (!canMove) return null;
  return (
    <DropdownMenuItem
      onClick={() => startPick({ kind: "move", replyId: line.id })}
    >
      <MoveRight />
      Move to another line
    </DropdownMenuItem>
  );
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
  const {
    snapshot,
    add,
    addCheck,
    makeSection,
    move,
    requestDelete,
    startPick,
  } = useConversation();
  const { tree } = snapshot;
  const beside = besideLine(tree, line);
  const place = beside.indexOf(line);
  const isNew = snapshot.newLineId === line.id;
  const after = { parentId: line.id };
  // A section holds alternative lines, and has a menu of its own.
  const additions = (isNew ? [] : kindsAllowedAt(tree, after)).filter(
    (kind) => kind !== "SECTION",
  );
  const addAfter = (kind: (typeof additions)[number]) => {
    if (kind === "JUMP") startPick({ kind: "new", place: after });
    else if (kind === "CHECK") addCheck(after);
    else add(kind, after);
  };
  const canBeSection =
    !isNew && line.kind === "LINE" && !holdsAlternatives(tree, line.parentId);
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
            <DropdownMenuItem key={kind} onClick={() => addAfter(kind)}>
              <Icon />
              {text}
            </DropdownMenuItem>
          );
        })}
        {line.kind === "JUMP" && (
          <DropdownMenuItem
            onClick={() => startPick({ kind: "change", jumpId: line.id })}
          >
            <CornerDownRight />
            Choose another line
          </DropdownMenuItem>
        )}
        {canBeSection && (
          <DropdownMenuItem onClick={() => makeSection(line.id)}>
            <PanelTop />
            Make a section from here
          </DropdownMenuItem>
        )}
        {!isNew && line.kind === "REPLY" && <MoveReplyItem line={line} />}
        {!isNew && beside.length > 1 && (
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
              disabled={place === beside.length - 1}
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
