"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Collision,
  type CollisionDetection,
  type Modifier,
} from "@dnd-kit/core";
import type { ConversationLine } from "@loreum/types";
import type { DragHandleProps } from "@/components/storyboard/sortable";
import {
  besideLine,
  holdsAlternatives,
  moveBesideChange,
} from "@/lib/quests/conversations-tree";
import { useConversation } from "./editor-context";

/** How far from a row the pointer still drops beside it, in pixels. */
const REACH = 160;

/** Keeps the dragged line's label beside the pointer, not where its row was. */
const besidePointer: Modifier = ({
  activatorEvent,
  draggingNodeRect,
  transform,
}) => {
  if (!(activatorEvent instanceof PointerEvent) || !draggingNodeRect) {
    return transform;
  }
  return {
    ...transform,
    x: transform.x + activatorEvent.clientX - draggingNodeRect.left + 12,
    y: transform.y + activatorEvent.clientY - draggingNodeRect.top + 12,
  };
};

type Side = "before" | "after";
interface Spot {
  lineId: string;
  side: Side;
}

const Moving = createContext<{ lineId: string | null; spot: Spot | null }>({
  lineId: null,
  spot: null,
});

/** Where the dragged line would go, from the row nearest to the pointer. */
const spotIn = (collisions: readonly Collision[] | null): Spot | null => {
  const nearest = collisions?.[0];
  return nearest
    ? { lineId: String(nearest.id), side: nearest.data?.side as Side }
    : null;
};

/**
 * Lets replies be dragged beside any other reply, with everything that
 * follows them, and alternative lines among each other. A line shows where
 * the dragged one will go.
 */
export function MoveLines({ children }: { children: ReactNode }) {
  const { snapshot, view, moveBeside } = useConversation();
  const { tree } = snapshot;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );
  const [lineId, setLineId] = useState<string | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);

  const nearestRow: CollisionDetection = ({
    active,
    droppableRects,
    droppableContainers,
    pointerCoordinates: pointer,
  }) => {
    if (!pointer) return [];
    const kind = tree.byId.get(String(active.id))?.kind;
    const rows = droppableContainers.flatMap(({ id }) => {
      const rect = droppableRects.get(id);
      if (!rect || tree.byId.get(String(id))?.kind !== kind) return [];
      const distance = Math.hypot(
        Math.max(rect.left - pointer.x, 0, pointer.x - rect.right),
        Math.max(rect.top - pointer.y, 0, pointer.y - rect.bottom),
      );
      // Alternatives are above each other in both views.
      const across = view === "flowchart" && kind === "REPLY";
      const after = across
        ? pointer.x > rect.left + rect.width / 2
        : pointer.y > rect.top + rect.height / 2;
      return distance > REACH
        ? []
        : [{ id, data: { distance, side: after ? "after" : "before" } }];
    });
    return rows.sort((a, b) => a.data.distance - b.data.distance).slice(0, 1);
  };

  const stop = () => {
    setLineId(null);
    setSpot(null);
  };
  const shown = useMemo(
    () => ({
      lineId,
      // No line shows where dropping would change nothing.
      spot:
        lineId && spot && moveBesideChange(tree, lineId, spot.lineId, spot.side)
          ? spot
          : null,
    }),
    [lineId, spot, tree],
  );
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={nearestRow}
      onDragStart={({ active }) => setLineId(String(active.id))}
      onDragMove={({ collisions }) => {
        const next = spotIn(collisions);
        setSpot((current) =>
          current?.lineId === next?.lineId && current?.side === next?.side
            ? current
            : next,
        );
      }}
      onDragCancel={stop}
      onDragEnd={({ active, collisions }) => {
        const to = spotIn(collisions);
        stop();
        if (to) moveBeside(String(active.id), to.lineId, to.side);
      }}
    >
      <Moving.Provider value={shown}>{children}</Moving.Provider>
      <DragOverlay dropAnimation={null} modifiers={[besidePointer]}>
        {lineId && (
          <div className="w-fit max-w-60 truncate rounded-xl border border-signal bg-card px-3 py-1.5 text-sm font-medium shadow-lg">
            {tree.byId.get(lineId)?.text || "Empty reply"}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

/** What a row needs to be moved, and to show a line moved beside it. */
export function useMovable(line: ConversationLine): {
  rowRef: (element: HTMLElement | null) => void;
  /** Null when the line can't move. */
  handle: DragHandleProps | null;
  moving: boolean;
  dropSide: Side | null;
} {
  const { snapshot, readOnly, pick, move } = useConversation();
  const { tree, newLineId } = snapshot;
  const canMove =
    !readOnly &&
    !pick &&
    newLineId === null &&
    (line.kind === "REPLY" ||
      (holdsAlternatives(tree, line.parentId) &&
        besideLine(tree, line).length > 1));
  const drag = useDraggable({ id: line.id, disabled: !canMove });
  const drop = useDroppable({ id: line.id, disabled: !canMove });
  const { setNodeRef: setDragged } = drag;
  const { setNodeRef: setTarget } = drop;
  const rowRef = useCallback(
    (element: HTMLElement | null) => {
      setDragged(element);
      setTarget(element);
    },
    [setDragged, setTarget],
  );
  const { lineId, spot } = useContext(Moving);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
    const on = event.key === "ArrowDown" || event.key === "ArrowRight";
    if (!back && !on) return;
    event.preventDefault();
    const handle = event.currentTarget;
    move(line.id, back ? -1 : 1);
    // The browser drops focus from an element that is put elsewhere.
    requestAnimationFrame(() => handle.focus());
  };
  return {
    rowRef,
    handle: canMove
      ? {
          ref: drag.setActivatorNodeRef,
          title: "Drag to move, or use the arrow keys",
          ...drag.listeners,
          onKeyDown,
        }
      : null,
    moving: lineId === line.id,
    dropSide: spot?.lineId === line.id ? spot.side : null,
  };
}

/** Where the dragged line will go, drawn along an edge of a row. */
export function DropLine({
  side,
  across = false,
}: {
  side: Side | null;
  /** The rows are beside each other rather than above each other. */
  across?: boolean;
}) {
  if (!side) return null;
  const place = across
    ? side === "before"
      ? "-left-2 inset-y-0 w-1"
      : "-right-2 inset-y-0 w-1"
    : side === "before"
      ? "-top-2 inset-x-0 h-1"
      : "-bottom-2 inset-x-0 h-1";
  return (
    <span
      aria-hidden
      data-drop={side}
      className={`pointer-events-none absolute z-10 rounded-full bg-signal ${place}`}
    />
  );
}
