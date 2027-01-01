"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useDecodedPathname } from "@/lib/use-route-params";

type Labels = Record<string, string>;

const BreadcrumbLabelsContext = createContext<{
  labels: Labels;
  setLabel: (href: string, label: string | null) => void;
  parents: Labels;
  setParent: (href: string, parent: string | null) => void;
} | null>(null);

/** `current` with the value of one key changed, or the key left out. */
function withEntry(current: Labels, key: string, value: string | null) {
  if ((current[key] ?? null) === value) return current;
  const next = { ...current };
  if (value === null) delete next[key];
  else next[key] = value;
  return next;
}

/**
 * Names for breadcrumb segments, keyed by the segment's full path. A page
 * that shows a record registers the record's name for its own path, so the
 * trail reads "The Cartographer's Daughter" instead of a label rebuilt from
 * the URL slug.
 */
export function BreadcrumbLabelsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [labels, setLabels] = useState<Labels>({});
  const setLabel = useCallback((href: string, label: string | null) => {
    setLabels((current) => withEntry(current, href, label));
  }, []);
  const [parents, setParents] = useState<Labels>({});
  const setParent = useCallback((href: string, parent: string | null) => {
    setParents((current) => withEntry(current, href, parent));
  }, []);
  const value = useMemo(
    () => ({ labels, setLabel, parents, setParent }),
    [labels, setLabel, parents, setParent],
  );
  return (
    <BreadcrumbLabelsContext.Provider value={value}>
      {children}
    </BreadcrumbLabelsContext.Provider>
  );
}

export function useBreadcrumbLabels(): Labels {
  return useContext(BreadcrumbLabelsContext)?.labels ?? {};
}

/**
 * Shows `label` for the current page's breadcrumb segment while mounted, or
 * for the segment at `path`, such as the work a scene belongs to.
 */
export function useBreadcrumbLabel(label: string | undefined, path?: string) {
  const pathname = useDecodedPathname();
  const href = path ?? pathname;
  const setLabel = useContext(BreadcrumbLabelsContext)?.setLabel;
  useEffect(() => {
    if (!setLabel || !label) return;
    setLabel(href, label);
    return () => setLabel(href, null);
  }, [setLabel, href, label]);
}

/**
 * Puts the current page under the page at `parent` while mounted, for a page
 * whose address doesn't say where it belongs. The tree of a type is under
 * /relationships, and belongs to the type's own page.
 */
export function useBreadcrumbParent(parent: string | null) {
  const pathname = useDecodedPathname();
  const setParent = useContext(BreadcrumbLabelsContext)?.setParent;
  useEffect(() => {
    if (!setParent || !parent) return;
    setParent(pathname, parent);
    return () => setParent(pathname, null);
  }, [setParent, pathname, parent]);
}

/** The path of the page that the current one belongs to, if it named one. */
export function usePageParent(): string | null {
  const pathname = useDecodedPathname();
  return useContext(BreadcrumbLabelsContext)?.parents[pathname] ?? null;
}
