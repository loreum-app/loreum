"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * How long after a switch the height still follows its content smoothly. An
 * editor that loads or connects first takes its height a moment later.
 */
const SETTLING_MS = 1500;

/**
 * Slides to the height of its content when `view` changes, as when a section
 * switches between its text and its form. What follows it on the page then
 * moves instead of jumping. The content itself switches at once, and other
 * changes of its height, such as those of typing, are not animated.
 */
export function SmoothHeight({
  view,
  children,
  className,
}: {
  /** What is shown, such as whether the section is being edited. */
  view: unknown;
  children: React.ReactNode;
  className?: string;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const shown = useRef(view);
  /** The content's height as last laid out. Null until it is known. */
  const height = useRef<number | null>(null);
  const settling = useRef<number | null>(null);

  /** Slides the box to a height, and hides what it has no room for yet. */
  const slideTo = (box: HTMLElement, px: number) => {
    const target = `${px}px`;
    if (box.style.height === target) return;
    box.style.height = target;
    // Without a slide there is nothing to hide, and no end to show it again.
    if (window.getComputedStyle(box).transitionProperty === "none") return;
    // Unlike hidden, clip can't be scrolled by the focus of a field in it,
    // and leaves sticky parts of the content sticky.
    box.style.overflowY = "clip";
  };

  useLayoutEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    const box = outer.current;
    const content = inner.current;
    if (!box || !content || height.current === null) return;
    // A switch back can come while the box is still moving.
    const from = settling.current === null ? height.current : box.offsetHeight;
    box.style.height = `${from}px`;
    // Reading it lays out the start, for the browser to animate from.
    void box.offsetHeight;
    slideTo(box, content.offsetHeight);
    if (settling.current !== null) window.clearTimeout(settling.current);
    settling.current = window.setTimeout(() => {
      settling.current = null;
      box.style.height = "";
      box.style.overflowY = "";
    }, SETTLING_MS);
  }, [view]);

  useEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!box || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      height.current = content.offsetHeight;
      if (settling.current !== null) slideTo(box, content.offsetHeight);
    });
    observer.observe(content);
    return () => {
      observer.disconnect();
      if (settling.current === null) return;
      window.clearTimeout(settling.current);
      settling.current = null;
      box.style.height = "";
      box.style.overflowY = "";
    };
  }, []);

  return (
    <div
      ref={outer}
      data-slot="smooth-height"
      onTransitionEnd={(event) => {
        // Shows focus rings and menus that reach past the box again. A form
        // in it has transitions of its own.
        if (event.target === outer.current && event.propertyName === "height")
          outer.current.style.overflowY = "";
      }}
      className={cn(
        "transition-[height] duration-250 ease-out motion-reduce:transition-none",
        className,
      )}
    >
      {/* Holds the margins of the content, so its height is all of it. */}
      <div ref={inner} className="flow-root">
        {children}
      </div>
    </div>
  );
}
