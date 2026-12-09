import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

// jsdom does no layout, and its Range lacks the geometry methods ProseMirror
// calls to scroll the selection into view and to position popups. Empty
// geometry is what a browser reports for content it has not laid out.
const emptyRects = (): DOMRectList => {
  const list: DOMRect[] = [];
  return Object.assign(list, { item: () => null }) as unknown as DOMRectList;
};
Range.prototype.getClientRects ??= emptyRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
document.elementFromPoint ??= () => null;

// jsdom parses its default stylesheet the first time anything reads a
// computed style, as every role query does to skip hidden elements. That took
// 0.1 s alone and up to 1 s with the whole suite running, which counted
// against the first test of each file. Reading one style here pays it before
// any test's timer starts.
window.getComputedStyle(document.documentElement);
