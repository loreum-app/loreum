"use client";

import { useMemo } from "react";
import {
  ReferenceMarkdown,
  targetsIn,
} from "@/components/references/reference-markdown";
import { appHrefForTarget, useReferenceResolutions } from "@/lib/references";
import type { ArticleHeading, SplitArticle } from "@/lib/lore-contents";

/** Attribute that marks the article body for the contents list. */
export const ARTICLE_BODY_ATTRIBUTE = "data-lore-article";

const HEADING_CLASS: Record<ArticleHeading["level"], string> = {
  2: "mt-10 border-b pb-2 text-xl font-semibold tracking-[-0.02em]",
  3: "mt-7 text-lg font-semibold tracking-[-0.01em]",
  4: "mt-6 font-semibold",
};

function Heading({ heading }: { heading: ArticleHeading }) {
  const Tag = `h${heading.level}` as const;
  return (
    <Tag
      id={heading.id}
      className={`scroll-mt-16 ${HEADING_CLASS[heading.level]}`}
    >
      {heading.text}
    </Tag>
  );
}

/**
 * The article text: the lead, then each section under a heading with an
 * anchor. Headings are rendered here, outside the Markdown, so every one has
 * the id the contents list links to; each part's Markdown renders with the
 * project's references resolved once for the whole article.
 */
export function ArticleBody({
  projectSlug,
  content,
  article,
}: {
  projectSlug: string;
  /** The whole Markdown text, for resolving references in one request. */
  content: string;
  article: SplitArticle;
}) {
  const targets = useMemo(() => targetsIn(content), [content]);
  const resolutions = useReferenceResolutions(projectSlug, targets);
  const hrefFor = (target: Parameters<typeof appHrefForTarget>[1]) =>
    appHrefForTarget(projectSlug, target);

  return (
    <div {...{ [ARTICLE_BODY_ATTRIBUTE]: "" }} className="max-w-[72ch]">
      {article.lead && (
        <ReferenceMarkdown
          resolutions={resolutions}
          hrefFor={hrefFor}
          className="text-[1.0625rem] leading-relaxed"
        >
          {article.lead}
        </ReferenceMarkdown>
      )}
      {article.sections.map((section) => (
        <div key={section.heading.id}>
          <Heading heading={section.heading} />
          {section.body && (
            <ReferenceMarkdown
              resolutions={resolutions}
              hrefFor={hrefFor}
              className="mt-3"
            >
              {section.body}
            </ReferenceMarkdown>
          )}
        </div>
      ))}
    </div>
  );
}
