"use client";

import { useState } from "react";
import {
  QUEST_REF_TARGET,
  type CalculatedValues,
  type FieldDefinition,
  type TableColumn,
  type TableRow,
} from "@loreum/types";
import { DICE_PATTERN } from "@loreum/references";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Combobox } from "@loreum/ui/combobox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@loreum/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCustomTypes } from "@/lib/custom-types-context";
import { formatFieldValue } from "@/lib/field-values";
import {
  MAX_TABLE_ROWS,
  calculatedCell,
  calculatedField,
  newRowId,
  numberForInput,
  numberFromInput,
  poolMax,
  poolParts,
  tableRows,
} from "@/lib/sheet";
import { cn } from "@/lib/utils";
import { CalculatedText, TableRowCard } from "./field-sheet";
import { referenceCandidates, type EntityOption } from "./use-entity-options";

/*
 * Inputs for the sheet's value types: dice, pools, calculated values (shown,
 * never typed), and tables of rows.
 */

const BUILT_IN_TARGETS = new Set<string>([
  "CHARACTER",
  "LOCATION",
  "ORGANIZATION",
  QUEST_REF_TARGET,
]);

/**
 * Creates a record from a link picker and selects it. Called with the
 * picker's target type, the typed name, and a function that selects the new
 * record's id.
 */
export type CreateLinkedRecord = (
  entityTypeId: string | undefined,
  name: string,
  select: (id: string) => void,
) => void;

/** A dice expression, checked as it is typed. */
export function DiceInput({
  id,
  label,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  label: React.ReactNode;
  value: unknown;
  onChange: (value: string | null) => void;
  placeholder?: string;
}) {
  const text = typeof value === "string" ? value : "";
  const invalid = text.trim() !== "" && !DICE_PATTERN.test(text.trim());
  const hintId = `${id}-hint`;
  return (
    <div className="space-y-1">
      {label}
      <Input
        id={id}
        value={text}
        placeholder={placeholder || "e.g. 2d6+1"}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? hintId : undefined}
        onChange={(e) => onChange(e.target.value || null)}
      />
      {invalid && (
        <p id={hintId} className="text-xs text-destructive">
          Use dice such as 2d6+1, D6, or a number such as 3.
        </p>
      )}
    </div>
  );
}

/** A number typed as text, so "-" or "1." can be finished. */
function useNumberDraft(
  value: number | null,
  format: FieldDefinition["format"],
) {
  return useState(value === null ? "" : String(numberForInput(value, format)));
}

/**
 * A pool's current value and maximum. A pool whose maximum is calculated
 * takes only the current value and shows the maximum beside it.
 */
export function PoolInput({
  field,
  id,
  value,
  calculated,
  onChange,
}: {
  field: FieldDefinition;
  id: string;
  value: unknown;
  calculated?: CalculatedValues;
  onChange: (value: { current: number; max?: number } | null) => void;
}) {
  const parts = poolParts(value);
  const [currentText, setCurrentText] = useNumberDraft(parts.current, "plain");
  const [maxText, setMaxText] = useNumberDraft(parts.max, "plain");
  const calculatedMax = field.maxFormula !== undefined;
  const max = calculatedMax
    ? poolMax(field, value, calculated)
    : parseTyped(maxText);
  const current = parseTyped(currentText);
  const over =
    typeof current === "number" && typeof max === "number" && current > max;
  const hintId = `${id}-hint`;

  const report = (nextCurrent: string, nextMax: string) => {
    const c = parseTyped(nextCurrent);
    const m = calculatedMax ? undefined : parseTyped(nextMax);
    if (c === null && (m === null || m === undefined)) onChange(null);
    else if (typeof c === "number") {
      onChange(typeof m === "number" ? { current: c, max: m } : { current: c });
    }
  };

  return (
    <fieldset
      className="space-y-1"
      aria-describedby={over ? hintId : undefined}
    >
      <legend className="text-sm font-medium">{field.label}</legend>
      <div className="flex items-center gap-2">
        <Label htmlFor={`${id}-current`} className="sr-only">
          {field.label} current
        </Label>
        <Input
          id={`${id}-current`}
          type="number"
          inputMode="decimal"
          step="any"
          min={0}
          value={currentText}
          placeholder="Current"
          aria-invalid={over || undefined}
          className="w-24"
          onChange={(e) => {
            setCurrentText(e.target.value);
            report(e.target.value, maxText);
          }}
        />
        <span aria-hidden className="text-muted-foreground">
          /
        </span>
        {calculatedMax ? (
          <span className="tabular-nums text-muted-foreground">
            {max === null
              ? "—"
              : formatFieldValue(
                  { type: "number", decimals: field.decimals },
                  max,
                )}
            <span className="sr-only"> maximum, calculated</span>
          </span>
        ) : (
          <>
            <Label htmlFor={`${id}-max`} className="sr-only">
              {field.label} maximum
            </Label>
            <Input
              id={`${id}-max`}
              type="number"
              inputMode="decimal"
              step="any"
              min={0}
              value={maxText}
              placeholder="Maximum"
              className="w-24"
              onChange={(e) => {
                setMaxText(e.target.value);
                report(currentText, e.target.value);
              }}
            />
          </>
        )}
      </div>
      {over && (
        <p id={hintId} className="text-xs text-destructive">
          The current value is above the maximum.
        </p>
      )}
    </fieldset>
  );
}

