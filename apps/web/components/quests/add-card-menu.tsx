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
        <CardKindItems onAdd={onAdd} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A point on the screen, as pointer events give it. */
export interface ScreenPoint {
  x: number;
  y: number;
}

/** Places a menu at a point instead of beside a trigger. */
export const anchorAt = (point: ScreenPoint) => ({
  getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0),
});

/** The same menu, opened at a point on the screen. Closed without a point. */
export function AddCardMenuAt({
  point,
  onAdd,
  onClose,
}: {
  point: ScreenPoint | null;
  onAdd: (kind: QuestNodeKind) => void;
  onClose: () => void;
}) {
  return (
    <DropdownMenu
      open={point !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <DropdownMenuContent
        aria-label="Add a card"
        anchor={anchorAt(point ?? { x: 0, y: 0 })}
        className="w-44"
      >
        <CardKindItems onAdd={onAdd} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The kinds of card, as items of a menu. */
export function CardKindItems({
  onAdd,
}: {
  onAdd: (kind: QuestNodeKind) => void;
}) {
  return CARD_KINDS.map(({ kind, label, icon: Icon }) => (
    <DropdownMenuItem key={kind} onClick={() => onAdd(kind)}>
      <Icon />
      {label}
    </DropdownMenuItem>
  ));
}
