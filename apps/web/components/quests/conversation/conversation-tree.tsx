"use client";

import { useMemo } from "react";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import type { ConversationLine } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  branchOf,
  followersAt,
  type LinePlace,
} from "@/lib/quests/conversations-tree";
import { cn } from "@/lib/utils";
import { useConversation } from "./editor-context";
import { LineRow, OutcomeLabel, ReplyRow } from "./line-rows";
import { MoveLines } from "./move-lines";
import { NextSteps } from "./next-steps";
import { Sections } from "./sections";

/** The whole conversation as an outline, read from top to bottom. */
export function ConversationTree() {
  return (
    <MoveLines>
      <Sections>
        {(lines, label) => (
          <ol aria-label={label} className="space-y-3.5">
            {lines.map((line) => (
              <li key={line.id}>
                <LineAndAfter line={line} depth={0} />
              </li>
            ))}
          </ol>
        )}
      </Sections>
    </MoveLines>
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
  depth,
}: {
  line: ConversationLine;
  depth: number;
}) {
  return (
    <>
      <LineRow line={line} />
      {line.kind === "LINE" && (
        <Following place={{ parentId: line.id }} depth={depth} />
      )}
      {line.kind === "CHECK" && (
        <div className="mt-2 ml-2 space-y-3 md:ml-4">
          {(["PASS", "FAIL"] as const).map((outcome) => (
            <div
              key={outcome}
              role="group"
              aria-label={outcome === "PASS" ? "Pass" : "Fail"}
              className={cn(
                "space-y-1.5 border-l-3 pl-2.5 md:pl-3.5",
                outcome === "PASS"
                  ? "border-emerald-600/60"
                  : "border-red-600/60",
              )}
            >
              <OutcomeLabel outcome={outcome} />
              <Following
                place={{ parentId: line.id, outcome }}
                depth={depth + 1}
              />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** What follows a line, a reply, or one way a check goes. */
function Following({ place, depth }: { place: LinePlace; depth: number }) {
  const { snapshot } = useConversation();
  const lines = followersAt(snapshot.tree, place);
  const [first] = lines;
  if (!first) {
    const afterLine = snapshot.tree.byId.get(place.parentId!)?.kind === "LINE";
    return (
      <div className={cn(afterLine && "pl-2 md:pl-[58px]")}>
        <NextSteps place={place} />
      </div>
    );
  }
  if (first.kind === "REPLY") {
    return <Replies place={place} lines={lines} depth={depth} />;
  }
  // Lines after lines are not indented.
  return <LineAndAfter line={first} depth={depth} />;
}

function Replies({
  place,
  lines,
  depth,
}: {
  place: LinePlace;
  lines: readonly ConversationLine[];
  depth: number;
}) {
  const { snapshot, add, readOnly, pick } = useConversation();
  const { list } = indents(depth);
  return (
    <div className={cn("mt-3.5 space-y-3.5", list)}>
      <ol aria-label="Replies" className="space-y-3.5">
        {lines.map((line) => (
          <li key={line.id}>
            <ReplyAndAfter line={line} depth={depth} />
          </li>
        ))}
      </ol>
      {!readOnly && !pick && snapshot.newLineId !== place.parentId && (
        <Button
          variant={depth === 0 ? "outline" : "ghost"}
          size="sm"
          className={cn(depth > 0 && "text-muted-foreground")}
          onClick={() => add("REPLY", place)}
        >
          <Plus />
          Add reply
        </Button>
      )}
    </div>
  );
}

/** A REPLY and what it leads to, which can be collapsed. */
function ReplyAndAfter({
  line,
  depth,
}: {
  line: ConversationLine;
  depth: number;
}) {
  const { snapshot, collapsed, toggleCollapsed } = useConversation();
  const isCollapsed = collapsed.has(line.id);
  const under = useMemo(
    () => (isCollapsed ? branchOf(snapshot.tree, line.id).length - 1 : 0),
    [isCollapsed, snapshot.tree, line.id],
  );
  const { follow } = indents(depth);
  const Chevron = isCollapsed ? ChevronRight : ChevronDown;
  return (
    <div className="space-y-2">
      <ReplyRow
        line={line}
        before={
          <button
            type="button"
            aria-label={
              isCollapsed
                ? "Show what follows this reply"
                : "Collapse this reply"
            }
            aria-expanded={!isCollapsed}
            onClick={() => toggleCollapsed(line.id)}
            className="mt-2 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Chevron aria-hidden className="size-4" />
          </button>
        }
        after={
          under > 0 && (
            <button
              type="button"
              onClick={() => toggleCollapsed(line.id)}
              className="rounded-md text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              {under} {under === 1 ? "line" : "lines"} hidden
            </button>
          )
        }
      />
      {!isCollapsed && (
        <div className={cn("border-l", follow)}>
          <Following place={{ parentId: line.id }} depth={depth + 1} />
        </div>
      )}
    </div>
  );
}
