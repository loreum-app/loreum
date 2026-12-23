"use client";

import type { ReactElement } from "react";
import type { QuestNodeKind } from "@loreum/types";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { CARD_KINDS } from "@/components/quests/icons";

/** A button that opens a menu of the kinds of card to add. */
export function AddCardMenu({
  trigger,
  onAdd,
}: {
  trigger: ReactElement;
  onAdd: (kind: QuestNodeKind) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="end" className="w-44">
        {CARD_KINDS.map(({ kind, label, icon: Icon }) => (
          <DropdownMenuItem key={kind} onClick={() => onAdd(kind)}>
            <Icon />
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
