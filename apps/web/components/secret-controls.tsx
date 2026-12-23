"use client";

import { Lock } from "lucide-react";
import { Label } from "@loreum/ui/label";
import { Switch } from "@loreum/ui/switch";
import { useCanAuthor } from "@/lib/project-context";
import { useMembership } from "@/lib/membership-context";
import { cn } from "@/lib/utils";

/** Marks a record hidden from players and the public wiki. */
export function SecretBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-normal tracking-normal text-muted-foreground",
        className,
      )}
    >
      <Lock aria-hidden className="size-3" />
      Secret
    </span>
  );
}

/**
 * The Secret switch on a record's create and edit forms. Only the owner and
 * Authors/GMs may mark records secret, so it shows for no one else. It
 * shows only while the server has collaboration on (a membership loads),
 * since the API refuses to mark records secret until then; a record
 * already marked keeps its switch so it can be cleared.
 */
export function SecretSwitch({
  id,
  checked,
  onCheckedChange,
  disabled,
}: {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const canAuthor = useCanAuthor();
  const membership = useMembership();
  if (!canAuthor || (membership === null && !checked)) return null;
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={id}>Secret</Label>
        <p className="text-xs text-muted-foreground">
          Hidden from players and the public wiki
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
      />
    </div>
  );
}
