import type {
  CalculatedValue,
  CalculatedValues,
  FieldDefinition,
  TableColumn,
  TableRow,
} from "@loreum/types";
import { TriangleAlert } from "lucide-react";
import {
  formatFieldValue,
  readFieldValue,
  sheetCellKind,
  sheetSections,
  type FieldValues,
  type SheetRun,
  type SheetSection,
} from "@/lib/field-values";
import {
  calculatedCell,
  calculatedField,
  columnAsField,
  poolMax,
  poolParts,
  tableRows,
} from "@/lib/sheet";
import { cn } from "@/lib/utils";

/*
 * The read view of a record's sheet fields, shared by the workspace and the
 * public wiki. Each section keeps the order of its fields, and neighboring
 * score boxes, pools, or other short values share a grid.
 * It has no hooks, so server components render it too.
 */

/** Most tick boxes a pool shows, as the API allows. */
const MAX_PIPS = 30;

/** How the sheet shows values it doesn't render itself. */
export interface SheetRendering {
  /** Stored values keyed by field key. */
  values: FieldValues;
  /** Calculated values from the API, or computed while editing. */
  calculated?: CalculatedValues;
  /**
   * A cell field's value as the caller shows it (with links for references
   * and URLs), or null when it is empty, which the sheet shows as a dash.
   */
  renderValue: (field: FieldDefinition) => React.ReactNode | null;
  /**
   * A link cell of a table, by the linked record's id; null shows a dash,
   * for a record that was deleted or that the reader can't see.
   */
  renderLink?: (id: string) => React.ReactNode | null;
  /**
   * True in the workspace, where a calculated value that couldn't be
   * computed shows why; the wiki shows a dash alone.
   */
  showErrors?: boolean;
}

/** A value the sheet shows as not filled in. */
export function EmptyValue() {
  return (
    <>
      <span aria-hidden className="text-muted-foreground/70">
        —
      </span>
      <span className="sr-only">Not filled in</span>
    </>
  );
}

/**
 * A calculated value: its display text, a dash when empty, or a dash with
 * the reason when it couldn't be computed and `showErrors` is on.
 */
export function CalculatedText({
  value,
  showErrors,
}: {
  value: CalculatedValue | undefined;
  showErrors?: boolean;
}) {
  if (value?.error && showErrors) {
    return (
      <span className="inline-flex items-baseline gap-1">
        <span aria-hidden className="text-muted-foreground/70">
          —
        </span>
        <span
          role="img"
          aria-label={value.error}
          title={value.error}
          className="self-center text-warning"
        >
          <TriangleAlert aria-hidden className="size-3.5" />
        </span>
      </span>
    );
  }
  if (!value?.display) return <EmptyValue />;
  return <>{value.display}</>;
}

/** The reason under a calculated value that couldn't be computed. */
function CalculatedError({
  value,
  showErrors,
}: {
  value: CalculatedValue | undefined;
  showErrors?: boolean;
}) {
  if (!value?.error || !showErrors) return null;
  return (
    <p className="mt-0.5 text-xs font-normal text-muted-foreground">
      {value.error}
    </p>
  );
}

function ScoreBox({
  field,
  rendering,
}: {
  field: FieldDefinition;
  rendering: SheetRendering;
}) {
  const { values, calculated, showErrors } = rendering;
  let score: React.ReactNode;
  if (field.type === "calculated") {
    score = (
      <CalculatedText
        value={calculatedField(calculated, field.key)}
        showErrors={showErrors}
      />
    );
  } else {
    const { value } = readFieldValue(field, values[field.key]);
    score =
      typeof value === "number"
        ? formatFieldValue(field, value)
        : (rendering.renderValue(field) ?? <EmptyValue />);
  }
  const note = field.boxNote
    ? calculatedField(calculated, field.boxNote)
    : undefined;
  return (
    <div className="flex min-w-0 flex-col items-center rounded-lg border bg-card px-2 pb-3 pt-2 text-center">
      <dt
        title={field.label}
        className="w-full truncate text-[0.6875rem] font-medium uppercase tracking-wider text-muted-foreground"
      >
        {field.label}
      </dt>
      <dd className="mt-1.5 font-display text-3xl font-semibold leading-none tabular-nums tracking-[-0.02em]">
        {score}
      </dd>
      {note && (note.display || (note.error && showErrors)) && (
        <dd className="mt-2 rounded-full border border-signal/50 px-2 py-px font-mono text-xs tabular-nums">
          <CalculatedText value={note} showErrors={showErrors} />
        </dd>
      )}
    </div>
  );
}