/** A typed number, null when blank, or undefined when not a number. */
function parseTyped(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const n = Number(text.replace("−", "-"));
  return Number.isFinite(n) ? n : undefined;
}

/** A calculated value in a form: shown as it updates, never typed. */
export function CalculatedReadout({
  field,
  calculated,
}: {
  field: FieldDefinition;
  calculated?: CalculatedValues;
}) {
  const value = calculatedField(calculated, field.key);
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">{field.label}</p>
      <output
        aria-label={field.label}
        className="flex min-h-9 items-center rounded-md border border-dashed px-3 text-sm tabular-nums"
      >
        <CalculatedText value={value} showErrors />
      </output>
      {value?.error && (
        <p className="text-xs text-muted-foreground">{value.error}</p>
      )}
    </div>
  );
}

// ── Tables ──

const cellInputClass =
  "h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive";

/** One table cell's input, labelled by its column and row. */
function CellInput({
  id,
  column,
  value,
  label,
  onChange,
  entities,
  onCreateEntity,
}: {
  id: string;
  column: TableColumn;
  value: unknown;
  /** The accessible name: "Range, row 2". */
  label: string;
  onChange: (value: unknown) => void;
  entities: EntityOption[] | null;
  onCreateEntity?: CreateLinkedRecord;
}) {
  const { types } = useCustomTypes();
  switch (column.type) {
    case "number":
      return (
        <NumberCellInput
          id={id}
          column={column}
          value={value}
          label={label}
          onChange={onChange}
        />
      );
    case "boolean":
      return (
        <input
          id={id}
          type="checkbox"
          aria-label={label}
          className="h-4 w-4 accent-primary"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
    case "select":
      return (
        <select
          id={id}
          aria-label={label}
          className={cellInputClass}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || null)}
        >
          <option value="">None</option>
          {(column.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    case "multi_select": {
      const selected = Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string")
        : [];
      return (
        <fieldset aria-label={label} className="flex flex-wrap gap-x-3 gap-y-1">
          {(column.options ?? []).map((option) => (
            <label key={option} className="flex items-center gap-1 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={selected.includes(option)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? [...selected, option]
                      : selected.filter((s) => s !== option),
                  )
                }
              />
              {option}
            </label>
          ))}
        </fieldset>
      );
    }
    case "entity_ref": {
      const target = column.entityTypeId;
      const targetExists =
        !!target &&
        (BUILT_IN_TARGETS.has(target) || !!types?.some((t) => t.id === target));
      const options = referenceCandidates(
        column,
        entities ?? [],
        targetExists,
      ).map((e) => ({ value: e.id, label: e.name, sublabel: e.kind }));
      const text = typeof value === "string" ? value : "";
      const resolved = (entities ?? []).some((e) => e.id === text);
      return (
        <>
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
          <Combobox
            id={id}
            options={options}
            value={resolved ? text : ""}
            onValueChange={(v) => onChange(v || null)}
            placeholder={
              entities === null
                ? "Loading..."
                : text && !resolved
                  ? "Deleted record"
                  : "Choose"
            }
            searchPlaceholder="Search records..."
            emptyMessage="No matching records."
            clearLabel={`Clear ${column.label.toLowerCase()}`}
            onCreate={
              // A quest is written on the Quests page.
              onCreateEntity && target !== QUEST_REF_TARGET
                ? (name) =>
                    onCreateEntity(
                      targetExists ? target : undefined,
                      name,
                      onChange,
                    )
                : undefined
            }
            createLabel="New record"
            disabled={entities === null}
            className="h-8 w-full min-w-32"
          />
        </>
      );
    }
    case "dice": {
      const text = typeof value === "string" ? value : "";
      const invalid = text.trim() !== "" && !DICE_PATTERN.test(text.trim());
      return (
        <input
          id={id}
          aria-label={label}
          aria-invalid={invalid || undefined}
          title={invalid ? "Use dice such as 2d6+1, D6, or 3." : undefined}
          className={cellInputClass}
          value={text}
          placeholder="2d6+1"
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    }
    default:
      return (
        <input
          id={id}
          aria-label={label}
          className={cellInputClass}
          value={typeof value === "string" ? value : ""}
          maxLength={1000}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
  }
}

/** A number cell that keeps what was typed and reports the stored number. */
function NumberCellInput({
  id,
  column,
  value,
  label,
  onChange,
}: {
  id: string;
  column: TableColumn;
  value: unknown;
  label: string;
  onChange: (value: unknown) => void;
}) {
  const [draft, setDraft] = useNumberDraft(
    typeof value === "number" ? value : null,
    column.format,
  );
  const suffix =
    column.format === "percent" ? "%" : column.format === "target" ? "+" : "";
  return (
    <span className="flex items-center gap-1">
      <input
        id={id}
        aria-label={label}
        type="number"
        inputMode="decimal"
        step="any"
        className={cn(cellInputClass, "text-right")}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          const typed = parseTyped(e.target.value);
          if (typed === null) onChange(null);
          else if (typed !== undefined) {
            onChange(numberFromInput(typed, column.format));
          }
        }}
      />
      {(suffix || column.unit) && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {suffix || column.unit}
        </span>
      )}
    </span>
  );
}

