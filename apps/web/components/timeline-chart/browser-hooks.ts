"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Whether a media query matches; false while rendering on the server. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => matchMedia(query).matches,
    () => false,
  );
}

type TextKind = "label" | "date";

type TextMeasurer = (text: string, kind: TextKind) => number;

/** Estimates widths from length, where nothing can be measured. */
const estimate: TextMeasurer = (text, kind) =>
  text.length * (kind === "label" ? 7 : 6.5);

/** Measures label and date text in the page's fonts, caching each width. */
function createTextMeasurer(): TextMeasurer {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return estimate;
  const style = getComputedStyle(document.body);
  const mono = style.getPropertyValue("--font-mono") || "monospace";
  const fonts: Record<TextKind, string> = {
    label: `500 12.5px ${style.fontFamily}`,
    date: `400 10.5px ${mono}`,
  };
  const cache = new Map<string, number>();
  return (text, kind) => {
    const key = `${kind}|${text}`;
    const known = cache.get(key);
    if (known !== undefined) return known;
    context.font = fonts[kind];
    const width = context.measureText(text).width;
    cache.set(key, width);
    return width;
  };
}

// One measurer for the page, replaced after each font load so text measured
// with a fallback font is measured again.
let pageMeasurer: TextMeasurer | null = null;

function currentMeasurer(): TextMeasurer {
  pageMeasurer ??= createTextMeasurer();
  return pageMeasurer;
}

function subscribeToFontLoads(onChange: () => void) {
  const onLoaded = () => {
    pageMeasurer = createTextMeasurer();
    onChange();
  };
  document.fonts?.addEventListener("loadingdone", onLoaded);
  return () => document.fonts?.removeEventListener("loadingdone", onLoaded);
}

/** Measures text in the page's fonts, so lanes are packed by the widths the browser draws. */
export function useTextWidth(): TextMeasurer {
  return useSyncExternalStore(
    subscribeToFontLoads,
    currentMeasurer,
    () => estimate,
  );
}
