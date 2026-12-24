"use client";

import type { SecretSection } from "@loreum/types";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";

/** Attribute that marks the article body for the contents list. */
export const ARTICLE_BODY_ATTRIBUTE = "data-lore-article";

/**
 * The article text, rendered as one document with anchored headings (see
 * extractArticleOutline). The text before the first heading is the lead and
 * reads a size larger; sections get a rule under their heading.
 */
export function ArticleBody({
  projectSlug,
  title,
  content,
  secretSections,
}: {
  projectSlug: string;
  title: string;
  content: string;
  /** The article's secret sections, which only an author receives. */
  secretSections?: readonly SecretSection[];
}) {
  return (
    <div {...{ [ARTICLE_BODY_ATTRIBUTE]: "" }} className="max-w-[72ch]">
      <ProjectReferenceMarkdown
        projectSlug={projectSlug}
        outline={{ title }}
        sections={secretSections}
        className="[&>:not(:is(h2,h3,h4),:is(h2,h3,h4)~*)]:text-[1.0625rem] [&_h2]:mt-10 [&_h2]:border-b [&_h2]:pb-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-[-0.02em] [&_h3]:mt-7 [&_h3]:text-lg [&_h3]:font-semibold"
      >
        {content}
      </ProjectReferenceMarkdown>
    </div>
  );
}