/** A pool as a bar, as tick boxes, or as "31 / 45". */
export function PoolValue({
  field,
  raw,
  calculated,
}: {
  field: FieldDefinition;
  raw: unknown;
  calculated?: CalculatedValues;
}) {
  const { current } = poolParts(raw);
  const max = poolMax(field, raw, calculated);
  if (current === null) return <EmptyValue />;
  const text = formatFieldValue(field, raw, max);
  const style = field.poolStyle ?? "bar";
  if (style === "pips" && max !== null && max > 0 && max <= MAX_PIPS) {
    const count = Math.floor(max);
    return (
      <span
        role="img"
        aria-label={`${formatFieldValue({ type: "number" }, current)} of ${formatFieldValue({ type: "number" }, max)}`}
        className="flex flex-wrap gap-1 py-0.5"
      >
        {Array.from({ length: count }, (_, i) => (
          <span
            key={i}
            aria-hidden
            className={cn(
              "size-3.5 rounded-[3px] border border-foreground/40",
              i < current && "border-signal bg-signal",
            )}
          />
        ))}
      </span>
    );
  }
  if (style === "bar" && max !== null && max > 0) {
    const share = Math.min(1, Math.max(0, current / max));
    return (
      // The space at the right edge is kept for quick play controls.
      <span className="flex items-center gap-3 pr-10">
        <span
          role="meter"
          aria-label={field.label}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={current}
          aria-valuetext={text}
          className="h-2.5 min-w-16 flex-1 overflow-hidden rounded-full bg-muted"
        >
          <span
            className="block h-full rounded-full bg-signal"
            style={{ width: `${share * 100}%` }}
          />
        </span>
        <span className="shrink-0 tabular-nums">{text}</span>
      </span>
    );
  }
  return <span className="tabular-nums">{text}</span>;
}

/** One stored cell of a table row as text, or a link through renderLink. */
function TableCellValue({
  table,
  column,
  row,
  rendering,
}: {
  table: FieldDefinition;
  column: TableColumn;
  row: TableRow;
  rendering: SheetRendering;
}) {
  if (column.type === "calculated") {
    return (
      <CalculatedText
        value={calculatedCell(
          rendering.calculated,
          table.key,
          row.id,
          column.key,
        )}
        showErrors={rendering.showErrors}
      />
    );
  }
  const raw = Object.prototype.hasOwnProperty.call(row.cells, column.key)
    ? row.cells[column.key]
    : undefined;
  if (column.type === "entity_ref") {
    if (typeof raw !== "string" || !raw) return <EmptyValue />;
    return <>{rendering.renderLink?.(raw) ?? <EmptyValue />}</>;
  }
  const text = formatFieldValue(columnAsField(column), raw);
  return text ? <>{text}</> : <EmptyValue />;
}

/**
 * A table field: a table on a wide sheet, and one card per row on a narrow
 * one, chosen by the sheet's width.
 */
