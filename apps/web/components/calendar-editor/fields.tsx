"use client";

import { useState } from "react";
import { Input } from "@loreum/ui/input";
import { cn } from "@/lib/utils";

/** A native select, which phones show as their own list. */
export function PlainSelect({
  options,
  value,
  onChange,
  className,
  ...props
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
} & Omit<React.ComponentProps<"select">, "value" | "onChange">) {
  return (
    <select
      {...props}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={cn(
        "h-8 max-w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm",
        className,
      )}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/**
 * A number as typed. Text that isn't a number, such as an empty field, counts
 * as 0, which the calendar's checks then ask about where it isn't allowed.
 */
export function NumberField({
  value,
  onChange,
  onBlur,
  className,
  ...props
}: {
  value: number;
  onChange: (value: number) => void;
} & Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "type">) {
  const [text, setText] = useState(String(value));
  const typed = text.trim() === "" ? 0 : Number(text);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    if (typed !== value) setText(String(value));
  }
  return (
    <Input
      {...props}
      type="number"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        const next = Number(event.target.value);
        onChange(Number.isFinite(next) ? next : 0);
      }}
      onBlur={(event) => {
        setText(String(value));
        onBlur?.(event);
      }}
      className={cn("h-8 w-20 text-sm", className)}
    />
  );
}
