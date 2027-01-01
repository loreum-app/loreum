"use client";

import Link from "next/link";
import { Button, buttonVariants } from "@loreum/ui/button";
import { DraftStatusChip } from "@/components/storyboard/draft-status-chip";
import { MARK_LABEL } from "@/components/storyboard/story-grid-table";
import {
  runLength,
  type GridAxis,
  type GridColumn,
  type GridPartRow,
  type GridQuestRow,
  type GridSceneRow,
  type GridRow,
} from "@/lib/story-grid";

/** Describes the selected cell, scene, or column, with what can be done. */
export function StoryGridDetails({
  axis,
  row,
  column,
  rowsByIndex,
  rowNoun,
  hrefOfRow,
  hrefOfColumn,
  readOnly,
  onToggle,
  onGoTo,
}: {
  axis: GridAxis;
  row: GridRow | null;
  column: GridColumn | null;
  rowsByIndex: ReadonlyMap<number, GridSceneRow | GridQuestRow>;
  rowNoun: { one: string; many: string };
  hrefOfRow: (row: GridSceneRow | GridQuestRow) => string;
  hrefOfColumn: (column: GridColumn) => string;
  readOnly: boolean;
  onToggle: () => void;
  /** Selects the column's cell in a row. */
  onGoTo: (index: number) => void;
}) {
  if (!row && !column) {
    return (
      <p className="text-sm text-muted-foreground">
        Select a cell to see what happens there.
      </p>
    );
  }
  return (
    <div className="grid gap-5 text-sm sm:grid-cols-2 xl:grid-cols-1">
      {row && (
        <section aria-label="Selected row" className="min-w-0 space-y-2.5">
          <h2 className="text-base font-medium break-words">{row.title}</h2>
          {row.kind === "part" ? (
            <PartFacts row={row} column={column} rowNoun={rowNoun} />
          ) : (
            <>
              {column && <Meeting axis={axis} row={row} column={column} />}
              <div className="flex flex-wrap items-center gap-2">
                {column && row.kind === "scene" && !readOnly && (
                  <ToggleButton row={row} column={column} onToggle={onToggle} />
                )}
                <Link
                  href={hrefOfRow(row)}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  {row.kind === "scene" ? "Open scene" : "Open quest"}
                </Link>
                {row.kind === "scene" && (
                  <DraftStatusChip status={row.draftStatus} />
                )}
              </div>
            </>
          )}
        </section>
      )}
      {column && (
        <section aria-label="Selected column" className="min-w-0 space-y-2.5">
          <h2 className="text-base font-medium break-words">
            <Link href={hrefOfColumn(column)} className="hover:underline">
              {column.name}
            </Link>
          </h2>
          <ColumnFacts
            column={column}
            rowsByIndex={rowsByIndex}
            rowNoun={rowNoun}
            onGoTo={onGoTo}
          />
        </section>
      )}
    </div>
  );
}

function PartFacts({
  row,
  column,
  rowNoun,
}: {
  row: GridPartRow;
  column: GridColumn | null;
  rowNoun: { one: string; many: string };
}) {
  const rows = `${row.size} ${row.size === 1 ? rowNoun.one : rowNoun.many}`;
  return (
    <p className="text-muted-foreground">
      {column
        ? `${column.name} is in ${row.counts.get(column.id) ?? 0} of ${rows}.`
        : rows}
    </p>
  );
}

function Meeting({
  axis,
  row,
  column,
}: {
  axis: GridAxis;
  row: GridSceneRow | GridQuestRow;
  column: GridColumn;
}) {
  const mark = row.marks.get(column.id);
  const label = !mark
    ? row.kind === "quest"
      ? "Not in this quest"
      : "Not in this scene"
    : row.kind === "quest" && mark.kind === "in"
      ? "In the quest"
      : MARK_LABEL[axis][mark.kind];
  return (
    <div>
      <p>
        <span className="text-muted-foreground">{column.name}: </span>
        {label}
      </p>
      {mark && mark.notes.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {mark.notes.map((note, index) => (
            <li key={index} className="break-words">
              {note}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ToggleButton({
  row,
  column,
  onToggle,
}: {
  row: GridSceneRow;
  column: GridColumn;
  onToggle: () => void;
}) {
  const mark = row.marks.get(column.id);
  const removes = mark !== undefined && mark.kind !== "point";
  return (
    <Button size="sm" variant="outline" onClick={onToggle}>
      {removes ? `Remove ${column.name}` : `Add ${column.name}`}
    </Button>
  );
}

function ColumnFacts({
  column,
  rowsByIndex,
  rowNoun,
  onGoTo,
}: {
  column: GridColumn;
  rowsByIndex: ReadonlyMap<number, GridSceneRow | GridQuestRow>;
  rowNoun: { one: string; many: string };
  onGoTo: (index: number) => void;
}) {
  const { count, first, last, longest } = column;
  if (first === null || last === null) {
    return (
      <p className="text-muted-foreground">
        Not in any {rowNoun.one} of this work.
      </p>
    );
  }
  const length = runLength(longest);
  const jump = (index: number) => (
    <button
      type="button"
      onClick={() => onGoTo(index)}
      className="-my-0.5 py-0.5 text-left break-words underline decoration-border underline-offset-4 hover:decoration-foreground"
    >
      {rowsByIndex.get(index)?.title}
    </button>
  );
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 [&_dt]:text-muted-foreground">
      <dt>Appears in</dt>
      <dd>
        {count} {count === 1 ? rowNoun.one : rowNoun.many}
      </dd>
      <dt>First</dt>
      <dd>{jump(first)}</dd>
      <dt>Last</dt>
      <dd>{jump(last)}</dd>
      <dt>Longest absence</dt>
      <dd>
        {longest ? (
          <>
            {length} {length === 1 ? rowNoun.one : rowNoun.many}
            {longest.from > last ? ", to the end" : ""}, from{" "}
            {jump(longest.from)}
          </>
        ) : (
          "None"
        )}
      </dd>
    </dl>
  );
}
