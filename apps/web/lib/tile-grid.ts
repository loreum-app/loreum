/*
 * Bordered tile grids draw their dividing lines as the border colour showing
 * through 1px gaps, so an empty slot shows as a grey block. These helpers pick
 * a column count for the number of tiles and stretch the last tile across any
 * slots its row would leave empty, at every breakpoint.
 *
 * Tailwind only generates classes it can see as whole strings, so every class
 * below is written out literally.
 */

export function tileGridClass(count: number, maxColumns: 2 | 3 = 3): string {
  if (count < 2) return "";
  if (maxColumns === 2) return "sm:grid-cols-2";
  const wide =
    count % 3 === 0
      ? "lg:grid-cols-3"
      : count === 2 || count === 4
        ? "lg:grid-cols-2"
        : "lg:grid-cols-3";
  return `sm:grid-cols-2 ${wide}`;
}

export function tileClass(
  index: number,
  count: number,
  maxColumns: 2 | 3 = 3,
): string {
  if (index !== count - 1 || count < 2) return "";
  const classes: string[] = [];
  const smallOdd = count % 2 === 1;
  if (smallOdd) classes.push("sm:col-span-2");
  if (maxColumns === 3 && count !== 2 && count !== 4) {
    const remainder = count % 3;
    if (remainder === 1) classes.push("lg:col-span-3");
    else if (remainder === 2) classes.push("lg:col-span-2");
    else if (smallOdd) classes.push("lg:col-span-1");
  }
  return classes.join(" ");
}
