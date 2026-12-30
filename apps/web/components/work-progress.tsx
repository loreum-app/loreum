import type { WorldImport } from "@loreum/types";
import { timeLeftLabel } from "@/lib/imports";
import { cn } from "@/lib/utils";

const NO_PROGRESS: WorldImport["progress"] = {
  done: 0,
  total: 0,
  secondsLeft: null,
};

/** Work that takes a while, with how far it is when it goes in steps. */
export function WorkProgress({
  title,
  note,
  progress: { done, total, secondsLeft } = NO_PROGRESS,
  className = "mt-10",
}: {
  title: string;
  note: string;
  progress?: WorldImport["progress"];
  className?: string;
}) {
  // With one step or an unknown number, the bar only shows that work goes on.
  const isMeasured = total > 1;
  return (
    <div role="status" className={cn("space-y-3", className)}>
      <p className="text-sm font-medium">
        {title}
        {secondsLeft === null ? "..." : `, ${timeLeftLabel(secondsLeft)}`}
      </p>
      <div
        role="progressbar"
        aria-label={title}
        {...(isMeasured && {
          "aria-valuemin": 0,
          "aria-valuemax": total,
          "aria-valuenow": done,
        })}
        className="h-2 w-full max-w-md overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn(
            "h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none",
            !isMeasured && "animate-pulse opacity-60",
          )}
          style={{ width: isMeasured ? `${(done / total) * 100}%` : "100%" }}
        />
      </div>
      <p className="text-sm text-muted-foreground">{note}</p>
    </div>
  );
}
