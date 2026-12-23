"use client";

import { useCallback, useState } from "react";
import { useDecodedPathname } from "./use-route-params";

const lastSegment = (path: string) => path.split("/").at(-1) ?? "";

/**
 * The slug a record's page loads its record by, for an editor that renames
 * the record without leaving the page. `follow` shows the record's new
 * address without loading the page again, which would close the editor and
 * lose the changes that can be undone.
 *
 * The slug is read from the address bar: history.replaceState changes the
 * pathname but not the route's params, so after coming back to the page with
 * the Back button the params still hold the old slug.
 */
export function useRecordAddress(): {
  slug: string;
  follow: (slug: string, href: string) => void;
} {
  const shown = lastSegment(useDecodedPathname());
  // The slug asked for, and every slug the same record has had since.
  const [address, setAddress] = useState({ slug: shown, known: [shown] });
  if (!address.known.includes(shown)) {
    setAddress({ slug: shown, known: [shown] });
  }

  const follow = useCallback(
    (slug: string, href: string) => {
      if (window.location.pathname === href) return;
      setAddress((current) => ({
        ...current,
        known: [...current.known, slug],
      }));
      window.history.replaceState(null, "", href);
    },
    [setAddress],
  );
  return { slug: address.slug, follow };
}
