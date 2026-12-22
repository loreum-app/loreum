"use client";

import { useRef, useState } from "react";
import type {
  FieldDefinition,
  FieldPlacement,
  FieldType,
  NumberFormat,
  TableColumnType,
} from "@loreum/types";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { SuggestedValuePicker } from "@/components/fields/suggested-value-picker";
import { fieldPlacement } from "@/lib/field-values";
import { cn } from "@/lib/utils";
import { FormulaEditor, type FormulaName } from "./formula-editor";
import {
  COLUMN_TYPES,
  FIELD_TYPES,
  MAX_COLUMNS,
  NUMBER_FORMATS,
  SECTION_MAX_LENGTH,
  hasOptions,
  isNumeric,
  newColumnDraft,
  newOption,
  slugifyKey,
  typeLabel,
  type ColumnDraft,
  type FieldDraft,
  type NumberTexts,
  type OptionDraft,
} from "./model";

const ANY_ENTITY = "__any__";
const EVERY_KIND = "__every__";
const NO_NOTE = "__none__";

/** A type a link can point at. */
export interface LinkTarget {
  value: string;
  label: string;
}

/** What the formula boxes of one field need from the designer. */
export interface FormulaContext {
  /** Names a formula can read, by its node: "dps", "hp.max", "attacks.dps". */
  names: (node: string) => FormulaName[];
  /** The checker's problem with a node's formula, or null. */
  problem: (node: string) => string | null;
  /** The node's live result for the record the preview shows. */
  result: (node: string) => React.ReactNode;
}

const PLACEMENT_LABELS: Record<FieldPlacement, string> = {
  summary: "Summary, beside the article",
  sheet: "Sheet, in the main column",
};

/** A short line describing a field in the list: "Pool · bar", "Table · 6 columns". */
export function fieldSummary(field: FieldDefinition): string {
  const parts = [typeLabel(field.type)];
  if (field.type === "pool") {
    parts.push(
      field.poolStyle === "pips"
        ? "tick boxes"
        : field.poolStyle === "count"
          ? "count"
          : "bar",
    );
  }
  if (field.type === "table") {
    const n = field.columns?.length ?? 0;
    parts.push(`${n} ${n === 1 ? "column" : "columns"}`);
  }
  if (isNumeric(field.type)) {
    if (field.display === "box") parts.push("box");
    if (field.unit) parts.push(field.unit);
    if (field.decimals !== undefined) {
      parts.push(
        `${field.decimals} ${field.decimals === 1 ? "decimal" : "decimals"}`,
      );
    }
  }
  if (field.kind) parts.push(field.kind);
  return parts.join(" · ");
}

/**
 * The settings of one field: its name, type, place on the page, and the
 * options of its type, with Move up, Move down, and Delete.
 */
