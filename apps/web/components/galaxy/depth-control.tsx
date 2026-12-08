"use client";

import { Slider } from "@loreum/ui/slider";
import type { GalaxyDepth } from "@/lib/galaxy/depth";

// The slider moves over positions 1 to 4; the last position is "all".
const STOPS: readonly GalaxyDepth[] = [1, 2, 3, "all"];

/** The depth at a slider position; the slider keeps positions within 1 to 4. */
function depthAt(position: number): GalaxyDepth {
  const index = Math.min(STOPS.length, Math.max(1, Math.round(position))) - 1;
  return STOPS[index]!;
}

function stopLabel(depth: GalaxyDepth): string {
  return depth === "all" ? "All" : String(depth);
}

/**
 * How many relationship steps out from the focused entity a large world
 * draws. The view shows it only in worlds above the scene limit.
 */
export function DepthControl({
  value,
  onChange,
}: {
  value: GalaxyDepth;
  onChange: (depth: GalaxyDepth) => void;
}) {
  return (
    <div className="space-y-2">
      {/* The thumb carries the name and value for assistive technology. */}
      <div aria-hidden className="flex items-baseline justify-between text-xs">
        <span className="font-medium">Steps from focus</span>
        <span className="font-mono text-muted-foreground tabular-nums">
          {stopLabel(value)}
        </span>
      </div>
      <Slider
        value={STOPS.indexOf(value) + 1}
        min={1}
        max={STOPS.length}
        step={1}
        onValueChange={(position) => {
          if (typeof position !== "number") return;
          const depth = depthAt(position);
          if (depth !== value) onChange(depth);
        }}
        thumbProps={{
          "aria-label": "Steps from focus",
          getAriaValueText: (_formatted, position) =>
            stopLabel(depthAt(position)),
        }}
        className="pointer-coarse:py-4"
      />
      <div
        aria-hidden
        className="flex justify-between font-mono text-[10px] text-muted-foreground"
      >
        {STOPS.map((stop) => (
          <span key={stop}>{stopLabel(stop)}</span>
        ))}
      </div>
    </div>
  );
}
