"use client";

import type { CSSProperties, ReactNode } from "react";
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type KeyboardCoordinateGetter,
  type ScreenReaderInstructions,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical, MoreHorizontal } from "lucide-react";
import { Button } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useWorldReadOnly } from "@/lib/project-context";

/**
 * Pointer dragging starts after a 5px move, so clicks on rows still work;
 * keyboard dragging starts from a focused handle with Space or Enter.
 *
 * `canTarget` limits which items an arrow key can move to. Where sortable
 * rows nest (scenes inside a chapter row), a chapter must skip the scenes
 * inside it, or ArrowDown would stop on its own first scene.
 */
export function useReorderSensors(
  canTarget?: (active: UniqueIdentifier, target: UniqueIdentifier) => boolean,
) {
  const coordinateGetter: KeyboardCoordinateGetter = (event, args) => {
    const { active, droppableContainers } = args.context;
    if (!canTarget || !active) return sortableKeyboardCoordinates(event, args);
    // The map class isn't exported; its own constructor builds the subset.
    const Containers = droppableContainers.constructor as new (
      entries: [UniqueIdentifier, unknown][],
    ) => typeof droppableContainers;
    const allowed = new Containers(
      [...droppableContainers.entries()].filter(
        ([id]) => id === active.id || canTarget(active.id, id),
      ),
    );
    return sortableKeyboardCoordinates(event, {
      ...args,
      context: { ...args.context, droppableContainers: allowed },
    });
  };
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter }),
  );
}

export const reorderInstructions: ScreenReaderInstructions = {
  draggable:
    "To pick up an item, press Space or Enter. Use the arrow keys to move it, Space or Enter to drop it, or Escape to cancel. The row menu also has Move up and Move down.",
};

/** Screen reader announcements that name the item being moved. */
export function reorderAnnouncements(
  nameOf: (id: UniqueIdentifier) => string,
): Announcements {
  return {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${nameOf(active.id)} is over ${nameOf(over.id)}.`
        : `${nameOf(active.id)} is no longer over a list.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `Dropped ${nameOf(active.id)} at ${nameOf(over.id)}.`
        : `Dropped ${nameOf(active.id)}.`,
    onDragCancel: ({ active }) =>
      `Cancelled moving ${nameOf(active.id)}. It is back where it started.`,
  };
}

export interface DragHandleProps {
  ref: (element: HTMLElement | null) => void;
  [key: string]: unknown;
}

/**
 * One sortable row. `children` receives the props for its drag handle, so
 * only the handle starts a drag and the rest of the row stays clickable.
 * Sorting is off in a read-only world.
 */
export function SortableRow({
  id,
  data,
  disabled,
  className,
  children,
}: {
  id: string;
  data?: Record<string, unknown>;
  disabled?: boolean;
  className?: string;
  children: (handle: DragHandleProps, dragging: boolean) => ReactNode;
}) {
  const readOnly = useWorldReadOnly();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, data, disabled: disabled || readOnly });
  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
  };
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        "relative bg-background",
        isDragging && "z-10 opacity-80 shadow-lg ring-1 ring-signal/50",
        className,
      )}
    >
      {children(
        { ref: setActivatorNodeRef, ...attributes, ...listeners },
        isDragging,
      )}
    </li>
  );
}

/** The row's grip; hidden in a read-only world, where rows can't move. */
export function DragHandle({
  label,
  handle,
  disabled,
}: {
  /** e.g. "Reorder Docks" */
  label: string;
  handle: DragHandleProps;
  disabled?: boolean;
}) {
  const readOnly = useWorldReadOnly();
  const { ref, ...rest } = handle;
  if (readOnly) return null;
  return (
    <button
      type="button"
      ref={ref}
      aria-label={label}
      disabled={disabled}
      className="flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-40 active:cursor-grabbing"
      {...rest}
    >
      <GripVertical aria-hidden className="size-4" />
    </button>
  );
}

/**
 * The row's action menu: Move up and Move down (the keyboard and touch
 * alternative to dragging), then any row-specific items. A read-only world
 * shows only the row-specific items, so callers wrap their write items in
 * WhenWritable and hide a menu that would be left empty.
 */
export function RowMenu({
  label,
  onMoveUp,
  onMoveDown,
  children,
}: {
  /** e.g. "Actions for Docks" */
  label: string;
  /** Omit at the top of the list. */
  onMoveUp?: () => void;
  /** Omit at the bottom of the list. */
  onMoveDown?: () => void;
  children?: ReactNode;
}) {
  const readOnly = useWorldReadOnly();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={label}
            className="text-muted-foreground hover:text-foreground"
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {!readOnly && (
          <>
            <DropdownMenuItem disabled={!onMoveUp} onClick={onMoveUp}>
              <ArrowUp />
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!onMoveDown} onClick={onMoveDown}>
              <ArrowDown />
              Move down
            </DropdownMenuItem>
            {children && <DropdownMenuSeparator />}
          </>
        )}
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
