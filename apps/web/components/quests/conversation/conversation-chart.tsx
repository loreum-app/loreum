"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Plus } from "lucide-react";
import type { CheckOutcome, ConversationLine } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { followersAt, type LinePlace } from "@/lib/quests/conversations-tree";
import { useConversation } from "./editor-context";
import { LineRow, OutcomeLabel } from "./line-rows";
import { MoveLines } from "./move-lines";
import { NextSteps } from "./next-steps";
import { Sections } from "./sections";
import "./conversation-chart.css";

/** The smallest a wide conversation is drawn before the author zooms. */
const SMALLEST_FIT = 0.6;

/** The whole conversation as a flowchart, from the top down. */
export function ConversationChart({
  zoom,
  onFit,
}: {
  zoom: number;
  /** Told how far to zoom so that every section fits, when it opens. */
  onFit: (zoom: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const charts = [
      ...ref.current!.querySelectorAll<HTMLElement>("[data-chart]"),
    ];
    const fits = charts.map((chart) => {
      const drawn = chart.firstElementChild as HTMLElement;
      const width = drawn.getBoundingClientRect().width / zoom;
      return width > 0 ? chart.clientWidth / width : 1;
    });
    onFit(Math.max(SMALLEST_FIT, Math.min(1, ...fits)));
    // Once it is drawn at that size, a chart that is still too wide opens on
    // its middle, where it starts.
    const frame = requestAnimationFrame(() => {
      for (const chart of charts) {
        chart.scrollLeft = (chart.scrollWidth - chart.clientWidth) / 2;
      }
    });
    return () => cancelAnimationFrame(frame);
    // Only when it opens: later the author has scrolled and zoomed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={ref} className="px-3 py-5 pb-24 md:px-7">
      <MoveLines>
        <Sections>
          {(lines, label) => (
            <div data-chart className="overflow-x-auto pb-3">
              <ol
                aria-label={label}
                className="conversation-chart"
                style={{ zoom }}
              >
                {lines.map((line) => (
                  <Branch key={line.id} line={line} />
                ))}
              </ol>
            </div>
          )}
        </Sections>
      </MoveLines>
    </div>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <div className="w-[260px]">{children}</div>;
}

/** A line, with a branch below it for each line that follows. */
function Branch({
  line,
  outcome,
}: {
  line: ConversationLine;
  outcome?: CheckOutcome;
}) {
  const { snapshot, readOnly, add, pick } = useConversation();
  const place = { parentId: line.id };
  const followers = followersAt(snapshot.tree, place);
  const offersReplies = followers[0]?.kind === "REPLY";
  return (
    <li>
      {outcome && <Outcome outcome={outcome} />}
      <Card>
        <LineRow line={line} />
        {line.kind === "LINE" && followers.length === 0 && (
          <div className="px-3 pt-1">
            <NextSteps place={place} />
          </div>
        )}
        {offersReplies &&
          !readOnly &&
          !pick &&
          snapshot.newLineId !== line.id && (
            <Button
              size="sm"
              variant="ghost"
              className="mt-1 text-muted-foreground"
              onClick={() => add("REPLY", place)}
            >
              <Plus />
              Add reply
            </Button>
          )}
      </Card>
      {line.kind === "CHECK" ? (
        <ol aria-label="How the check goes">
          <Next place={{ ...place, outcome: "PASS" }} />
          <Next place={{ ...place, outcome: "FAIL" }} />
        </ol>
      ) : followers.length > 0 ? (
        <ol aria-label={offersReplies ? "Replies" : "What follows"}>
          {followers.map((follower) => (
            <Branch key={follower.id} line={follower} />
          ))}
        </ol>
      ) : (
        line.kind === "REPLY" && (
          <ol aria-label="What follows">
            <Next place={place} />
          </ol>
        )
      )}
    </li>
  );
}

/** The one line that follows a place, or what could follow it. */
function Next({ place }: { place: LinePlace }) {
  const { snapshot, pick } = useConversation();
  const [line] = followersAt(snapshot.tree, place);
  if (line) return <Branch line={line} outcome={place.outcome} />;
  // A new reply without text has nothing below it yet.
  if (pick || snapshot.newLineId === place.parentId) {
    return place.outcome ? (
      <li>
        <Outcome outcome={place.outcome} />
      </li>
    ) : null;
  }
  return (
    <li>
      {place.outcome && <Outcome outcome={place.outcome} />}
      <Card>
        <NextSteps place={place} />
      </Card>
    </li>
  );
}

function Outcome({ outcome }: { outcome: CheckOutcome }) {
  return (
    <span className="relative z-1 -mt-1 mb-1 bg-background px-2">
      <OutcomeLabel outcome={outcome} />
    </span>
  );
}
