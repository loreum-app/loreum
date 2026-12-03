import { Lock } from "lucide-react";
import type { TimelineEventStatusChange } from "@loreum/types";
import { cn } from "@/lib/utils";

/**
 * The statuses entities take on at one event, one per line, such as "Anakin
 * Skywalker: Deceased". Secret ones are marked; the public wiki never shows
 * them. Renders nothing when there are none.
 */
export function StatusChangeList({
  changes,
  className,
}: {
  changes: TimelineEventStatusChange[] | undefined;
  className?: string;
}) {
  if (!changes?.length) return null;
  return (
    <ul className={cn("space-y-1 text-sm", className)}>
      {changes.map((change) => (
        <li key={change.id}>
          {change.entity.name}: {change.status}
          {change.secret && (
            <span className="ml-1.5 inline-flex items-center gap-1 rounded-full border px-1.5 py-px align-[0.1em] text-[0.7rem] text-muted-foreground">
              <Lock aria-hidden className="size-2.5" />
              Secret
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
