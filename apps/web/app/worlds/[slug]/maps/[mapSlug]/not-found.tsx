"use client";

import { WikiPageColumn } from "@/components/wiki/page-column";
import WikiPageNotFound from "../../not-found";

// A map page is outside the article grid, so its not-found state
// takes the page column's padding instead of touching the window's edge.
export default function MapNotFound() {
  return (
    <WikiPageColumn>
      <WikiPageNotFound />
    </WikiPageColumn>
  );
}
