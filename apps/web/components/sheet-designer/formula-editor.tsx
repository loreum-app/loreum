"use client";

import { useRef } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import { Textarea } from "@loreum/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { MAX_FORMULA_LENGTH } from "@loreum/references";

/** A name a formula can use, as the picker inserts it. */
export interface FormulaName {
  /** What the formula reads: "cooldown", "attacks.dps", "weapon.dps". */
  key: string;
  /** What the author reads: "Cooldown", "Attacks › DPS". */
  label: string;
  /** The field's type, as the picker shows it: "Number". */
  typeLabel: string;
  /** Holds a number, dice, or a pool, so a formula can calculate with it. */
  numeric: boolean;
  /** A column of the row the formula is in. */
  sameRow: boolean;
}

/** The most other fields shown as buttons; more go in a searchable list. */
const MAX_FIELD_BUTTONS = 8;

const FUNCTIONS: { name: string; hint: string }[] = [
  { name: "floor", hint: "Round down" },
  { name: "ceil", hint: "Round up" },
  { name: "round", hint: "Round, to a number of digits" },
  { name: "min", hint: "The smallest value" },
  { name: "max", hint: "The largest value" },
  { name: "abs", hint: "Without its sign" },
  { name: "if", hint: "if(condition, then, else)" },
  { name: "and", hint: "All are true" },
  { name: "or", hint: "Any is true" },
  { name: "not", hint: "The opposite" },
  { name: "has", hint: 'has(skills, "Stealth")' },
  { name: "ifempty", hint: "ifempty(x, 0): a fallback for a blank" },
  { name: "expected", hint: "The average roll of dice" },
  { name: "sum", hint: "sum(attacks.damage)" },
  { name: "count", hint: "count(attacks)" },
  { name: "average", hint: "average(gear.item_level)" },
];

const OPERATOR_WORDS: Record<string, string> = {
  "*": "×",
  "/": "÷",
  "-": "−",
};

/**
 * A formula as an author reads it: field keys as their labels and the
 * operators as × and ÷, so "damage * hits / cooldown" reads "Damage × Hits
 * ÷ Cooldown". Text in quotes and function names stay as written.
 */
export function readableFormula(
  formula: string,
  names: readonly Pick<FormulaName, "key" | "label">[],
): string {
  const labels = new Map(names.map((n) => [n.key, n.label]));
  return formula.replace(
    /"[^"]*"|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?(?=\s*(\())?|[*/-]/g,
    (token: string, call: string | undefined) => {
      if (token.startsWith('"')) return token;
      if (OPERATOR_WORDS[token]) return OPERATOR_WORDS[token]!;
      if (call) return token;
      return labels.get(token) ?? token;
    },
  );
}

/**
 * A formula box with the names it reads, its live result for the record
 * the preview shows, controls that insert fields and functions at the
 * cursor, and the checker's problem under it as the author types. The
 * columns of the formula's own row come first, as buttons.
 */
export function FormulaEditor({
  id,
  label,
  value,
  onChange,
  names,
  problem,
  result,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (formula: string) => void;
  /** The fields the formula can read, offered for inserting. */
  names: readonly FormulaName[];
  /** The checker's sentence about this formula, or null. */
  problem: string | null;
  /** The live result, such as "Zealot › Psi blades: 18.6", or null. */
  result: React.ReactNode;
  disabled?: boolean;
}) {
  const box = useRef<HTMLTextAreaElement>(null);

  const insert = (text: string) => {
    const el = box.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const before = value.slice(0, start);
    const spaced =
      before && !/[\s(]$/.test(before) && !text.startsWith(")")
        ? ` ${text}`
        : text;
    const next = before + spaced + value.slice(end);
    onChange(next);
    const caret = start + spaced.length;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };

  const problemId = `${id}-problem`;
  const readable = value.trim() ? readableFormula(value, names) : "";
  const rowColumns = names.filter((name) => name.sameRow);
  const otherFields = names
    .filter((name) => !name.sameRow)
    .sort((a, b) => Number(b.numeric) - Number(a.numeric));
  const searchable = otherFields.length > MAX_FIELD_BUTTONS;
  const buttons = searchable ? rowColumns : [...rowColumns, ...otherFields];
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label htmlFor={id} className="text-xs">
          {label}
        </Label>
        <Textarea
          ref={box}
          id={id}
          value={value}
          rows={2}
          maxLength={MAX_FORMULA_LENGTH}
          spellCheck={false}
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          placeholder="e.g. damage * hits / cooldown"
          className="font-mono text-sm"
          onChange={(e) => onChange(e.target.value)}
        />
        {problem && (
          <p id={problemId} role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}
        {readable && (
          <p className="text-xs text-muted-foreground">Reads: {readable}</p>
        )}
        {result && !problem && <p className="text-sm">{result}</p>}
      </div>
      {!disabled && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Insert</span>
          {buttons.map((name) => (
            <Button
              key={name.key}
              type="button"
              variant="outline"
              size="xs"
              aria-label={`Insert ${name.label}`}
              onClick={() => insert(name.key)}
            >
              {name.label}
            </Button>
          ))}
          {searchable && (
            <Combobox
              options={otherFields.map((name) => ({
                value: name.key,
                label: name.label,
                sublabel: name.typeLabel,
              }))}
              value=""
              onValueChange={insert}
              placeholder={rowColumns.length > 0 ? "Other fields" : "Fields"}
              searchPlaceholder="Search fields..."
              emptyMessage="No fields match."
              finalFocus={box}
              className="h-6 w-auto px-2 text-xs"
            />
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button type="button" variant="ghost" size="xs" />}
            >
              Functions
              <ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              {FUNCTIONS.map((fn) => (
                <DropdownMenuItem
                  key={fn.name}
                  onClick={() => insert(`${fn.name}(`)}
                >
                  <span className="font-mono">{fn.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {fn.hint}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}
