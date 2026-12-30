"use client";

import type { LucideIcon } from "lucide-react";
import { useWorldReadOnly } from "@/lib/project-context";

/** The dashed box a page or section shows while its list has nothing in it. */
export function EmptyList({
  icon: Icon,
  iconColor,
  title,
  hint,
  action,
}: {
  icon?: LucideIcon;
  iconColor?: string | null;
  title: string;
  /** How to start the list; hidden with the action in a read-only world. */
  hint?: string;
  action?: React.ReactNode;
}) {
  const readOnly = useWorldReadOnly();
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-14 text-center">
      {Icon && (
        <Icon
          aria-hidden
          className="mb-4 size-9 text-muted-foreground"
          style={iconColor ? { color: iconColor } : undefined}
        />
      )}
      <p className="max-w-md font-medium text-balance">{title}</p>
      {!readOnly && hint && (
        <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
          {hint}
        </p>
      )}
      {!readOnly && action && <div className="mt-5">{action}</div>}
    </div>
  );
}
