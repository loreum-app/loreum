import { Info } from "lucide-react";

/**
 * Why the list shows in place of the map: the device has no WebGL, or the
 * map lost its WebGL context and the browser didn't restore it.
 */
export type GalaxyFallbackReason = "unsupported" | "lost";

const MESSAGES: Record<GalaxyFallbackReason, string> = {
  unsupported:
    "The relationship map needs 3D graphics, which this device doesn't support.",
  lost: "The relationship map stopped working, so Loreum shows the list instead.",
};

/** Shown above the relationship list when the map can't be drawn. */
export function GalaxyFallbackNote({
  reason,
}: {
  reason: GalaxyFallbackReason;
}) {
  return (
    <p
      role="note"
      className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
    >
      <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
      {MESSAGES[reason]}
    </p>
  );
}
