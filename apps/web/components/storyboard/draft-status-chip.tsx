import type { SceneDraftStatus } from "@loreum/types";
import { draftStatusLabel } from "@/lib/storyboard";
import { cn } from "@/lib/utils";

/** A scene's draft status as a small mono label; final scenes get the accent. */
export function DraftStatusChip({ status }: { status: SceneDraftStatus }) {
  return (
    <span
      className={cn(
        "rounded-md border px-1.5 py-px font-mono text-[10px] uppercase tracking-wide text-muted-foreground",
        status === "final" && "border-signal/50 text-foreground",
      )}
    >
      {draftStatusLabel(status)}
    </span>
  );
}
