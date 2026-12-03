import { cn } from "@/lib/utils";
import { tileFillerClasses, type TileGridColumns } from "@/lib/tile-grid";

/**
 * Blank tiles for the end of a bordered tile grid's list, in the card colour,
 * so the last row has no grey gaps. Render after the grid's real tiles.
 * `className` replaces the background for grids whose last row uses another
 * tone, such as the roadmap's dimmed planned items.
 */
export function TileGridFillers({
  count,
  maxColumns = 3,
  className,
}: {
  count: number;
  maxColumns?: TileGridColumns;
  className?: string;
}) {
  return tileFillerClasses(count, maxColumns).map((visibility, slot) => (
    <li
      key={`blank-${slot}`}
      aria-hidden
      className={cn("bg-card", className, visibility)}
    />
  ));
}
