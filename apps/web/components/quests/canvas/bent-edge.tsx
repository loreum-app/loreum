"use client";

import {
  createContext,
  memo,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  EdgeLabelRenderer,
  useReactFlow,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import type { QuestPoint } from "@loreum/types";
import {
  bentLine,
  leadsBack,
  nearestOnLine,
  wayRound,
  type Box,
} from "@/lib/quests/bent-line";
import type { PathRow } from "@/lib/quests/flow";
import { ARROW, ArrowLine } from "./path-edge";

export type BentEdgeType = Edge<
  {
    row: PathRow;
    open: boolean;
    readOnly: boolean;
    /** The cards a line that goes back has to go round. */
    cards: readonly Box[];
    /** Names the line for screen readers. */
    label: string;
  },
  "path"
>;

export const LineActions = createContext<{
  bend: (row: PathRow, points: QuestPoint[]) => void;
  /** Unselects the line, so another Delete can't disconnect it. */
  unselect: () => void;
}>({ bend: () => undefined, unselect: () => undefined });

/** How far an arrow key moves a point, as it does a card. */
const STEP = 5;
const LONG_STEP = 20;

/** How far a pointer may slip, in screen pixels, before a press is a drag. */
const SLIP = 2;

const ARROW_KEYS: Record<string, QuestPoint | undefined> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
};

/** A point that is being moved, and where it is until that is saved. */
interface Held {
  index: number;
  point: QuestPoint;
}

/**
 * A path's line, which an author can bend: a double click adds a point, and a
 * double click on the point removes it.
 */
export const BentEdge = memo(function BentEdge({
  data,
  selected,
  sourceX,
  sourceY,
  targetX,
  targetY,
}: EdgeProps<BentEdgeType>) {
  const { row, open, readOnly, cards, label } = data!;
  const { bend, unselect } = useContext(LineActions);
  const { screenToFlowPosition } = useReactFlow();
  const [held, setHeld] = useState<Held | null>(null);
  const [near, setNear] = useState(false);
  const drag = useRef<{ from: QuestPoint; origin: QuestPoint } | null>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const focusNext = useRef<number | null>(null);

  // A point that is moving shows there; the others may change meanwhile.
  const points = held
    ? row.points.map((point, i) => (i === held.index ? held.point : point))
    : row.points;
  useEffect(() => {
    if (focusNext.current === null) return;
    buttons.current[focusNext.current]?.focus();
    focusNext.current = null;
  }, [row.points]);

  const source = { x: sourceX, y: sourceY };
  const target = { x: targetX - ARROW + 1, y: targetY };
  const line = bentLine(
    source,
    target,
    points.length === 0 && leadsBack(source, target)
      ? [wayRound(source, target, cards)]
      : points,
  );
  const flowPoint = ({
    clientX,
    clientY,
  }: {
    clientX: number;
    clientY: number;
  }) => screenToFlowPosition({ x: clientX, y: clientY });

  const saveHeld = () => {
    if (held) bend(row, points);
    setHeld(null);
  };
  const remove = (index: number) => {
    setHeld(null);
    bend(
      row,
      row.points.filter((_, i) => i !== index),
    );
  };

  const startDrag = (index: number, event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      from: { x: event.clientX, y: event.clientY },
      origin: row.points[index]!,
    };
  };
  const moveDrag = (index: number, event: PointerEvent) => {
    if (!drag.current) return;
    const { from, origin } = drag.current;
    if (
      !held &&
      Math.hypot(event.clientX - from.x, event.clientY - from.y) <= SLIP
    ) {
      return;
    }
    const start = screenToFlowPosition(from);
    const now = flowPoint(event);
    setHeld({
      index,
      point: { x: origin.x + now.x - start.x, y: origin.y + now.y - start.y },
    });
  };
  const handleKeyDown = (index: number, event: KeyboardEvent) => {
    const step = ARROW_KEYS[event.key];
    if (event.key === "Escape" && drag.current) {
      drag.current = null;
      setHeld(null);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      drag.current = null;
      if (row.points.length > 1) focusNext.current = Math.max(0, index - 1);
      unselect();
      remove(index);
    } else if (step && !drag.current) {
      const by = event.shiftKey ? LONG_STEP : STEP;
      const { x, y } = points[index]!;
      setHeld({ index, point: { x: x + step.x * by, y: y + step.y * by } });
    } else {
      return;
    }
    // These keys also move or delete what is selected on the flowchart.
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <g
      onMouseEnter={() => setNear(true)}
      onMouseLeave={() => setNear(false)}
      onDoubleClick={(event) => {
        if (readOnly) return;
        const { index, point } = nearestOnLine(line, flowPoint(event));
        // Without its own points, a line that goes back has one leg too many.
        const at = Math.min(index, row.points.length);
        focusNext.current = at;
        bend(row, [...row.points.slice(0, at), point, ...row.points.slice(at)]);
      }}
    >
      <ArrowLine
        path={line.path}
        x={targetX}
        y={targetY}
        highlighted={selected || open}
      />
      {!readOnly && points.length > 0 && (
        <EdgeLabelRenderer>
          {points.map(({ x, y }, index) => (
            <button
              key={index}
              ref={(button) => {
                buttons.current[index] = button;
              }}
              type="button"
              aria-label={`Point ${index + 1} of ${points.length}. ${label}`}
              className="quest-line-point nodrag nopan"
              data-shown={selected || open || near || held !== null}
              style={{
                transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
              }}
              onPointerDown={(event) => startDrag(index, event)}
              onPointerMove={(event) => moveDrag(index, event)}
              onPointerUp={() => {
                if (!drag.current) return;
                drag.current = null;
                saveHeld();
              }}
              onPointerCancel={() => {
                drag.current = null;
                setHeld(null);
              }}
              onKeyDown={(event) => handleKeyDown(index, event)}
              onKeyUp={(event) => {
                if (ARROW_KEYS[event.key] && !drag.current) saveHeld();
              }}
              onBlur={() => {
                if (!drag.current) saveHeld();
              }}
              // A click on the line under it selects the line.
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => {
                event.stopPropagation();
                remove(index);
              }}
            />
          ))}
        </EdgeLabelRenderer>
      )}
    </g>
  );
});
