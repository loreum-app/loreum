"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

/*
 * Opening one section of a page closes the page's other open sections. A page
 * and a dialog over it each have their own OpenSections, so a dialog leaves
 * the sections behind it as they are. Outside any, sections open and close
 * independently.
 */

/** How to close each section that is open. */
type Closers = Set<() => void>;

const OpenSectionsContext = createContext<Closers | null>(null);

/** Keeps the sections inside it to one open at a time. */
export function OpenSections({ children }: { children: React.ReactNode }) {
  const [closers] = useState<Closers>(() => new Set());
  return (
    <OpenSectionsContext.Provider value={closers}>
      {children}
    </OpenSectionsContext.Provider>
  );
}

/**
 * While `open`, `close` runs when another section opens. It must leave the
 * focus where it is, and can keep the section open, as for unsaved changes.
 */
export function useClosesForOthers(open: boolean, close: () => void): void {
  const closers = useContext(OpenSectionsContext);
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open || !closers) return;
    const closer = () => latest.current();
    closers.add(closer);
    return () => void closers.delete(closer);
  }, [open, closers]);
}

/** Asks the open sections to close, for a section that is about to open. */
export function useCloseOtherSections(): () => void {
  const closers = useContext(OpenSectionsContext);
  return useCallback(() => {
    for (const close of [...(closers ?? [])]) close();
  }, [closers]);
}
