import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepPlace } from "./keep-place";

/* The page is 100 px high here, and each line in it 40 px. */

let scroller: HTMLElement;

function write(...lines: string[]) {
  scroller.replaceChildren(
    ...lines.map((line) => {
      const paragraph = document.createElement("p");
      paragraph.textContent = line;
      return paragraph;
    }),
  );
}

/** The line whose top is at the top edge of the page. */
const lineAtTop = () =>
  scroller.children[scroller.scrollTop / 40]?.textContent ?? null;

beforeEach(() => {
  scroller = document.createElement("div");
  scroller.dataset.pageScroller = "";
  document.body.append(scroller);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      if (this === scroller) return new DOMRect(0, 0, 300, 100);
      const top =
        [...scroller.children].indexOf(this) * 40 - scroller.scrollTop;
      return new DOMRect(0, top, 300, 40);
    },
  );
});

afterEach(() => {
  scroller.remove();
  vi.restoreAllMocks();
});

it("keeps the line that is being read in place when lines are added above it", () => {
  write("One", "Two", "Three", "Four");
  scroller.scrollTop = 80;

  keepPlace(() => write("New", "Newer", "One", "Two", "Three", "Four"));

  expect(lineAtTop()).toBe("Three");
});

it("keeps the next line in place when the one at the top was rewritten", () => {
  write("One", "Two", "Three", "Four");
  scroller.scrollTop = 80;

  keepPlace(() => write("New", "One", "Two", "Three, rewritten", "Four"));

  expect(lineAtTop()).toBe("Three, rewritten");
});

it("goes by a line whose words are on the page once, not by a repeated one", () => {
  write("One", "Again", "Two", "Again", "Three");
  scroller.scrollTop = 120;

  keepPlace(() => write("New", "One", "Again", "Two", "Again", "Three"));

  expect(scroller.scrollTop).toBe(160);
});

it("keeps the field that is being typed in in place", () => {
  write("One", "Two");
  const field = document.createElement("input");
  scroller.append(field);
  field.focus();

  keepPlace(() => {
    const line = document.createElement("p");
    line.textContent = "New";
    scroller.prepend(line);
  });

  expect(field.getBoundingClientRect().top).toBe(80);
});

it("leaves a page alone that is at its top", () => {
  write("One", "Two");

  keepPlace(() => write("New", "One", "Two"));

  expect(scroller.scrollTop).toBe(0);
});
