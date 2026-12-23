import { Check, Lock, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A condition phrase: one a line needs ("Only if") with a lock, or one it
 * makes true with a check mark.
 */
export function PhraseChip({
  kind,
  text,
  onRemove,
  className,
}: {
  kind: "needed" | "made-true";
  text: string;
  onRemove?: () => void;
  className?: string;
}) {
  const Icon = kind === "needed" ? Lock : Check;
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-xs leading-4",
        kind === "needed"
          ? "bg-muted text-foreground"
          : "bg-signal/10 text-foreground",
        className,
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "size-3 shrink-0",
          kind === "needed" ? "text-muted-foreground" : "text-signal-text",
        )}
      />
      <span className="sr-only">
        {kind === "needed" ? "Only if: " : "Makes true: "}
      </span>
      <span className="min-w-0 break-words">{text}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove "${text}"`}
          onClick={onRemove}
          className="-mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <X aria-hidden className="size-3" />
        </button>
      )}
    </span>
  );
}
