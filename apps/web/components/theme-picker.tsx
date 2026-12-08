"use client";

import { useId, useRef } from "react";
import type { ProjectTheme } from "@loreum/types";
import {
  MODE_LOCK,
  PROJECT_THEME_OPTIONS,
  type ColorMode,
} from "@/lib/themes/project-themes";
import { useUserMode } from "@/lib/themes/use-user-mode";
import { cn } from "@/lib/utils";

const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown"]);
const PREVIOUS_KEYS = new Set(["ArrowLeft", "ArrowUp"]);

/**
 * A radio group of the project themes, each with a small preview drawn in that
 * theme's own tokens and display font. Rendering the previews downloads all
 * four display faces, which is the one place more than the active theme's
 * fonts load. Arrow keys move the choice, wrapping at either end, and only the
 * checked theme is in the Tab order.
 *
 * While `disabled`, the radios stay focusable and ignore input, so a keyboard
 * user keeps their place while a choice saves.
 */
export function ThemePicker({
  value,
  onChange,
  disabled = false,
  "aria-labelledby": labelledBy,
}: {
  value: ProjectTheme;
  onChange(theme: ProjectTheme): void;
  disabled?: boolean;
  "aria-labelledby"?: string;
}) {
  const idPrefix = useId();
  const personMode = useUserMode();
  const radios = useRef<(HTMLButtonElement | null)[]>([]);

  const choose = (index: number) => {
    const count = PROJECT_THEME_OPTIONS.length;
    const wrapped = (index + count) % count;
    const option = PROJECT_THEME_OPTIONS[wrapped];
    if (!option) return;
    radios.current[wrapped]?.focus();
    onChange(option.value);
  };

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-disabled={disabled || undefined}
      className="grid gap-3 sm:grid-cols-2"
    >
      {PROJECT_THEME_OPTIONS.map((option, index) => {
        const checked = option.value === value;
        const labelId = `${idPrefix}-${option.value}-label`;
        const descriptionId = `${idPrefix}-${option.value}-description`;
        return (
          <button
            key={option.value}
            ref={(element) => {
              radios.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-disabled={disabled || undefined}
            aria-labelledby={labelId}
            aria-describedby={descriptionId}
            tabIndex={checked ? 0 : -1}
            onClick={() => {
              if (!disabled && !checked) onChange(option.value);
            }}
            onKeyDown={(event) => {
              const step = NEXT_KEYS.has(event.key)
                ? 1
                : PREVIOUS_KEYS.has(event.key)
                  ? -1
                  : 0;
              if (step === 0) return;
              event.preventDefault();
              if (!disabled) choose(index + step);
            }}
            className={cn(
              "flex items-start gap-3 rounded-lg border p-3 text-left transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring",
              checked
                ? "border-primary bg-accent"
                : "border-border hover:bg-accent/60",
              disabled && "cursor-not-allowed opacity-70",
            )}
          >
            <ThemePreview
              theme={option.value}
              mode={MODE_LOCK[option.value] ?? personMode}
            />
            <span className="min-w-0 space-y-0.5">
              <span id={labelId} className="block text-sm font-medium">
                {option.label}
              </span>
              <span
                id={descriptionId}
                className="block text-xs text-muted-foreground"
              >
                {option.description}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * A miniature of a world in `theme`, drawn in `mode`: the mode this person
 * would see the theme in, whatever the current page's mode or lock is.
 * themes.css applies data-preview-mode over the page's `dark` class. A null
 * mode inherits the page's. The app sets font-family on <html> and children
 * inherit the resolved family, so the preview sets font-sans inside its own
 * theme scope to pick up that theme's body font.
 */
function ThemePreview({
  theme,
  mode,
}: {
  theme: ProjectTheme;
  mode: ColorMode | null;
}) {
  return (
    <span
      aria-hidden="true"
      data-project-theme={theme}
      data-preview-mode={mode ?? undefined}
      className="flex h-16 w-20 shrink-0 flex-col gap-1 overflow-hidden rounded-md border border-border bg-background p-1.5 font-sans text-foreground"
    >
      <span className="font-display text-base leading-none">Aa</span>
      <span className="flex flex-1 flex-col justify-end gap-1 rounded-sm bg-card p-1">
        <span className="h-1.5 w-3/4 rounded-full bg-muted" />
        <span className="h-1.5 w-1/2 rounded-full bg-primary" />
      </span>
    </span>
  );
}
