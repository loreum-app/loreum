"use client";

import * as React from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "./lib/utils";
import { CheckIcon, ChevronsUpDown, Plus, Search, X } from "lucide-react";

export interface ComboboxOption {
  value: string;
  label: string;
  sublabel?: string;
}

interface ComboboxProps {
  /**
   * The trigger's id, so a `<label htmlFor>` can name it. Render the label
   * together with the combobox: one that is added later isn't found.
   */
  id?: string;
  options: ComboboxOption[];
  /** The selected option's value, or "" for no selection. */
  value: string;
  /** Called with the chosen option's value, or "" when the selection is cleared. */
  onValueChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  /** Label of the row that clears the selection. The row shows while a value is set. */
  clearLabel?: string;
  /** false leaves out the row that clears, where something must be selected. */
  clearable?: boolean;
  /**
   * Enables a create row at the end of the list. Called with the trimmed
   * search text, which is "" when nothing was typed. The combobox closes; the
   * caller creates the item, adds it to `options`, and selects it.
   */
  onCreate?: (query: string) => void;
  /** Text of the create row, e.g. "New location". The search text is appended in quotes. */
  createLabel?: string;
  /** Shows the create row only once something is typed in the search field. */
  createNeedsQuery?: boolean;
  /**
   * Opens with the selected option's label in the search field, selected, so
   * a free-text value can be corrected without retyping it.
   */
  searchFromValue?: boolean;
  /** The longest text the search field takes. */
  maxLength?: number;
  /**
   * Enter in the search field creates with the typed text, as the create row
   * does, where it otherwise chooses the first match. Enter on a focused row
   * still activates that row.
   */
  createOnEnter?: boolean;
  /** Names the trigger where no visible label does. The value is added to it. */
  "aria-label"?: string;
  /** Ids of elements that describe the trigger, such as a hint below it. */
  "aria-describedby"?: string;
  className?: string;
  disabled?: boolean;
  /** What takes focus when the list closes, instead of the trigger. */
  finalFocus?: React.RefObject<HTMLElement | null>;
}

const rowClassName =
  "flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-hidden hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground";

export function Combobox({
  id,
  options,
  value,
  onValueChange,
  placeholder = "Select...",
  searchPlaceholder = "Search...",
  emptyMessage = "No results found.",
  clearLabel = "Clear selection",
  clearable = true,
  onCreate,
  createLabel = "New",
  createNeedsQuery = false,
  searchFromValue = false,
  maxLength,
  createOnEnter = false,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  className,
  disabled,
  finalFocus,
}: ComboboxProps) {
  const ownId = React.useId();
  const triggerId = id ?? ownId;
  const valueId = `${ownId}-value`;
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [labelIds, setLabelIds] = React.useState("");
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const popupRef = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    const labels = Array.from(triggerRef.current?.labels ?? []);
    labels.forEach((label, index) => {
      label.id ||= `${ownId}-label-${index}`;
    });
    setLabelIds(labels.map((label) => label.id).join(" "));
  }, [triggerId, ownId]);

  // A label takes the place of a button's text, which would leave the value
  // out of the name, so the name is put together from both. With aria-label,
  // the trigger's own id stands for the aria-label.
  const namedBy = ariaLabel ? triggerId : labelIds;

  const filtered = React.useMemo(() => {
    if (!query) return options;
    const q = query.toLowerCase();
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.sublabel?.toLowerCase().includes(q),
    );
  }, [options, query]);

  const selected = options.find((o) => o.value === value);
  const trimmedQuery = query.trim();
  /** What Enter in the search field chooses. */
  const firstMatch =
    filtered.find(
      (o) => o.label.toLowerCase() === trimmedQuery.toLowerCase(),
    ) ?? filtered[0];

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    setQuery(next && searchFromValue ? (selected?.label ?? "") : "");
  };

  const choose = (nextValue: string) => {
    onValueChange(nextValue);
    handleOpenChange(false);
  };

  const handleCreate = () => {
    if (!onCreate) return;
    handleOpenChange(false);
    onCreate(trimmedQuery);
  };

  // Arrow keys move focus between the search input and the rows; Enter and
  // Space activate a focused row because rows are buttons.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = Array.from(
      popupRef.current?.querySelectorAll<HTMLElement>("[data-combobox-row]") ??
        [],
    );
    if (rows.length === 0) return;
    e.preventDefault();
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") {
      rows[Math.min(index + 1, rows.length - 1)]?.focus();
    } else if (index <= 0) {
      inputRef.current?.focus();
    } else {
      rows[index - 1]?.focus();
    }
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger
        ref={triggerRef}
        id={triggerId}
        disabled={disabled}
        data-placeholder={selected ? undefined : ""}
        aria-label={ariaLabel}
        aria-labelledby={namedBy ? `${namedBy} ${valueId}` : undefined}
        aria-describedby={ariaDescribedBy}
        className={cn(
          "flex h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm whitespace-nowrap transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input-fill/30 dark:hover:bg-input-fill/50",
          !selected && "text-muted-foreground",
          className,
        )}
      >
        <span id={valueId} className="min-w-0 truncate" title={selected?.label}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          side="bottom"
          sideOffset={4}
          align="start"
          collisionPadding={8}
          className="isolate z-50"
        >
          {/* The popup may be wider than a narrow trigger so option names stay
              readable, but never wider than the space beside the trigger. */}
          <PopoverPrimitive.Popup
            ref={popupRef}
            finalFocus={finalFocus}
            onKeyDown={handleKeyDown}
            className="z-50 w-max max-w-[min(28rem,var(--available-width))] min-w-[min(max(var(--anchor-width),18rem),var(--available-width))] origin-(--transform-origin) rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          >
            <div className="flex items-center gap-2 border-b px-2 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  // Enter that ends composing a character isn't a choice.
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  if (!trimmedQuery) return;
                  e.preventDefault();
                  if (createOnEnter && onCreate) handleCreate();
                  else if (firstMatch) choose(firstMatch.value);
                }}
                maxLength={maxLength}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                autoFocus
              />
            </div>
            {selected && clearable && (
              <div className="border-b p-1">
                <button
                  type="button"
                  data-combobox-row
                  onClick={() => choose("")}
                  className={cn(rowClassName, "text-muted-foreground")}
                >
                  <X className="h-3.5 w-3.5 shrink-0" />
                  <span>{clearLabel}</span>
                </button>
              </div>
            )}
            <div className="max-h-56 overflow-y-auto p-1">
              {filtered.length === 0 && (
                <p className="px-2 py-4 text-center text-sm text-muted-foreground">
                  {emptyMessage}
                </p>
              )}
              {filtered.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  data-combobox-row
                  aria-current={value === option.value || undefined}
                  onClick={() => choose(option.value)}
                  className={rowClassName}
                >
                  <CheckIcon
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      value === option.value ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <span className="min-w-0 flex-1 break-words">
                    {option.label}
                  </span>
                  {option.sublabel && (
                    <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">
                      {option.sublabel}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {onCreate && (trimmedQuery || !createNeedsQuery) && (
              <div className="border-t p-1">
                <button
                  type="button"
                  data-combobox-row
                  onClick={handleCreate}
                  className={cn(rowClassName, "text-muted-foreground")}
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 break-words">
                    {createLabel}
                    {trimmedQuery && <> &ldquo;{trimmedQuery}&rdquo;</>}
                  </span>
                </button>
              </div>
            )}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
