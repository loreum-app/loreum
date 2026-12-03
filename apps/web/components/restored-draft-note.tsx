import { cn } from "@/lib/utils";

/** Shown in an editor that opened with a draft kept from an earlier visit. */
export function RestoredDraftNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      Restored unsaved changes from your last visit.
    </p>
  );
}
