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
} | null>(null);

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
    setLabels((current) => {
      if ((current[href] ?? null) === label) return current;
      const next = { ...current };
      if (label === null) delete next[href];
      else next[href] = label;
      return next;
    });
  }, []);
  const value = useMemo(() => ({ labels, setLabel }), [labels, setLabel]);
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
