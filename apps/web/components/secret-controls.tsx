import { Lock } from "lucide-react";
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
