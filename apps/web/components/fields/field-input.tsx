"use client";

import { useState } from "react";
import {
  QUEST_REF_TARGET,
  type CalculatedValues,
  type FieldDefinition,
} from "@loreum/types";
import { Input } from "@loreum/ui/input";
import { Textarea } from "@loreum/ui/textarea";
import { Label } from "@loreum/ui/label";
import { Combobox } from "@loreum/ui/combobox";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@loreum/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { readFieldValue } from "@/lib/field-values";
import { numberForInput, numberFromInput } from "@/lib/sheet";
import { useCustomTypes } from "@/lib/custom-types-context";
import { referenceCandidates, type EntityOption } from "./use-entity-options";
import {
  CalculatedReadout,
  DiceInput,
  PoolInput,
  TableInput,
  type CreateLinkedRecord,
} from "./sheet-inputs";

const NO_OPTION = "__none__";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function legacyText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Explains a stored value the input cannot show, and how to replace it. */
function LegacyNote({
  id,
  value,
  hint,
}: {
  id: string;
  value: unknown;
  hint: string;
}) {
  return (
    <p id={id} className="text-xs text-muted-foreground">
      Saved as &ldquo;{legacyText(value)}&rdquo;. {hint}
    </p>
  );
}

function rangeHint(field: FieldDefinition): string | null {
  // A percentage's range is stored as fractions and read as percentages.
  const shown = (n: number | undefined) =>
    n === undefined
      ? undefined
      : field.format === "percent"
        ? `${numberForInput(n, "percent")}%`
        : n;
  const min = shown(field.min);
  const max = shown(field.max);
  if (min !== undefined && max !== undefined) return `${min} to ${max}`;
  if (min !== undefined) return `At least ${min}`;
  if (max !== undefined) return `At most ${max}`;
  return null;
}

const BUILT_IN_REF_NOUNS: Record<string, string> = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
  [QUEST_REF_TARGET]: "quest",
};

/** The singular noun for an entity_ref field's target, e.g. "starship". */
function targetNoun(name: string): string {
  return name.toLowerCase().replace(/s$/, "");
}

/**
 * The input for one custom field, typed by the field: number (with unit and
 * range), yes/no checkbox, select, multi-select, date, URL, entity picker,
 * dice, pool, table, or text. A calculated field shows its value, which
 * can't be typed. `value` may be a legacy stored value; one the input cannot show is
 * explained under it and kept until the user replaces it.
 */
