"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { QuestIcon } from "@/components/quests/icons";
import {
  LONG_ABSENCE,
  runLength,
  type GridAxis,
  type GridColumn,
  type GridMark,
  type GridRow,
} from "@/lib/story-grid";
import { cn } from "@/lib/utils";

/** The selected cell. A null row is the headings, a null column the scenes. */
export interface GridPlace {
  rowId: string | null;
  columnId: string | null;
}

/*
 * Every row and column has a fixed size, so the ones in view follow from the
 * scroll position, and only those are rendered.
 */
const ROW = 40;
const COLUMN = 44;
const HEADINGS = 140;
const SIDE = 272;
const NARROW_SIDE = 136;
/** Below this width, the scene column is narrower. */
const NARROW = 640;
/** Rows and columns rendered past each edge. */
const MARGIN = 4;

export const MARK_LABEL: Record<GridAxis, Record<GridMark["kind"], string>> = {
  characters: {
    pov: "Point of view",
    main: "",
    in: "In the scene",
    gives: "Gives the quest",
    point: "",
  },
  plotlines: {
    pov: "",
    main: "Main plotline",
    in: "Another plotline",
    gives: "",
    point: "Plot point only",
  },
  places: {
    pov: "",
    main: "Main place",
    in: "Another place",
    gives: "",
    point: "",
  },
};

const clamp = (value: number, max: number) =>
  Math.max(-1, Math.min(value, max));