/**
 * A table's rows as inputs. On a wide screen each row is a row of inputs;
 * on a phone each row is a card that opens as a bottom sheet for editing.
 * Each row's menu moves, duplicates, and deletes it. Rows keep their ids
 * through every edit, and new rows get a fresh one.
 */
export function TableInput({
  field,
  value,
  onChange,
  calculated,
  entities,
  onCreateEntity,
  idPrefix,
}: {
  field: FieldDefinition;
  value: unknown;
  onChange: (rows: TableRow[] | null) => void;
  /** Live calculated values, for the calculated columns. */
  calculated?: CalculatedValues;
  entities: EntityOption[] | null;
  onCreateEntity?: CreateLinkedRecord;
  idPrefix: string;
}) {
  const mobile = useIsMobile();
  const rows = tableRows(value);
  const columns = field.columns ?? [];
  const [editingRow, setEditingRow] = useState<string | null>(null);
  const id = `${idPrefix}-${field.key}`;

  const commit = (next: TableRow[]) => onChange(next.length ? next : null);
  const setCell = (rowId: string, key: string, cell: unknown) =>
    commit(
      rows.map((row) => {
        if (row.id !== rowId) return row;
        const cells = { ...row.cells };
        if (
          cell === null ||
          cell === "" ||
          (Array.isArray(cell) && cell.length === 0)
        ) {
          delete cells[key];
        } else cells[key] = cell;
        return { ...row, cells };
      }),
    );
  const taken = () => new Set(rows.map((r) => r.id));
  const addRow = () => {
    const row = { id: newRowId(taken()), cells: {} };
    commit([...rows, row]);
    if (mobile) setEditingRow(row.id);
  };
  const move = (index: number, offset: -1 | 1) => {
    const to = index + offset;
    if (to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [moved] = next.splice(index, 1);
    next.splice(to, 0, moved!);
    commit(next);
  };
  const duplicate = (index: number) => {
    const source = rows[index]!;
    const copy = { id: newRowId(taken()), cells: { ...source.cells } };
    commit([...rows.slice(0, index + 1), copy, ...rows.slice(index + 1)]);
  };
  const remove = (rowId: string) => commit(rows.filter((r) => r.id !== rowId));

  const rowName = (row: TableRow, index: number) => {
    const first = columns[0];
    const cell = first ? row.cells[first.key] : undefined;
    return typeof cell === "string" && cell ? cell : `row ${index + 1}`;
  };

  const menu = (row: TableRow, index: number) => (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 pointer-coarse:size-11"
            aria-label={`Actions for ${rowName(row, index)}`}
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {mobile && (
          <DropdownMenuItem onClick={() => setEditingRow(row.id)}>
            <Pencil />
            Edit row
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          disabled={index === 0}
          onClick={() => move(index, -1)}
        >
          <ArrowUp />
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={index === rows.length - 1}
          onClick={() => move(index, 1)}
        >
          <ArrowDown />
          Move down
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={rows.length >= MAX_TABLE_ROWS}
          onClick={() => duplicate(index)}
        >
          <Copy />
          Duplicate
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={() => remove(row.id)}>
          <Trash2 />
          Delete row
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const cellInput = (row: TableRow, index: number, column: TableColumn) =>
    column.type === "calculated" ? (
      <output
        aria-label={`${column.label}, ${rowName(row, index)}`}
        className="block tabular-nums"
      >
        <CalculatedText
          value={calculatedCell(calculated, field.key, row.id, column.key)}
          showErrors
        />
      </output>
    ) : (
      <CellInput
        id={`${id}-${row.id}-${column.key}`}
        column={column}
        value={row.cells[column.key]}
        label={`${column.label}, ${rowName(row, index)}`}
        onChange={(cell) => setCell(row.id, column.key, cell)}
        entities={entities}
        onCreateEntity={onCreateEntity}
      />
    );

  const editing = rows.findIndex((r) => r.id === editingRow);

  return (
    <div className="space-y-2" role="group" aria-labelledby={`${id}-label`}>
      <p id={`${id}-label`} className="text-sm font-medium">
        {field.label}
      </p>
      {mobile ? (
        <ul className="space-y-2">
          {rows.map((row, index) => (
            <li key={row.id}>
              <TableRowCard
                table={field}
                row={row}
                rendering={{
                  values: { [field.key]: rows },
                  calculated,
                  renderValue: () => null,
                  renderLink: (linked) =>
                    entities?.find((e) => e.id === linked)?.name ??
                    "Deleted record",
                  showErrors: true,
                }}
                action={menu(row, index)}
              />
            </li>
          ))}
        </ul>
      ) : (
        rows.length > 0 && (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  {columns.map((column) => (
                    <th
                      key={column.key}
                      scope="col"
                      className="px-2 py-1.5 font-medium"
                    >
                      {column.label}
                    </th>
                  ))}
                  <th scope="col">
                    <span className="sr-only">Row actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.id} className="border-b last:border-b-0">
                    {columns.map((column) => (
                      <td key={column.key} className="px-2 py-1.5 align-middle">
                        {cellInput(row, index, column)}
                      </td>
                    ))}
                    <td className="w-10 pr-1 text-right">{menu(row, index)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={addRow}
        disabled={rows.length >= MAX_TABLE_ROWS}
      >
        <Plus />
        Add row
      </Button>
      {mobile && (
        <Sheet
          open={editing !== -1}
          onOpenChange={(open) => !open && setEditingRow(null)}
        >
          <SheetContent side="bottom" className="max-h-[85svh] overflow-y-auto">
            {editing !== -1 && (
              <>
                <SheetHeader>
                  <SheetTitle>
                    {field.label}: {rowName(rows[editing]!, editing)}
                  </SheetTitle>
                </SheetHeader>
                <div className="space-y-3 px-4 pb-6">
                  {columns.map((column) => (
                    <div key={column.key} className="space-y-1">
                      <p className="text-xs text-muted-foreground">
                        {column.label}
                      </p>
                      {cellInput(rows[editing]!, editing, column)}
                    </div>
                  ))}
                  <Button
                    className="w-full"
                    onClick={() => setEditingRow(null)}
                  >
                    Done
                  </Button>
                </div>
              </>
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
