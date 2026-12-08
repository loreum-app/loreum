"use client";

import { WikiPageColumn } from "@/components/wiki/page-column";
import WikiError from "../error";

// The relationships page is outside the article grid, so its error state
// takes the page column's padding instead of touching the window's edge.
export default function RelationshipsError(
  props: React.ComponentProps<typeof WikiError>,
) {
  return (
    <WikiPageColumn>
      <WikiError {...props} />
    </WikiPageColumn>
  );
}