export function StoryGridTable({
  label,
  axis,
  rows,
  columns,
  collapsed,
  active,
  onActive,
  onShow,
  onToggle,
  onOpen,
  onCollapse,
}: {
  label: string;
  axis: GridAxis;
  rows: readonly GridRow[];
  columns: readonly GridColumn[];
  collapsed: ReadonlySet<string>;
  active: GridPlace;
  onActive: (place: GridPlace) => void;
  /**
   * Shows the details of what was tapped, on a screen without room for them
   * beside the grid. A second tap then opens them again and changes nothing.
   */
  onShow?: () => void;
  /** Adds or removes the selected cell's record. */
  onToggle: (place: GridPlace) => void;
  /** Opens a row's scene or quest, or a column's record. */
  onOpen: (place: GridPlace) => void;
  onCollapse: (partId: string) => void;
}) {
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const side = view.width > 0 && view.width < NARROW ? NARROW_SIDE : SIDE;
  // -1 for the headings and for the scene column.
  const activeRow = rows.findIndex((row) => row.id === active.rowId);
  const activeColumn = columns.findIndex(({ id }) => id === active.columnId);

  useLayoutEffect(() => {
    const element = scroller.current!;
    const measure = () => {
      // Whole rows and columns, so most scroll events change nothing.
      const next = {
        left: Math.floor(element.scrollLeft / COLUMN),
        top: Math.floor(element.scrollTop / ROW),
        width: element.clientWidth || 1200,
        height: element.clientHeight || 800,
      };
      setView((last) =>
        last.left === next.left &&
        last.top === next.top &&
        last.width === next.width &&
        last.height === next.height
          ? last
          : next,
      );
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, []);

  // Brings the selected cell out from under the headings and the edges.
  useEffect(() => {
    const element = scroller.current!;
    if (activeRow >= 0) {
      const top = activeRow * ROW;
      const visible = element.clientHeight - HEADINGS - ROW;
      if (top < element.scrollTop) element.scrollTop = top;
      else if (top > element.scrollTop + visible)
        element.scrollTop = top - visible;
    }
    if (activeColumn >= 0) {
      const left = activeColumn * COLUMN;
      const visible = element.clientWidth - side - COLUMN;
      if (left < element.scrollLeft) element.scrollLeft = left;
      else if (left > element.scrollLeft + visible)
        element.scrollLeft = left - visible;
    }
  }, [activeRow, activeColumn, side]);

  const page = Math.max(1, Math.floor((view.height - HEADINGS) / ROW) - 1);
  const inView = (first: number, room: number, size: number, count: number) => {
    const from = Math.max(0, first - MARGIN);
    const to = Math.min(count, first + Math.ceil(room / size) + 1 + MARGIN);
    return Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
  };
  // The selected cell stays, as assistive technology is told about it.
  const withActive = (shown: number[], selected: number) =>
    selected < 0 || shown.includes(selected) ? shown : [...shown, selected];
  const rowsShown = withActive(
    inView(view.top, view.height - HEADINGS, ROW, rows.length),
    activeRow,
  );
  const columnsShown = withActive(
    inView(view.left, view.width - side, COLUMN, columns.length),
    activeColumn,
  );

  const select = (row: number, column: number) =>
    onActive({
      rowId: rows[clamp(row, rows.length - 1)]?.id ?? null,
      columnId: columns[clamp(column, columns.length - 1)]?.id ?? null,
    });

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.altKey) return;
    const far = event.ctrlKey || event.metaKey;
    const lastRow = rows.length - 1;
    const lastColumn = columns.length - 1;
    const moves: Record<string, () => void> = {
      ArrowUp: () => select(far ? -1 : activeRow - 1, activeColumn),
      ArrowDown: () => select(far ? lastRow : activeRow + 1, activeColumn),
      ArrowLeft: () => select(activeRow, far ? -1 : activeColumn - 1),
      ArrowRight: () => select(activeRow, far ? lastColumn : activeColumn + 1),
      PageUp: () => select(Math.max(0, activeRow - page), activeColumn),
      PageDown: () => select(activeRow + page, activeColumn),
      Home: () => select(far ? -1 : activeRow, -1),
      End: () => select(far ? lastRow : activeRow, lastColumn),
      // Held down, it repeats, which would add and remove in turn.
      " ": () => !event.repeat && onToggle(active),
      Enter: () => onOpen(active),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  };

  const cellId = (row: number, column: number) => `${id}-${row}-${column}`;
  const cell = (row: number, column: number) => ({
    id: cellId(row, column),
    "aria-colindex": column + 2,
    "aria-selected": row === activeRow && column === activeColumn,
  });
  const ring = (row: number, column: number) =>
    row === activeRow &&
    column === activeColumn &&
    "outline-2 -outline-offset-2 outline-ring";
  const click = (row: GridRow | null, column: GridColumn | null) => {
    const place = { rowId: row?.id ?? null, columnId: column?.id ?? null };
    const again =
      place.rowId === active.rowId && place.columnId === active.columnId;
    if (row?.kind === "part" && !column) onCollapse(row.id);
    else if (onShow) {
      if (row || column) onShow();
    } else if (again && column && row) onToggle(place);
    onActive(place);
  };

  return (
    <div
      ref={scroller}
      role="grid"
      aria-label={label}
      aria-rowcount={rows.length + 1}
      aria-colcount={columns.length + 1}
      aria-activedescendant={cellId(activeRow, activeColumn)}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="group/grid relative h-[min(70dvh,52rem)] min-h-80 overflow-auto overscroll-contain rounded-xl border bg-card text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 max-sm:h-[56dvh]"
    >
      <div
        role="presentation"
        className="relative"
        style={{
          width: side + columns.length * COLUMN,
          minWidth: "100%",
          height: HEADINGS + rows.length * ROW,
        }}
      >
        <div
          role="row"
          aria-rowindex={1}
          className="sticky top-0 z-20 border-b bg-card"
          style={{ height: HEADINGS }}
        >
          <div
            role="columnheader"
            {...cell(-1, -1)}
            onClick={() => click(null, null)}
            className={cn(
              "sticky left-0 z-10 flex h-full items-end border-r bg-card px-3 pb-2 font-medium",
              // It stands for no selection, so only the keyboard's place is shown.
              activeRow === -1 &&
                activeColumn === -1 &&
                "-outline-offset-2 outline-ring group-focus-visible/grid:outline-2",
            )}
            style={{ width: side }}
          >
            Scenes
          </div>
          {columnsShown.map((c) => {
            const column = columns[c]!;
            return (
              <div
                key={column.id}
                role="columnheader"
                {...cell(-1, c)}
                aria-label={`${column.name}, ${column.count}`}
                title={column.name}
                onClick={() => click(null, column)}
                className={cn(
                  "absolute top-0 flex cursor-default flex-col items-center justify-end gap-1.5 pb-2",
                  c === activeColumn && "bg-muted",
                  ring(-1, c),
                )}
                style={{
                  left: side + c * COLUMN,
                  width: COLUMN,
                  height: HEADINGS - 1,
                }}
              >
                <span className="min-h-0 rotate-180 truncate text-[13px] font-medium [writing-mode:vertical-rl]">
                  {column.name}
                </span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {column.count}
                </span>
              </div>
            );
          })}
        </div>
        {rowsShown.map((r) => {
          const row = rows[r]!;
          return (
            <div
              key={row.id}
              role="row"
              aria-rowindex={r + 2}
              className={cn(
                "absolute left-0 w-full border-b",
                row.kind === "part" ? "bg-muted" : "bg-card",
              )}
              style={{ top: HEADINGS + r * ROW, height: ROW }}
            >
              <div
                role="rowheader"
                {...cell(r, -1)}
                aria-expanded={
                  row.kind === "part" ? !collapsed.has(row.id) : undefined
                }
                title={row.title}
                onClick={() => click(row, null)}
                className={cn(
                  "sticky left-0 z-10 flex h-full cursor-default items-center gap-2 border-r px-3",
                  row.kind === "part" ? "bg-muted font-medium" : "bg-card",
                  row.kind !== "part" && r === activeRow && "bg-muted",
                  ring(r, -1),
                )}
                style={{ width: side }}
              >
                <RowIcon row={row} open={!collapsed.has(row.id)} />
                <span className="truncate">{row.title}</span>
              </div>
              {columnsShown.map((c) => {
                const column = columns[c]!;
                return (
                  <div
                    key={column.id}
                    role="gridcell"
                    {...cell(r, c)}
                    aria-label={cellLabel(row, column, axis)}
                    onClick={() => click(row, column)}
                    className={cn(
                      "absolute top-0 flex h-full cursor-default items-center justify-center",
                      row.kind !== "part" &&
                        (r === activeRow || c === activeColumn) &&
                        "bg-muted/60",
                      ring(r, c),
                    )}
                    style={{ left: side + c * COLUMN, width: COLUMN }}
                  >
                    <CellMark row={row} column={column} />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RowIcon({ row, open }: { row: GridRow; open: boolean }) {
  if (row.kind === "part") {
    return (
      <ChevronRight
        aria-hidden
        className={cn(
          "size-4 shrink-0 transition-transform",
          open && "rotate-90",
        )}
      />
    );
  }
  return (
    <span className="flex w-5 shrink-0 justify-end text-xs text-muted-foreground tabular-nums [&_svg]:size-3.5">
      {row.kind === "quest" ? <QuestIcon aria-hidden /> : row.number}
    </span>
  );
}

function CellMark({ row, column }: { row: GridRow; column: GridColumn }) {
  if (row.kind === "part") {
    const count = row.counts.get(column.id);
    return count ? (
      <span className="text-xs font-medium tabular-nums">{count}</span>
    ) : (
      <span aria-hidden className="h-px w-2 bg-border" />
    );
  }
  const mark = row.marks.get(column.id);
  if (mark) return <MarkSign mark={mark} />;
  const absence = column.absences.find(
    ({ from, to }) => from <= row.index && row.index <= to,
  );
  // Nothing after the last appearance, so where a line ends shows.
  if (!absence || absence.to >= (column.last ?? 0)) return null;
  return (
    <span
      aria-hidden
      className={cn(
        "absolute inset-y-0 left-1/2 border-l-2",
        runLength(absence) >= LONG_ABSENCE
          ? "border-dashed border-signal"
          : "border-border",
      )}
    />
  );
}

/** How a mark looks, in cells and in the legend. */
export function MarkSign({ mark }: { mark: Pick<GridMark, "kind" | "notes"> }) {
  const { kind, notes } = mark;
  if (kind === "pov") {
    return (
      <span className="rounded-md bg-primary px-1 py-0.5 text-[10px] font-semibold text-primary-foreground">
        POV
      </span>
    );
  }
  return (
    <span
      className={cn(
        "relative size-3.5 border-2 border-foreground",
        kind === "gives" ? "rotate-45 rounded-[3px]" : "rounded-full",
        (kind === "main" || kind === "gives") && "bg-foreground",
        kind === "point" && "border-dashed border-muted-foreground",
      )}
    >
      {notes.length > 0 && (
        <span className="absolute -top-1.5 -right-1.5 size-2 rounded-full bg-signal ring-2 ring-card" />
      )}
    </span>
  );
}

export function cellLabel(
  row: GridRow,
  column: GridColumn,
  axis: GridAxis,
): string {
  if (row.kind === "part") {
    return `${column.name} in ${row.title}: ${row.counts.get(column.id) ?? 0} of ${row.size}`;
  }
  const mark = row.marks.get(column.id);
  const what = mark
    ? [MARK_LABEL[axis][mark.kind], ...mark.notes].join(", ")
    : "Not there";
  return `${column.name}, ${row.title}: ${what}`;
}
