"use client";

import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/** The names entered so far, and the text still being typed. */
export interface NameList {
  names: string[];
  draft: string;
}

export const EMPTY_NAME_LIST: NameList = { names: [], draft: "" };

/**
 * Adds the names in `text` to `names`. Lines and commas separate names;
 * blanks and names already in the list (ignoring case) are skipped.
 */
export function addNames(names: string[], text: string): string[] {
  const next = [...names];
  for (const part of text.split(/[\n,]/)) {
    const name = part.trim();
    if (name && !next.some((n) => n.toLowerCase() === name.toLowerCase())) {
      next.push(name);
    }
  }
  return next;
}

/** Every name in the list, including one still being typed. */
export function allNames(list: NameList): string[] {
  return addNames(list.names, list.draft);
}

/**
 * A box for entering several names: each name becomes a removable chip when
 * the writer presses Enter, types a comma, pastes a list, or leaves the box.
 * Enter adds a name and does not submit the surrounding form.
 */
export function NameListInput({
  id,
  value,
  onChange,
  placeholder,
  disabled,
}: {
  id: string;
  value: NameList;
  onChange: (value: NameList) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const commit = (text: string) =>
    onChange({ names: addNames(value.names, text), draft: "" });

  return (
    <div
      className={cn(
        "flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-lg border border-input bg-transparent px-2 py-1.5 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input-fill/30",
        disabled && "pointer-events-none opacity-50",
      )}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          document.getElementById(id)?.focus();
        }
      }}
    >
      {value.names.map((name) => (
        <span
          key={name}
          className="inline-flex items-center gap-1 rounded-md border bg-muted/50 px-2 py-0.5 text-sm"
        >
          {name}
          <button
            type="button"
            aria-label={`Remove ${name}`}
            className="text-muted-foreground hover:text-foreground"
            disabled={disabled}
            onClick={() =>
              onChange({
                ...value,
                names: value.names.filter((n) => n !== name),
              })
            }
          >
            <X aria-hidden className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={value.draft}
        disabled={disabled}
        placeholder={value.names.length === 0 ? placeholder : undefined}
        className="h-6 min-w-32 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
        onChange={(e) => {
          const text = e.target.value;
          if (text.includes(",")) commit(text);
          else onChange({ ...value, draft: text });
        }}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (/[\n,]/.test(text)) {
            e.preventDefault();
            commit(value.draft + text);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit(value.draft);
          } else if (
            e.key === "Backspace" &&
            value.draft === "" &&
            value.names.length > 0
          ) {
            onChange({ ...value, names: value.names.slice(0, -1) });
          }
        }}
        onBlur={() => {
          if (value.draft.trim()) commit(value.draft);
        }}
      />
    </div>
  );
}