export function FieldInput({
  field,
  value,
  onChange,
  entities,
  onCreateEntity,
  onCreateLinked,
  calculated,
  idPrefix = "field",
}: {
  field: FieldDefinition;
  value: unknown;
  onChange: (value: unknown) => void;
  /** Options for entity_ref fields; null while they load. */
  entities?: EntityOption[] | null;
  /**
   * Offers a create row in an entity_ref picker. Called with the search text;
   * the caller creates the entity and sets it as the field's value.
   */
  onCreateEntity?: (field: FieldDefinition, name: string) => void;
  /** Creates a record from a table's link picker and selects it in the cell. */
  onCreateLinked?: CreateLinkedRecord;
  /** Live calculated values: calculated fields, pool maximums, table cells. */
  calculated?: CalculatedValues;
  idPrefix?: string;
}) {
  const { types } = useCustomTypes();
  const id = `${idPrefix}-${field.key}`;
  const noteId = `${id}-note`;
  // The form holds values as stored; legacy strings such as "240" in a
  // number field are shown typed, and replaced only when the user edits them.
  const { value: read, legacy } = readFieldValue(field, value);
  const described = legacy ? noteId : undefined;
  const label = (
    <Label htmlFor={id}>
      {field.label}
      {field.required && (
        <span aria-hidden className="text-muted-foreground">
          {" "}
          *
        </span>
      )}
    </Label>
  );
  const text = typeof read === "string" ? read : "";

  switch (field.type) {
    case "calculated":
      return <CalculatedReadout field={field} calculated={calculated} />;
    case "pool":
      return (
        <PoolInput
          field={field}
          id={id}
          value={value}
          calculated={calculated}
          onChange={onChange}
        />
      );
    case "dice":
      return (
        <DiceInput
          id={id}
          label={label}
          value={value}
          placeholder={field.description}
          onChange={onChange}
        />
      );
    case "table":
      return (
        <TableInput
          field={field}
          value={value}
          onChange={onChange}
          calculated={calculated}
          entities={entities ?? null}
          onCreateEntity={onCreateLinked}
          idPrefix={idPrefix}
        />
      );
    case "number":
      return (
        <NumberFieldInput
          field={field}
          id={id}
          label={label}
          value={value}
          read={read}
          legacy={legacy}
          onChange={onChange}
        />
      );
    case "boolean":
      return (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <input
              id={id}
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={read === true}
              aria-describedby={described}
              onChange={(e) => onChange(e.target.checked)}
            />
            {label}
          </div>
          {legacy && (
            <LegacyNote
              id={noteId}
              value={value}
              hint="Tick or untick to replace it."
            />
          )}
        </div>
      );
    case "textarea":
      return (
        <div className="space-y-1">
          {label}
          <Textarea
            id={id}
            value={legacy ? "" : text}
            onChange={(e) => onChange(e.target.value)}
            rows={3}
            placeholder={field.description}
            aria-describedby={described}
          />
          {legacy && (
            <LegacyNote
              id={noteId}
              value={value}
              hint="Type new text to replace it."
            />
          )}
        </div>
      );
    case "select": {
      const known = !legacy && (field.options ?? []).includes(text);
      return (
        <div className="space-y-1">
          {label}
          <Select
            items={[
              { value: NO_OPTION, label: "None" },
              ...(field.options ?? []).map((option) => ({
                value: option,
                label: option,
              })),
            ]}
            value={known ? text : NO_OPTION}
            onValueChange={(v) => onChange(!v || v === NO_OPTION ? null : v)}
          >
            <SelectTrigger
              id={id}
              className="w-full"
              aria-describedby={text && !known ? noteId : undefined}
            >
              <SelectValue placeholder={field.description || "Select..."} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_OPTION}>None</SelectItem>
              {(field.options ?? []).map((opt) => (
                <SelectItem key={opt} value={opt}>
                  {opt}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(legacy || (text && !known)) && (
            <LegacyNote
              id={noteId}
              value={value}
              hint="It isn't one of the options. Choose one to replace it."
            />
          )}
        </div>
      );
    }
    case "multi_select": {
      const options = field.options ?? [];
      const stored = Array.isArray(read)
        ? read.filter((v): v is string => typeof v === "string")
        : [];
      const selected = stored.filter((v) => options.includes(v));
      const unknown = stored.filter((v) => !options.includes(v));
      return (
        <fieldset
          className="space-y-1"
          aria-describedby={legacy || unknown.length ? noteId : undefined}
        >
          <legend className="text-sm font-medium">{field.label}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
            {options.map((opt) => {
              const optionId = `${id}-${opt}`;
              return (
                <label
                  key={opt}
                  htmlFor={optionId}
                  className="flex items-center gap-1.5 text-sm"
                >
                  <input
                    id={optionId}
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={selected.includes(opt)}
                    onChange={(e) =>
                      onChange(
                        e.target.checked
                          ? [...selected, opt]
                          : selected.filter((s) => s !== opt),
                      )
                    }
                  />
                  {opt}
                </label>
              );
            })}
          </div>
          {legacy ? (
            <LegacyNote
              id={noteId}
              value={value}
              hint="Choose options to replace it."
            />
          ) : (
            unknown.length > 0 && (
              <p id={noteId} className="text-xs text-muted-foreground">
                Also saved: {unknown.join(", ")}. These are no longer options
                and are dropped when you change this field.
              </p>
            )
          )}
        </fieldset>
      );
    }
    case "date": {
      const valid = ISO_DATE.test(text);
      return (
        <div className="space-y-1">
          {label}
          <Input
            id={id}
            type="date"
            value={valid ? text : ""}
            onChange={(e) => onChange(e.target.value)}
            aria-describedby={text && !valid ? noteId : undefined}
          />
          {(legacy || (text && !valid)) && (
            <LegacyNote
              id={noteId}
              value={value}
              hint="Pick a date to replace it."
            />
          )}
        </div>
      );
    }
    case "url":
      return (
        <div className="space-y-1">
          {label}
          <Input
            id={id}
            type="url"
            value={legacy ? "" : text}
            onChange={(e) => onChange(e.target.value)}
            placeholder={field.description || "https://..."}
            aria-describedby={described}
          />
          {legacy && (
            <LegacyNote
              id={noteId}
              value={value}
              hint="Enter a link to replace it."
            />
          )}
        </div>
      );
    case "entity_ref": {
      const target = field.entityTypeId;
      const customTarget = types?.find((t) => t.id === target);
      const targetExists =
        !!target && (!!BUILT_IN_REF_NOUNS[target] || !!customTarget);
      const noun = !targetExists
        ? "entity"
        : (BUILT_IN_REF_NOUNS[target ?? ""] ??
          targetNoun(customTarget?.name ?? ""));
      const options = referenceCandidates(
        field,
        entities ?? [],
        targetExists,
      ).map((e) => ({
        value: e.id,
        label: e.name,
        sublabel: e.kind,
      }));
      const resolved = (entities ?? []).some((e) => e.id === text);
      const quests = target === QUEST_REF_TARGET;
      const labelId = `${id}-label`;
      return (
        <div className="space-y-1" role="group" aria-labelledby={labelId}>
          <p id={labelId} className="text-sm font-medium">
            {field.label}
            {field.required && (
              <span aria-hidden className="text-muted-foreground">
                {" "}
                *
              </span>
            )}
          </p>
          <Combobox
            options={options}
            value={resolved ? text : ""}
            onValueChange={(v) => onChange(v || null)}
            placeholder={
              entities === null
                ? `Loading ${quests ? "quests" : "entities"}...`
                : `Choose ${quests ? "a quest" : "an entity"}`
            }
            searchPlaceholder={`Search ${noun === "entity" ? "entities" : `${noun}s`}...`}
            emptyMessage={`No matching ${quests ? "quests" : "entities"}.`}
            clearLabel={`Clear ${field.label.toLowerCase()}`}
            // A quest is written on the Quests page.
            onCreate={
              !quests && onCreateEntity
                ? (name) => onCreateEntity(field, name)
                : undefined
            }
            createLabel={`New ${noun}`}
            disabled={entities === null}
          />
          {entities && text && !resolved && (
            <LegacyNote
              id={noteId}
              value={value}
              hint={`It doesn't match ${quests ? "a quest" : "an entity"} in this world. Choose one to replace it.`}
            />
          )}
        </div>
      );
    }
    default:
      return (
        <div className="space-y-1">
          {label}
          <Input
            id={id}
            value={legacy ? "" : text}
            onChange={(e) => onChange(e.target.value)}
            placeholder={field.description}
            aria-describedby={described}
          />
          {legacy && (
            <LegacyNote
              id={noteId}
              value={value}
              hint="Type new text to replace it."
            />
          )}
        </div>
      );
  }
}

/**
 * A number input that keeps what the user typed, so "-" or "1." can be
 * finished, and reports a number, null when cleared, or the typed text when it
 * isn't a number (the API then names the problem on save).
 */
function NumberFieldInput({
  field,
  id,
  label,
  value,
  read,
  legacy,
  onChange,
}: {
  field: FieldDefinition;
  id: string;
  label: React.ReactNode;
  value: unknown;
  read: unknown;
  legacy: boolean;
  onChange: (value: unknown) => void;
}) {
  const [draft, setDraft] = useState(
    typeof read === "number" ? String(numberForInput(read, field.format)) : "",
  );
  // A percentage is typed as 25.3 and stored as 0.253; a roll to beat is
  // typed as 3 and shown as 3+.
  const suffix =
    field.format === "percent" ? "%" : field.format === "target" ? "+" : "";
  const bound = (n: number | undefined) =>
    n === undefined ? undefined : numberForInput(n, field.format);
  const hint = rangeHint(field);
  const hintId = `${id}-hint`;
  const noteId = `${id}-note`;
  const typed = draft.trim() === "" ? null : Number(draft);
  const parsed =
    typeof typed === "number" && Number.isFinite(typed)
      ? numberFromInput(typed, field.format)
      : typed;
  const outOfRange =
    typeof parsed === "number" &&
    ((field.min !== undefined && parsed < field.min) ||
      (field.max !== undefined && parsed > field.max));
  const describedBy =
    [hint && hintId, legacy && draft === "" && noteId]
      .filter(Boolean)
      .join(" ") || undefined;

  const input = (
    <InputGroupInput
      id={id}
      type="number"
      inputMode="decimal"
      value={draft}
      min={bound(field.min)}
      max={bound(field.max)}
      step={field.step ?? "any"}
      placeholder={field.description}
      aria-invalid={outOfRange || undefined}
      aria-describedby={describedBy}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (next.trim() === "") onChange(null);
        else {
          const n = Number(next);
          onChange(
            Number.isFinite(n) ? numberFromInput(n, field.format) : next,
          );
        }
      }}
    />
  );

  return (
    <div className="space-y-1">
      {label}
      <InputGroup>
        {input}
        {(suffix || field.unit) && (
          <InputGroupAddon align="inline-end">
            <InputGroupText>
              {[suffix, field.unit].filter(Boolean).join(" ")}
            </InputGroupText>
          </InputGroupAddon>
        )}
      </InputGroup>
      {hint && (
        <p
          id={hintId}
          className={
            outOfRange
              ? "text-xs text-destructive"
              : "text-xs text-muted-foreground"
          }
        >
          {hint}
        </p>
      )}
      {legacy && draft === "" && (
        <LegacyNote
          id={noteId}
          value={value}
          hint="Enter a number to replace it."
        />
      )}
    </div>
  );
}
