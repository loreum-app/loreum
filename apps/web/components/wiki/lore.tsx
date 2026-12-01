import type { SplitArticle } from "@/lib/lore-contents";
import { headingId, RichText } from "./rich-text";

/** Anchor of a category's section on the public lore index. */
export function loreCategoryAnchor(name: string | null): string {
  return name ? headingId(name, "category") : "uncategorized";
}

const HEADING_CLASS = {
  2: "scroll-mt-28 mt-10 border-b pb-2 text-xl tracking-[-0.025em]",
  3: "scroll-mt-28 mt-7 text-lg font-semibold tracking-[-0.015em]",
  4: "scroll-mt-28 mt-6 font-semibold",
} as const;

/**
 * A lore article's text for the public wiki: the lead, then each section
 * under an anchored heading. The wiki's "On this page" list picks up the
 * section (h2) and subsection (h3) headings.
 */
export function LoreArticleText({ article }: { article: SplitArticle }) {
  return (
    <div className="max-w-[72ch]">
      {article.lead && (
        <RichText className="text-[1.0625rem]">{article.lead}</RichText>
      )}
      {article.sections.map(({ heading, body }) => {
        const Tag = `h${heading.level}` as const;
        return (
          <div key={heading.id}>
            <Tag id={heading.id} className={HEADING_CLASS[heading.level]}>
              {heading.text}
            </Tag>
            {body && (
              <RichText idPrefix={heading.id} className="mt-3">
                {body}
              </RichText>
            )}
          </div>
        );
      })}
    </div>
  );
}
