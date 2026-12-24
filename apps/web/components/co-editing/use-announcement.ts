"use client";

import { useEffect, useState } from "react";
import type { SharedText } from "@/lib/co-editing/shared-text";
import { statusOf } from "./messages";
import { othersHere } from "./people-here";

/** A problem that passes sooner isn't read out. */
const SETTLE_MS = 2000;

/**
 * What a screen reader reads out while the author writes: a problem with
 * saving, its end, and who came or left. "Saving" and "Saved" change with
 * every pause, so they are only shown.
 */
export function useAnnouncement(text: SharedText): string {
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let problem: string | null = null;
    let here: Map<string, string> | null = null;

    const settle = () => {
      timer = null;
      const state = text.getState();
      if (state.ending) {
        // The notice about the ending is read out by itself.
        setAnnouncement("");
        return;
      }
      if (!state.open) return;
      const news: string[] = [];
      const status = statusOf(state);
      const now = status.problem ? status.text : null;
      if (now !== problem) news.push(now ?? "Connected and saving again.");
      problem = now;
      if (state.connection === "open") {
        const people = new Map(
          othersHere(state.people, text.userId).map((person) => [
            person.userId,
            person.name,
          ]),
        );
        for (const [id, name] of people)
          if (here && !here.has(id)) news.push(`${name} is here now.`);
        for (const [id, name] of here ?? [])
          if (!people.has(id)) news.push(`${name} left.`);
        here = people;
      }
      if (news.length > 0) setAnnouncement(news.join(" "));
    };
    const changed = () => {
      timer ??= setTimeout(settle, SETTLE_MS);
    };

    changed();
    const unsubscribe = text.subscribe(changed);
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [text]);

  return announcement;
}
