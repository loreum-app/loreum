/**
 * Marks the element that a page of the workspace scrolls in, as
 * `data-page-scroller`.
 */
const SCROLLER = "[data-page-scroller]";
const BLOCKS = "h1,h2,h3,h4,h5,h6,p,li,dt,dd,td,pre";
/** Some of what is on the screen can be what changed. */
const REMEMBERED_BLOCKS = 12;

const topOf = (element: Element) => element.getBoundingClientRect().top;
const keyOf = (block: Element) => `${block.tagName} ${block.textContent}`;

/**
 * Makes a change to the page that must be rendered when `change` returns, and
 * scrolls so that what the person types in or reads stays where it was on the
 * screen. The browser's own scroll anchoring doesn't do this: it follows
 * elements, and React writes the next paragraph's words into them when one is
 * added above.
 */
export function keepPlace(change: () => void): void {
  const scroller = document.querySelector<HTMLElement>(SCROLLER);
  if (!scroller) return change();
  const { top, bottom } = scroller.getBoundingClientRect();
  const isShown = (element: Element) => {
    const at = element.getBoundingClientRect();
    return at.bottom > top && at.top < bottom;
  };

  const focused = document.activeElement;
  const field =
    focused && scroller.contains(focused) && isShown(focused)
      ? { element: focused, top: topOf(focused) }
      : null;
  const read =
    scroller.scrollTop > 0
      ? [...scroller.querySelectorAll(BLOCKS)]
          .filter((block) => block.textContent?.trim() && isShown(block))
          .slice(0, REMEMBERED_BLOCKS)
          .map((block) => ({ key: keyOf(block), top: topOf(block) }))
      : [];
  if (!field && read.length === 0) return change();

  // Otherwise the browser scrolls too, for the element it follows.
  scroller.style.overflowAnchor = "none";
  change();
  const moved = field?.element.isConnected
    ? topOf(field.element) - field.top
    : distanceMoved(scroller, read);
  if (moved) scroller.scrollTop += moved;
  requestAnimationFrame(() => {
    scroller.style.overflowAnchor = "";
  });
}

/**
 * How far the first of the blocks that is still there has moved. One whose
 * words are repeated on the page counts only when there is no other.
 */
function distanceMoved(
  scroller: Element,
  read: { key: string; top: number }[],
): number {
  const now = new Map<string, number[]>();
  for (const block of scroller.querySelectorAll(BLOCKS)) {
    const key = keyOf(block);
    now.set(key, [...(now.get(key) ?? []), topOf(block)]);
  }
  const found = read
    .map(({ key, top }) => (now.get(key) ?? []).map((at) => at - top))
    .filter((distances) => distances.length > 0);
  const distances = found.find(({ length }) => length === 1) ?? found[0] ?? [0];
  return distances.reduce((nearest, distance) =>
    Math.abs(distance) < Math.abs(nearest) ? distance : nearest,
  );
}
