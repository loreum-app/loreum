"use client";

import {
  CornerDownRight,
  CornerUpLeft,
  Dices,
  Flag,
  MessageSquarePlus,
  Plus,
  type LucideIcon,
} from "lucide-react";
import type { ReactElement } from "react";
import { Button } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import {
  kindsAllowedAt,
  repliesAbove,
  sectionsOf,
  type LinePlace,
} from "@/lib/quests/conversations-tree";
import { useConversation, type JumpPick } from "./editor-context";

/** Chooses where a jump goes: a section, a new one, or any line. */
export function GoToMenu({
  jump,
  trigger,
}: {
  jump: JumpPick;
  trigger: ReactElement;
}) {
  const { snapshot, goTo, startPick } = useConversation();
  const { sections } = sectionsOf(snapshot.tree);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="start" className="w-60">
        {sections.map((section) => (
          <DropdownMenuItem
            key={section.id}
            onClick={() => goTo(jump, { lineId: section.id })}
          >
            {section.text || "Unnamed section"}
          </DropdownMenuItem>
        ))}
        {sections.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onClick={() => goTo(jump, "new-section")}>
          <Plus />
          New section
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => startPick(jump)}>
          <CornerDownRight />
          Choose a line
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * What can come next where nothing follows yet. After a reply or a check the
 * author has to choose; after a line, play goes back to the replies.
 */
export function NextSteps({ place }: { place: LinePlace }) {
  const { snapshot, readOnly, pick, add, addCheck, goBackAt } =
    useConversation();
  const { tree, newLineId } = snapshot;
  if (pick || place.parentId === null) return null;
  // A new line without text can't be followed yet.
  if (newLineId === place.parentId) return null;
  const parent = tree.byId.get(place.parentId);
  const above = repliesAbove(tree, place.parentId);
  const afterLine = parent?.kind === "LINE";
  const goesBack = afterLine && above !== null && (
    <p className="flex items-center gap-1.5 py-1 text-sm text-muted-foreground">
      <CornerUpLeft aria-hidden className="size-3.5 shrink-0" />
      Then back to the replies
    </p>
  );
  if (readOnly) {
    return (
      goesBack || (
        <p className="py-1 text-sm text-muted-foreground">
          Nothing follows this yet.
        </p>
      )
    );
  }

  const allowed = kindsAllowedAt(tree, place);
  const step = (label: string, Icon: LucideIcon, onClick?: () => void) => (
    <Button
      key={label}
      size="sm"
      variant={afterLine ? "ghost" : "outline"}
      className={afterLine ? "text-muted-foreground" : undefined}
      onClick={onClick}
    >
      <Icon />
      {label}
    </Button>
  );
  const buttons = (
    <>
      {allowed.includes("REPLY") &&
        step("Add reply", Plus, () => add("REPLY", place))}
      {step(afterLine ? "Add a line" : "They answer", MessageSquarePlus, () =>
        add("LINE", place),
      )}
      {step("Roll a check", Dices, () => addCheck(place))}
      <GoToMenu
        jump={{ kind: "new", place }}
        trigger={step("Go to a section", CornerDownRight)}
      />
      {!afterLine &&
        above &&
        step("Back to the replies", CornerUpLeft, () => goBackAt(place))}
      {step(afterLine ? "End here" : "End the conversation", Flag, () =>
        add("ENDING", place),
      )}
    </>
  );
  if (afterLine) {
    return (
      <div>
        {goesBack}
        <div className="-ml-2 flex flex-wrap items-center gap-x-1">
          {buttons}
        </div>
      </div>
    );
  }
  return (
    <div
      role="group"
      aria-label="What happens next?"
      className="flex flex-wrap items-center gap-1.5 rounded-xl border border-dashed border-signal/60 px-3 py-2"
    >
      <span className="mr-1 text-sm font-medium">What happens next?</span>
      {buttons}
    </div>
  );
}
