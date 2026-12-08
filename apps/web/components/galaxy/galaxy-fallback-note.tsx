import { Info } from "lucide-react";

/** Shown above the relationship list when the map can't be drawn. */
export function GalaxyFallbackNote() {
  return (
    <p
      role="note"
      className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
    >
      <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
      The relationship map needs 3D graphics, which this device doesn&apos;t
      support.
    </p>
  );
}
