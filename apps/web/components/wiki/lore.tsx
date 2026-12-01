import { headingId } from "./rich-text";

/** Anchor of a category's section on the public lore index. */
export function loreCategoryAnchor(name: string | null): string {
  return name ? headingId(name, "category") : "uncategorized";
}
