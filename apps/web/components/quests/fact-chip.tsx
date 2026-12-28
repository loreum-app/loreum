import { Check, Lock } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A condition ("Only if") with a lock, or a change to a fact with a check
 * mark, in words.
 */
export function FactChip({
  kind,
  text,
  className,
}: {
  kind: "condition" | "outcome";
  text: string;
  className?: string;
}) {
  const Icon = kind === "condition" ? Lock : Check;
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-xs leading-4",
        kind === "condition"
          ? "bg-muted text-foreground"
          : "bg-signal/10 text-foreground",
        className,
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "size-3 shrink-0",
          kind === "condition" ? "text-muted-foreground" : "text-signal-text",
        )}
      />
      <span className="sr-only">
        {kind === "condition" ? "Only if: " : "Changes: "}
      </span>
      <span className="min-w-0 break-words">{text}</span>
    </span>
  );
}
