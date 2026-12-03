/*
 * Bordered tile grids draw their dividing lines as the border colour showing
 * through 1px gaps, so an empty slot would show as a grey block. These helpers
 * pick a column count for the number of tiles and fill the slots the last row
 * leaves empty with blank tiles, at every breakpoint, so every real tile keeps
 * the same size.
 *
 * Tailwind only generates classes it can see as whole strings, so every class
 * below is written out literally.
 */

export type TileGridColumns = 2 | 3;

/** Columns at the lg breakpoint; below sm the grid is one column. */
function wideColumns(count: number, maxColumns: TileGridColumns): 2 | 3 {
  if (maxColumns === 2) return 2;
  // Two and four tiles read better as one row of two and a two by two square
  // than as a row of three with blank slots.
  return count === 2 || count === 4 ? 2 : 3;
}

const emptySlots = (count: number, columns: number) =>
  (columns - (count % columns)) % columns;

export function tileGridClass(
  count: number,
  maxColumns: TileGridColumns = 3,
): string {
  if (count < 2) return "";
  if (maxColumns === 2) return "sm:grid-cols-2";
  return wideColumns(count, maxColumns) === 2
    ? "sm:grid-cols-2 lg:grid-cols-2"
    : "sm:grid-cols-2 lg:grid-cols-3";
}

/**
 * One class string per blank tile the grid needs after its `count` tiles.
 * Each blank tile is hidden at the breakpoints where its slot is not empty.
 */
export function tileFillerClasses(
  count: number,
  maxColumns: TileGridColumns = 3,
): string[] {
  if (count < 2) return [];
  const narrow = emptySlots(count, 2);
  const wide = emptySlots(count, wideColumns(count, maxColumns));
  return Array.from({ length: Math.max(narrow, wide) }, (_, slot) => {
    const shownNarrow = slot < narrow;
    const shownWide = slot < wide;
    if (shownNarrow && shownWide) return "hidden sm:block";
    if (shownNarrow) return "hidden sm:block lg:hidden";
    return "hidden lg:block";
  });
}