export function FieldSettings({
  draft,
  onChange,
  kinds,
  sectionNames,
  linkTargets,
  calculatedFields,
  formulas,
  canMoveUp,
  canMoveDown,
  onMove,
  onRemove,
}: {
  draft: FieldDraft;
  onChange: (update: (draft: FieldDraft) => FieldDraft) => void;
  /** The type's kinds; empty for custom types, which have none. */
  kinds: string[];
  /** The sections the type's fields use, as suggestions. */
  sectionNames: string[];
  linkTargets: LinkTarget[];
  /** Calculated fields a box can show as its note. */
  calculatedFields: FieldDefinition[];
  formulas: FormulaContext;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { field } = draft;
  const id = (part: string) => `design-${draft.uid}-${part}`;
  const name = field.label.trim() || "New field";
  const setField = (patch: Partial<FieldDefinition>) =>
    onChange((d) => {
      const next = { ...d, field: { ...d.field, ...patch } };
      if (patch.label !== undefined && !d.saved && !d.keyEdited) {
        next.field.key = slugifyKey(patch.label);
      }
      return next;
    });
  const setNumbers = (patch: Partial<NumberTexts>) =>
    onChange((d) => ({ ...d, numbers: { ...d.numbers, ...patch } }));
  const table = field.type === "table";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-base font-semibold">
          {name}
          <span className="font-normal text-muted-foreground">
            {" "}
            · {typeLabel(field.type)}
          </span>
        </h2>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canMoveUp}
            onClick={() => onMove(-1)}
          >
            <ArrowUp />
            Move up
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canMoveDown}
            onClick={() => onMove(1)}
          >
            <ArrowDown />
            Move down
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-destructive"
            onClick={onRemove}
          >
            <Trash2 />
            Delete field
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={id("label")} className="text-xs">
            Name
          </Label>
          <Input
            id={id("label")}
            value={field.label}
            maxLength={100}
            // A field just added opens ready to be named.
            autoFocus={!draft.saved && !field.label}
            onChange={(e) => setField({ label: e.target.value })}
            placeholder="e.g. Shield strength"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("type")} className="text-xs">
            Type
          </Label>
          <Select
            value={field.type}
            onValueChange={(v) => {
              if (!v) return;
              const type = v as FieldType;
              onChange((d) => ({
                ...d,
                field: {
                  ...d.field,
                  type,
                  ...(type === "table" && { placement: "sheet" as const }),
                },
                options:
                  hasOptions(type) && d.options.length === 0
                    ? [newOption()]
                    : d.options,
                columns:
                  type === "table" && d.columns.length === 0
                    ? [newColumnDraft()]
                    : d.columns,
              }));
            }}
          >
            <SelectTrigger id={id("type")} className="w-full">
              <SelectValue>{typeLabel(field.type)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {FIELD_TYPES.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  <span className="flex flex-col">
                    <span>{t.label}</span>
                    <span className="text-xs text-muted-foreground">
                      {t.hint}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label htmlFor={id("placement")} className="text-xs">
            Show in
          </Label>
          <Select
            value={table ? "sheet" : fieldPlacement(field)}
            disabled={table}
            onValueChange={(v) =>
              v &&
              setField({
                placement:
                  (v as FieldPlacement) === "sheet" ? "sheet" : undefined,
              })
            }
          >
            <SelectTrigger
              id={id("placement")}
              className="w-full"
              aria-describedby={table ? id("placement-hint") : undefined}
            >
              <SelectValue>
                {PLACEMENT_LABELS[table ? "sheet" : fieldPlacement(field)]}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(["summary", "sheet"] as const).map((placement) => (
                <SelectItem key={placement} value={placement}>
                  {PLACEMENT_LABELS[placement]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {table && (
            <p
              id={id("placement-hint")}
              className="text-xs text-muted-foreground"
            >
              A table is always on the sheet.
            </p>
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("section")} className="text-xs">
            Section
          </Label>
          <SuggestedValuePicker
            id={id("section")}
            label="Section"
            options={sectionNames.map((s) => ({ value: s, label: s }))}
            value={field.section ?? ""}
            onValueChange={(section) =>
              setField({ section: section || undefined })
            }
            placeholder="No section"
            maxLength={SECTION_MAX_LENGTH}
            typeAhead
          />
        </div>

        {kinds.length > 0 && (
          <div className="space-y-1">
            <Label htmlFor={id("kind")} className="text-xs">
              Kind
            </Label>
            <Select
              value={field.kind || EVERY_KIND}
              onValueChange={(v) =>
                setField({ kind: !v || v === EVERY_KIND ? undefined : v })
              }
            >
              <SelectTrigger id={id("kind")} className="w-full">
                <SelectValue>{field.kind || "Every kind"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EVERY_KIND}>Every kind</SelectItem>
                {kinds.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {kind}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="space-y-1">
          <Label htmlFor={id("key")} className="text-xs">
            Key
          </Label>
          <Input
            id={id("key")}
            value={field.key}
            readOnly={draft.saved}
            aria-describedby={id("key-hint")}
            onChange={(e) =>
              onChange((d) => ({
                ...d,
                keyEdited: true,
                field: { ...d.field, key: e.target.value },
              }))
            }
            placeholder="e.g. shield_strength"
            className="font-mono text-xs"
          />
          <p id={id("key-hint")} className="text-xs text-muted-foreground">
            {draft.saved
              ? "A saved key can't change, because values are stored under it."
              : "Formulas, MCP, and the API use this name."}
          </p>
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={id("description")} className="text-xs">
            Description
          </Label>
          <Input
            id={id("description")}
            value={field.description ?? ""}
            maxLength={500}
            onChange={(e) =>
              setField({ description: e.target.value || undefined })
            }
            placeholder="Shown in the empty field as a hint"
          />
        </div>
      </div>

      {hasOptions(field.type) && (
        <OptionsEditor
          fieldName={name}
          options={draft.options}
          onChange={(options) => onChange((d) => ({ ...d, options }))}
        />
      )}

      {field.type === "entity_ref" && (
        <LinkTargetSelect
          id={id("refers-to")}
          value={field.entityTypeId}
          targets={linkTargets}
          onChange={(entityTypeId) => setField({ entityTypeId })}
        />
      )}

      {field.type === "calculated" && (
        <FormulaEditor
          id={id("formula")}
          label="Formula"
          value={field.formula ?? ""}
          onChange={(formula) => setField({ formula })}
          names={formulas.names(field.key)}
          problem={formulas.problem(field.key)}
          result={formulas.result(field.key)}
        />
      )}

      {isNumeric(field.type) && (
        <NumberOptions
          idPrefix={id("number")}
          type={field.type}
          unit={field.unit}
          format={field.format}
          numbers={draft.numbers}
          onUnit={(unit) => setField({ unit: unit || undefined })}
          onFormat={(format) =>
            onChange((d) => ({
              ...d,
              field: { ...d.field, format },
              numbers: rescaleRange(d.numbers, d.field.format, format),
            }))
          }
          onNumbers={setNumbers}
        />
      )}

      {isNumeric(field.type) && (
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium">Show as</legend>
          <div className="flex flex-wrap gap-4 text-sm">
            {(
              [
                ["cell", "A cell of the grid"],
                ["box", "A large score box"],
              ] as const
            ).map(([display, text]) => (
              <label key={display} className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name={id("display")}
                  className="accent-primary"
                  checked={(field.display ?? "cell") === display}
                  onChange={() =>
                    setField({
                      display: display === "box" ? "box" : undefined,
                    })
                  }
                />
                {text}
              </label>
            ))}
          </div>
          {field.display === "box" && (
            <div className="space-y-1">
              <Label htmlFor={id("box-note")} className="text-xs">
                Second line in the box
              </Label>
              <Select
                value={field.boxNote || NO_NOTE}
                onValueChange={(v) =>
                  setField({ boxNote: !v || v === NO_NOTE ? undefined : v })
                }
              >
                <SelectTrigger
                  id={id("box-note")}
                  className="w-full"
                  aria-describedby={id("box-note-hint")}
                >
                  <SelectValue>
                    {calculatedFields.find((f) => f.key === field.boxNote)
                      ?.label ?? "None"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_NOTE}>None</SelectItem>
                  {calculatedFields
                    .filter((f) => f.key !== field.key)
                    .map((f) => (
                      <SelectItem key={f.key} value={f.key}>
                        {f.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <p
                id={id("box-note-hint")}
                className="text-xs text-muted-foreground"
              >
                A calculated field shown under the number, such as a modifier.
                It isn&apos;t shown again as its own cell.
              </p>
            </div>
          )}
        </fieldset>
      )}

      {field.type === "pool" && (
        <PoolOptions
          idPrefix={id("pool")}
          field={field}
          numbers={draft.numbers}
          onField={setField}
          onNumbers={setNumbers}
          formulas={formulas}
        />
      )}

      {table && (
        <ColumnsEditor
          draft={draft}
          onChange={onChange}
          linkTargets={linkTargets}
          formulas={formulas}
        />
      )}

      {field.type !== "calculated" && !table && (
        <label
          htmlFor={id("required")}
          className="flex items-center gap-2 text-sm"
        >
          <input
            id={id("required")}
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={field.required ?? false}
            onChange={(e) =>
              setField({ required: e.target.checked || undefined })
            }
          />
          Required, asked for when a new record is created
        </label>
      )}
    </div>
  );
}

/**
 * A percentage's range is typed as percentages, so switching a number to or
 * from percent keeps the same stored range.
 */
function rescaleRange(
  numbers: NumberTexts,
  from: NumberFormat | undefined,
  to: NumberFormat,
): NumberTexts {
  const wasPercent = from === "percent";
  const isPercent = to === "percent";
  if (wasPercent === isPercent) return numbers;
  const factor = isPercent ? 100 : 0.01;
  const scale = (text: string) => {
    const n = Number(text);
    return text.trim() && Number.isFinite(n)
      ? String(Number((n * factor).toPrecision(12)))
      : text;
  };
  return { ...numbers, min: scale(numbers.min), max: scale(numbers.max) };
}

function LinkTargetSelect({
  id,
  value,
  targets,
  onChange,
}: {
  id: string;
  value: string | undefined;
  targets: LinkTarget[];
  onChange: (entityTypeId: string | undefined) => void;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        Links to
      </Label>
      <Select
        value={value || ANY_ENTITY}
        onValueChange={(v) => onChange(!v || v === ANY_ENTITY ? undefined : v)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue>
            {!value
              ? "Any record"
              : (targets.find((t) => t.value === value)?.label ??
                "A deleted type (any record)")}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY_ENTITY}>Any record</SelectItem>
          {targets.map((t) => (
            <SelectItem key={t.value} value={t.value}>
              {t.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Unit, number format, decimals, and (for numbers) the range and step. */
function NumberOptions({
  idPrefix,
  type,
  unit,
  format,
  numbers,
  onUnit,
  onFormat,
  onNumbers,
}: {
  idPrefix: string;
  type: string;
  unit: string | undefined;
  format: NumberFormat | undefined;
  numbers: NumberTexts;
  onUnit: (unit: string) => void;
  onFormat: (format: NumberFormat) => void;
  onNumbers: (patch: Partial<NumberTexts>) => void;
}) {
  const id = (part: string) => `${idPrefix}-${part}`;
  const percent = format === "percent";
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-1 text-xs font-medium">Format</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {NUMBER_FORMATS.map((f) => (
            <label key={f.value} className="flex items-center gap-1.5">
              <input
                type="radio"
                name={id("format")}
                className="accent-primary"
                checked={(format ?? "plain") === f.value}
                onChange={() => onFormat(f.value)}
              />
              {f.label}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {format === "signed"
            ? "Shows the sign, as in +3 or −1."
            : format === "percent"
              ? "Type 25.3 for 25.3%. Formulas read it as 0.253."
              : format === "target"
                ? "A roll to beat, shown as 3+."
                : "Shown as typed."}
        </p>
      </fieldset>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor={id("unit")} className="text-xs">
            Unit
          </Label>
          <Input
            id={id("unit")}
            value={unit ?? ""}
            maxLength={24}
            onChange={(e) => onUnit(e.target.value)}
            placeholder="e.g. m/s"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("decimals")} className="text-xs">
            Decimals
          </Label>
          <Input
            id={id("decimals")}
            type="number"
            min={0}
            max={6}
            step={1}
            value={numbers.decimals}
            placeholder="As typed"
            onChange={(e) => onNumbers({ decimals: e.target.value })}
          />
        </div>
        {type === "number" && (
          <>
            <div className="space-y-1">
              <Label htmlFor={id("min")} className="text-xs">
                Minimum{percent && " (%)"}
              </Label>
              <Input
                id={id("min")}
                type="number"
                step="any"
                value={numbers.min}
                onChange={(e) => onNumbers({ min: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={id("max")} className="text-xs">
                Maximum{percent && " (%)"}
              </Label>
              <Input
                id={id("max")}
                type="number"
                step="any"
                value={numbers.max}
                onChange={(e) => onNumbers({ max: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={id("step")} className="text-xs">
                Step
              </Label>
              <Input
                id={id("step")}
                type="number"
                step="any"
                min={0}
                value={numbers.step}
                placeholder="Any"
                onChange={(e) => onNumbers({ step: e.target.value })}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PoolOptions({
  idPrefix,
  field,
  numbers,
  onField,
  onNumbers,
  formulas,
}: {
  idPrefix: string;
  field: FieldDefinition;
  numbers: NumberTexts;
  onField: (patch: Partial<FieldDefinition>) => void;
  onNumbers: (patch: Partial<NumberTexts>) => void;
  formulas: FormulaContext;
}) {
  const id = (part: string) => `${idPrefix}-${part}`;
  const node = `${field.key}.max`;
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-1 text-xs font-medium">Show as</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {(
            [
              ["bar", "A bar"],
              ["pips", "Tick boxes"],
              ["count", "31 / 45"],
            ] as const
          ).map(([style, text]) => (
            <label key={style} className="flex items-center gap-1.5">
              <input
                type="radio"
                name={id("style")}
                className="accent-primary"
                checked={(field.poolStyle ?? "bar") === style}
                onChange={() =>
                  onField({ poolStyle: style === "bar" ? undefined : style })
                }
              />
              {text}
            </label>
          ))}
        </div>
        {field.poolStyle === "pips" && (
          <p className="mt-1 text-xs text-muted-foreground">
            Tick boxes suit a maximum of 30 or less, such as spell slots.
          </p>
        )}
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-xs font-medium">Maximum</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name={id("max")}
              className="accent-primary"
              checked={field.maxFormula === undefined}
              onChange={() => onField({ maxFormula: undefined })}
            />
            Typed on each record
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name={id("max")}
              className="accent-primary"
              checked={field.maxFormula !== undefined}
              onChange={() => onField({ maxFormula: "" })}
            />
            Calculated
          </label>
        </div>
      </fieldset>
      {field.maxFormula !== undefined && (
        <FormulaEditor
          id={id("max-formula")}
          label="Formula for the maximum"
          value={field.maxFormula}
          onChange={(maxFormula) => onField({ maxFormula })}
          names={formulas.names(node)}
          problem={formulas.problem(node)}
          result={formulas.result(node)}
        />
      )}
      <div className="w-32 space-y-1">
        <Label htmlFor={id("decimals")} className="text-xs">
          Decimals
        </Label>
        <Input
          id={id("decimals")}
          type="number"
          min={0}
          max={6}
          step={1}
          value={numbers.decimals}
          placeholder="As typed"
          onChange={(e) => onNumbers({ decimals: e.target.value })}
        />
      </div>
    </div>
  );
}

/** A table's columns in order, each opening its own settings. */
function ColumnsEditor({
  draft,
  onChange,
  linkTargets,
  formulas,
}: {
  draft: FieldDraft;
  onChange: (update: (draft: FieldDraft) => FieldDraft) => void;
  linkTargets: LinkTarget[];
  formulas: FormulaContext;
}) {
  // A new table's first, blank column starts open.
  const [open, setOpen] = useState<number | null>(() => {
    const [first] = draft.columns;
    return first && !first.saved && !first.column.label ? first.uid : null;
  });
  const columns = draft.columns;
  const setColumns = (update: (columns: ColumnDraft[]) => ColumnDraft[]) =>
    onChange((d) => ({ ...d, columns: update(d.columns) }));
  const setColumn = (uid: number, update: (c: ColumnDraft) => ColumnDraft) =>
    setColumns((cs) => cs.map((c) => (c.uid === uid ? update(c) : c)));
  const move = (index: number, offset: -1 | 1) =>
    setColumns((cs) => {
      const to = index + offset;
      if (to < 0 || to >= cs.length) return cs;
      const next = [...cs];
      const [moved] = next.splice(index, 1);
      next.splice(to, 0, moved!);
      return next;
    });

  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium">Columns</legend>
      <ul className="divide-y rounded-lg border">
        {columns.map((column, index) => {
          const label = column.column.label.trim() || "New column";
          const expanded = open === column.uid;
          return (
            <li key={column.uid}>
              <button
                type="button"
                aria-expanded={expanded}
                className={cn(
                  "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50",
                  expanded && "bg-muted/50",
                )}
                onClick={() => setOpen(expanded ? null : column.uid)}
              >
                <span className="min-w-0 truncate font-medium">{label}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {fieldSummary(column.column as FieldDefinition)}
                </span>
              </button>
              {expanded && (
                <ColumnSettings
                  table={draft}
                  column={column}
                  onChange={(update) => setColumn(column.uid, update)}
                  linkTargets={linkTargets}
                  formulas={formulas}
                  canMoveUp={index > 0}
                  canMoveDown={index < columns.length - 1}
                  onMove={(offset) => move(index, offset)}
                  onRemove={() => {
                    setColumns((cs) => cs.filter((c) => c.uid !== column.uid));
                    setOpen(null);
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={columns.length >= MAX_COLUMNS}
        onClick={() => {
          const column = newColumnDraft();
          setColumns((cs) => [...cs, column]);
          setOpen(column.uid);
        }}
      >
        <Plus />
        Add column
      </Button>
    </fieldset>
  );
}

function ColumnSettings({
  table,
  column,
  onChange,
  linkTargets,
  formulas,
  canMoveUp,
  canMoveDown,
  onMove,
  onRemove,
}: {
  table: FieldDraft;
  column: ColumnDraft;
  onChange: (update: (column: ColumnDraft) => ColumnDraft) => void;
  linkTargets: LinkTarget[];
  formulas: FormulaContext;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { column: def } = column;
  const id = (part: string) => `column-${column.uid}-${part}`;
  const name = def.label.trim() || "New column";
  const set = (patch: Partial<typeof def>) =>
    onChange((c) => {
      const next = { ...c, column: { ...c.column, ...patch } };
      if (patch.label !== undefined && !c.saved && !c.keyEdited) {
        next.column.key = slugifyKey(patch.label);
      }
      return next;
    });
  const node = `${table.field.key}.${def.key}`;
  return (
    <div className="space-y-3 border-t bg-muted/20 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={id("label")} className="text-xs">
            Column name
          </Label>
          <Input
            id={id("label")}
            value={def.label}
            maxLength={100}
            onChange={(e) => set({ label: e.target.value })}
            placeholder="e.g. Damage"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("type")} className="text-xs">
            Column type
          </Label>
          <Select
            value={def.type}
            onValueChange={(v) => {
              if (!v) return;
              const type = v as TableColumnType;
              onChange((c) => ({
                ...c,
                column: { ...c.column, type },
                options:
                  hasOptions(type) && c.options.length === 0
                    ? [newOption()]
                    : c.options,
              }));
            }}
          >
            <SelectTrigger id={id("type")} className="w-full">
              <SelectValue>{typeLabel(def.type)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {COLUMN_TYPES.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("key")} className="text-xs">
            Column key
          </Label>
          <Input
            id={id("key")}
            value={def.key}
            readOnly={column.saved}
            onChange={(e) =>
              onChange((c) => ({
                ...c,
                keyEdited: true,
                column: { ...c.column, key: e.target.value },
              }))
            }
            className="font-mono text-xs"
          />
        </div>
      </div>
      {hasOptions(def.type) && (
        <OptionsEditor
          fieldName={name}
          options={column.options}
          onChange={(options) => onChange((c) => ({ ...c, options }))}
        />
      )}
      {def.type === "entity_ref" && (
        <LinkTargetSelect
          id={id("refers-to")}
          value={def.entityTypeId}
          targets={linkTargets}
          onChange={(entityTypeId) => set({ entityTypeId })}
        />
      )}
      {def.type === "calculated" && (
        <FormulaEditor
          id={id("formula")}
          label="Formula"
          value={def.formula ?? ""}
          onChange={(formula) => set({ formula })}
          names={formulas.names(node)}
          problem={formulas.problem(node)}
          result={formulas.result(node)}
        />
      )}
      {isNumeric(def.type) && (
        <NumberOptions
          idPrefix={id("number")}
          type={def.type}
          unit={def.unit}
          format={def.format}
          numbers={column.numbers}
          onUnit={(unit) => set({ unit: unit || undefined })}
          onFormat={(format) =>
            onChange((c) => ({
              ...c,
              column: { ...c.column, format },
              numbers: rescaleRange(c.numbers, c.column.format, format),
            }))
          }
          onNumbers={(patch) =>
            onChange((c) => ({ ...c, numbers: { ...c.numbers, ...patch } }))
          }
        />
      )}
      <div className="flex flex-wrap gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!canMoveUp}
          onClick={() => onMove(-1)}
        >
          <ArrowUp />
          Move column up
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!canMoveDown}
          onClick={() => onMove(1)}
        >
          <ArrowDown />
          Move column down
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-destructive"
          onClick={onRemove}
        >
          <Trash2 />
          Delete column
        </Button>
      </div>
    </div>
  );
}

/**
 * The choices of a select field, one input each. Enter in an option adds the
 * next one below it, and Backspace in an empty option removes it.
 */
export function OptionsEditor({
  fieldName,
  options,
  onChange,
}: {
  fieldName: string;
  options: OptionDraft[];
  onChange: (options: OptionDraft[]) => void;
}) {
  // The option to focus once it renders: a new one, or the one above a
  // removed one. Its input focuses itself as it mounts or updates.
  const focusId = useRef<number | null>(null);
  const focusIfPending = (id: number, el: HTMLInputElement | null) => {
    if (el && focusId.current === id) {
      focusId.current = null;
      el.focus();
    }
  };

  const addAfter = (index: number) => {
    const option = newOption();
    focusId.current = option.id;
    onChange([
      ...options.slice(0, index + 1),
      option,
      ...options.slice(index + 1),
    ]);
  };

  const remove = (index: number) => {
    const next = options.filter((_, i) => i !== index);
    focusId.current = next[Math.max(0, index - 1)]?.id ?? null;
    onChange(next);
  };

  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-xs font-medium">Options</legend>
      {options.map((option, index) => (
        <div key={option.id} className="flex items-center gap-1.5">
          <Input
            ref={(el) => focusIfPending(option.id, el)}
            aria-label={`Option ${index + 1} of ${fieldName}`}
            value={option.value}
            placeholder={index === 0 ? "e.g. Light" : undefined}
            onChange={(e) =>
              onChange(
                options.map((o) =>
                  o.id === option.id ? { ...o, value: e.target.value } : o,
                ),
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addAfter(index);
              } else if (
                e.key === "Backspace" &&
                option.value === "" &&
                options.length > 1
              ) {
                e.preventDefault();
                remove(index);
              }
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove option ${option.value.trim() || index + 1}`}
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
            disabled={options.length === 1}
            onClick={() => remove(index)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={() => addAfter(options.length - 1)}
      >
        <Plus className="h-4 w-4" />
        Add option
      </Button>
    </fieldset>
  );
}

/**
 * The kinds a built-in type defines, such as Droid for characters, as
 * removable chips with a box to add one.
 */
export function KindsEditor({
  noun,
  kinds,
  onChange,
}: {
  noun: string;
  kinds: string[];
  onChange: (kinds: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const kind = draft.trim();
    if (!kind) return;
    if (!kinds.some((k) => k.toLowerCase() === kind.toLowerCase())) {
      onChange([...kinds, kind]);
    }
    setDraft("");
  };
  return (
    <div className="space-y-1.5 rounded-lg border p-3">
      <Label htmlFor="kind-draft" className="text-xs">
        Kinds of {noun}
      </Label>
      <p className="text-xs text-muted-foreground">
        Use kinds when some {noun} need fields that others don&apos;t.{" "}
        {kinds[0]
          ? `Set a field's Kind to ${kinds[0]}, and only ${noun} of that kind show it.`
          : "Add a kind here, then choose it as a field's Kind."}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {kinds.map((kind) => (
          <span
            key={kind}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs"
          >
            {kind}
            <button
              type="button"
              aria-label={`Remove kind ${kind}`}
              className="text-muted-foreground hover:text-foreground"
              onClick={() => onChange(kinds.filter((k) => k !== kind))}
            >
              <X aria-hidden className="size-3" />
            </button>
          </span>
        ))}
        <Input
          id="kind-draft"
          value={draft}
          maxLength={60}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Add a kind"
          className="h-7 w-36 text-xs"
        />
        <Button type="button" variant="outline" size="sm" onClick={add}>
          Add
        </Button>
      </div>
    </div>
  );
}