function SheetTable({
  field,
  rendering,
}: {
  field: FieldDefinition;
  rendering: SheetRendering;
}) {
  const rows = tableRows(rendering.values[field.key]);
  const columns = field.columns ?? [];
  const numeric = (column: TableColumn) =>
    column.type === "number" || column.type === "calculated";
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-xs text-muted-foreground">{field.label}</p>
      {rows.length === 0 ? (
        <p className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">
          No rows yet.
        </p>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border bg-card @xl:block">
            <table className="w-full text-sm">
              <caption className="sr-only">{field.label}</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  {columns.map((column) => (
                    <th
                      key={column.key}
                      scope="col"
                      className={cn(
                        "px-3 py-2 font-medium",
                        numeric(column) && "text-right",
                      )}
                    >
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b last:border-b-0">
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={cn(
                          "px-3 py-2 align-top",
                          numeric(column) && "text-right tabular-nums",
                        )}
                      >
                        <TableCellValue
                          table={field}
                          column={column}
                          row={row}
                          rendering={rendering}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 @xl:hidden" aria-label={field.label}>
            {rows.map((row) => (
              <li key={row.id}>
                <TableRowCard table={field} row={row} rendering={rendering} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * One table row as a card: the first column as its title, then every other
 * column as "Label value". `action` is the row's menu while editing.
 */
export function TableRowCard({
  table,
  row,
  rendering,
  action,
}: {
  table: FieldDefinition;
  row: TableRow;
  rendering: SheetRendering;
  action?: React.ReactNode;
}) {
  const [first, ...rest] = table.columns ?? [];
  return (
    <div className="rounded-lg border bg-card px-3 py-2 text-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 font-medium">
          {first && (
            <TableCellValue
              table={table}
              column={first}
              row={row}
              rendering={rendering}
            />
          )}
        </p>
        {action}
      </div>
      {rest.length > 0 && (
        <dl className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
          {rest.map((column) => (
            <div key={column.key} className="flex gap-1">
              <dt>{column.label}</dt>
              <dd className="text-foreground tabular-nums">
                <TableCellValue
                  table={table}
                  column={column}
                  row={row}
                  rendering={rendering}
                />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** Neighboring fields of a section that share one layout. */
function SheetRunFields({
  run,
  rendering,
}: {
  run: SheetRun;
  rendering: SheetRendering;
}) {
  const { values, calculated, showErrors } = rendering;
  switch (run.layout) {
    case "boxes":
      return (
        <dl className="grid grid-cols-2 gap-2 @xs:grid-cols-3 @2xl:grid-cols-6">
          {run.fields.map((field) => (
            <ScoreBox key={field.key} field={field} rendering={rendering} />
          ))}
        </dl>
      );
    case "pools":
      return (
        <dl className="grid gap-2 @2xl:grid-cols-2">
          {run.fields.map((field) => (
            <div
              key={field.key}
              className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border bg-card px-3 py-2"
            >
              <dt className="w-28 shrink-0 break-words text-xs text-muted-foreground">
                {field.label}
              </dt>
              <dd className="min-w-0 flex-1 font-medium">
                <PoolValue
                  field={field}
                  raw={values[field.key]}
                  calculated={calculated}
                />
              </dd>
            </div>
          ))}
        </dl>
      );
    case "cells":
      return (
        <dl className="grid grid-cols-2 gap-2 @lg:grid-cols-3 @3xl:grid-cols-4">
          {run.fields.map((field) => {
            const value =
              field.type === "calculated"
                ? calculatedField(calculated, field.key)
                : undefined;
            return (
              <div
                key={field.key}
                className={cn(
                  "min-w-0 rounded-lg border bg-card px-3 py-2",
                  sheetCellKind(field) === "wide" && "col-span-2",
                )}
              >
                <dt className="break-words text-xs text-muted-foreground">
                  {field.label}
                </dt>
                <dd className="mt-0.5 break-words font-medium tabular-nums">
                  {field.type === "calculated" ? (
                    <>
                      <CalculatedText value={value} showErrors={showErrors} />
                      <CalculatedError value={value} showErrors={showErrors} />
                    </>
                  ) : (
                    (rendering.renderValue(field) ?? <EmptyValue />)
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      );
    case "table":
      return run.fields.map((field) => (
        <SheetTable key={field.key} field={field} rendering={rendering} />
      ));
    case "block":
      return (
        <dl className="space-y-2">
          {run.fields.map((field) => (
            <div
              key={field.key}
              className="rounded-lg border bg-card px-4 py-3"
            >
              <dt className="text-xs text-muted-foreground">{field.label}</dt>
              <dd className="mt-1 whitespace-pre-line break-words text-sm">
                {rendering.renderValue(field) ?? <EmptyValue />}
              </dd>
            </div>
          ))}
        </dl>
      );
  }
}

/** One section's fields in schema order, without its heading. */
export function FieldSheetSection({
  section,
  rendering,
}: {
  section: SheetSection;
  rendering: SheetRendering;
}) {
  return (
    <div className="space-y-2">
      {section.runs.map((run) => (
        <SheetRunFields
          key={run.fields[0]!.key}
          run={run}
          rendering={rendering}
        />
      ))}
    </div>
  );
}

/**
 * Sheet fields in schema order under their section names. The caller
 * decides which fields to pass: the workspace passes every sheet field, the
 * wiki only filled ones.
 */
export function FieldSheet({
  schema,
  ...rendering
}: SheetRendering & { schema: FieldDefinition[] }) {
  return (
    <div className="@container space-y-6">
      {sheetSections(schema).map((section) => (
        <div key={section.name ?? ""}>
          {section.name && (
            <h3 className="eyebrow mb-2 text-muted-foreground">
              {section.name}
            </h3>
          )}
          <FieldSheetSection section={section} rendering={rendering} />
        </div>
      ))}
    </div>
  );
}
