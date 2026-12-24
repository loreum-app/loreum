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
  /**
   * Another number whenever the page goes to a record, which can have the
   * slug asked for before, once the record that had it was renamed.
   */
  visit: number;
  follow: (slug: string, href: string) => void;
} {
  const shown = lastSegment(useDecodedPathname());
  const [address, setAddress] = useState({
    slug: shown,
    visit: 0,
    shown,
    // Slugs from `follow` that the router doesn't report yet, oldest first.
    coming: [] as string[],
  });
  if (shown !== address.shown) {
    const at = address.coming.indexOf(shown);
    setAddress(
      at < 0
        ? { slug: shown, visit: address.visit + 1, shown, coming: [] }
        : { ...address, shown, coming: address.coming.slice(at + 1) },
    );
  }

  const follow = useCallback(
    (slug: string, href: string) => {
      if (window.location.pathname === href) return;
      setAddress((current) => ({
        ...current,
        coming: [...current.coming, slug],
      }));
      window.history.replaceState(null, "", href);
    },
    [setAddress],
  );
  return { slug: address.slug, visit: address.visit, follow };
}
