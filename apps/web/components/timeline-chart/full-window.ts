"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * While `active`, makes `root` (which the caller positions over the window)
 * the whole page:
 *
 * - Everything outside it is hidden and inert, so the sidebar, headers, and
 *   bottom nav neither show through nor take focus. Dialogs and popovers
 *   opened later are added to the body after this runs and stay usable.
 * - The page behind it, and any scroll area around it, stops scrolling.
 * - Escape pressed inside it, or with nothing focused, calls `onEscape`,
 *   unless something inside handled the key first. Escape in a dialog or
 *   popover over it is left to that dialog.
 *
 * When it ends, everything is restored and focus returns to the element
 * that had it when full window began.
 */
export function useFullWindow(
  root: RefObject<HTMLElement | null>,
  active: boolean,
  onEscape: (event: KeyboardEvent) => void,
) {
  const onEscapeRef = useRef(onEscape);
  useEffect(() => {
    onEscapeRef.current = onEscape;
  });

  useEffect(() => {
    const element = root.current;
    if (!active || !element) return;
    const returnFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const restore = [hideOutside(element), lockScrolling(element)];

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target;
      const inside =
        target === document.body ||
        (target instanceof Node && element.contains(target));
      if (inside) onEscapeRef.current(event);
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      for (const undo of restore) undo();
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    };
  }, [root, active]);
}

const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "LINK", "TEMPLATE"]);

/** Hides and inerts every element beside `element` and its ancestors. */
function hideOutside(element: HTMLElement): () => void {
  const changed: {
    node: HTMLElement;
    inert: boolean;
    visibility: string;
  }[] = [];
  for (
    let node: HTMLElement | null = element;
    node && node !== document.body;
    node = node.parentElement
  ) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    for (const sibling of Array.from(parent.children)) {
      if (
        sibling === node ||
        !(sibling instanceof HTMLElement) ||
        SKIPPED_TAGS.has(sibling.tagName)
      ) {
        continue;
      }
      changed.push({
        node: sibling,
        inert: sibling.hasAttribute("inert"),
        visibility: sibling.style.visibility,
      });
      sibling.toggleAttribute("inert", true);
      sibling.style.visibility = "hidden";
    }
  }
  return () => {
    for (const { node, inert, visibility } of changed) {
      node.toggleAttribute("inert", inert);
      node.style.visibility = visibility;
    }
  };
}

/** Stops the document and every scroll area around `element` from scrolling. */
function lockScrolling(element: HTMLElement): () => void {
  const changed: { node: HTMLElement; overflow: string }[] = [];
  const lock = (node: HTMLElement) => {
    changed.push({ node, overflow: node.style.overflow });
    node.style.overflow = "hidden";
  };
  lock(document.documentElement);
  for (
    let node = element.parentElement;
    node && node !== document.body;
    node = node.parentElement
  ) {
    const { overflowY, overflowX } = getComputedStyle(node);
    if (/auto|scroll/.test(overflowY + overflowX)) lock(node);
  }
  return () => {
    for (const { node, overflow } of changed) node.style.overflow = overflow;
  };
}
