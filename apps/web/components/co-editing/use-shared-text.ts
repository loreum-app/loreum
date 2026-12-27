"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  openSharedText,
  type SetAside,
  type SharedText,
  type SharedTextState,
} from "@/lib/co-editing/shared-text";
import type { TextPlace } from "@/lib/co-editing/kept-copies";

export interface UsedSharedText {
  text: SharedText;
  state: SharedTextState;
  /** Words for their author to copy, those of earlier openings included. */
  setAside: SetAside[];
  dismiss: (id: string) => void;
  /** Opens it again after an ending, such as signing in in another tab. */
  reopen: () => void;
}

/** Opens the text at `place`, and keeps it open while the component shows. */
export function useSharedText(
  place: TextPlace,
  userId: string,
): UsedSharedText {
  const [text, setText] = useState(() => openSharedText(place, userId));
  // Words that only this page has. Kept ones come back with the next opening.
  const [carried, setCarried] = useState<SetAside[]>([]);
  const state = useSyncExternalStore(
    text.subscribe,
    text.getState,
    text.getState,
  );

  // It closed before this page showed it, as the last editor left it.
  if (state.closed) setText(openSharedText(place, userId));

  // Whoever reads the page after another account signed in must not see them.
  if (state.ending === "other-account" && carried.length > 0) setCarried([]);

  useEffect(() => text.view(), [text]);

  useEffect(() => {
    text.moveTo(place);
  }, [text, place]);

  return {
    text,
    state,
    setAside: [...carried, ...state.setAside],
    dismiss: (id) => {
      text.dismiss(id);
      setCarried((words) => words.filter((one) => one.id !== id));
    },
    reopen: () => {
      setCarried((words) => [
        ...words,
        ...state.setAside.filter(({ kept }) => !kept),
      ]);
      setText(openSharedText(place, userId));
    },
  };
}
