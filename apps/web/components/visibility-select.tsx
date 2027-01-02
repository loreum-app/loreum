"use client";

import type { ProjectVisibility } from "@loreum/types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";

export const VISIBILITY_OPTIONS: {
  value: ProjectVisibility;
  label: string;
  description: string;
}[] = [
  {
    value: "PRIVATE",
    label: "Private",
    description: "Only you and the people you invite can see this world",
  },
  {
    value: "PUBLIC",
    label: "Public",
    description: "Anyone can view the wiki",
  },
  {
    value: "UNLISTED",
    label: "Unlisted",
    description: "Anyone with the link can view the wiki",
  },
];

export function isProjectVisibility(
  value: string | null,
): value is ProjectVisibility {
  return VISIBILITY_OPTIONS.some((o) => o.value === value);
}

/** From the fewest readers to the most. */
const BY_READERS: ProjectVisibility[] = ["PRIVATE", "UNLISTED", "PUBLIC"];

/** A visibility's name as the app shows it, such as "Private". */
export function visibilityLabel(value: ProjectVisibility): string {
  return VISIBILITY_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

interface VisibilitySelectProps {
  id?: string;
  value: ProjectVisibility;
  onChange: (value: ProjectVisibility) => void;
  className?: string;
  disabled?: boolean;
  /** Offers only this visibility and those that show the world to fewer people. */
  atMost?: ProjectVisibility;
  /** Names the select where no label on the page does. */
  "aria-label"?: string;
}

export function VisibilitySelect({
  id,
  value,
  onChange,
  className,
  disabled,
  atMost = "PUBLIC",
  "aria-label": ariaLabel,
}: VisibilitySelectProps) {
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (isProjectVisibility(next)) onChange(next);
      }}
      disabled={disabled}
    >
      <SelectTrigger id={id} className={className} aria-label={ariaLabel}>
        {/* The trigger shows the stored value unless it is given a label. */}
        <SelectValue>{visibilityLabel(value)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {VISIBILITY_OPTIONS.filter(
          (opt) => BY_READERS.indexOf(opt.value) <= BY_READERS.indexOf(atMost),
        ).map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
