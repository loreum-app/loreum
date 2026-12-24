import type { PlotBeat } from "@loreum/types";
import { percent } from "@/lib/plotlines/places";

/** A structure's plot points in order, with their guidance and usual places. */
export function StructureBeats({ beats }: { beats: readonly PlotBeat[] }) {
  return (
    <ol className="divide-y" aria-label="Plot points">
      {beats.map((beat, index) => (
        <li
          key={index}
          className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] gap-x-2 gap-y-1 py-2.5 text-sm first:pt-0 last:pb-0"
        >
          <span className="font-mono text-xs leading-5 text-muted-foreground">
            {index + 1}
          </span>
          <span className="font-medium">{beat.name}</span>
          <span className="text-muted-foreground">
            {beat.targetPosition !== null &&
              `around ${percent(beat.targetPosition)}`}
          </span>
          {beat.guidance && (
            <p className="col-span-2 col-start-2 max-w-[68ch] text-muted-foreground">
              {beat.guidance}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
