import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { WikiLoreArticle, WikiOverview } from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { EntityLink } from "@/components/wiki/entity-link";
import { EntityThumb } from "@/components/wiki/entity-image";
import { RichText } from "@/components/wiki/rich-text";
import { TagList, WikiPageHeader, WikiSection } from "@/components/wiki/parts";

/**
 * No worlds are rendered at build time; each page is rendered on its first
 * visit and then served from cache, refreshed with the wiki API data
 * (see WIKI_REVALIDATE_SECONDS).
 */
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ slug: string; loreSlug: string }> };

async function load(slug: string, loreSlug: string) {
  return Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiLoreArticle>(`/worlds/${slug}/lore/${loreSlug}`),
  ]);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, loreSlug } = await params;
  const [world, article] = await load(slug, loreSlug);
  if (!world || !article) return {};
  const description = `${article.title}, a lore article from the ${world.name} wiki.`;
  return {
    title: article.title,
    description,
    openGraph: {
      title: `${article.title} · ${world.name}`,
      description,
      type: "article",
    },
  };
}

export default async function LoreArticlePage({ params }: Props) {
  const { slug, loreSlug } = await params;
  const [world, article] = await load(slug, loreSlug);
  if (!world || !article) notFound();

  const base = `/worlds/${slug}`;
  const trail = [
    { label: world.name, href: base },
    { label: "Lore", href: `${base}/lore` },
    ...(article.parentArticle
      ? [
          {
            label: article.parentArticle.title,
            href: `${base}/lore/${article.parentArticle.slug}`,
          },
        ]
      : []),
    { label: article.title },
  ];
  const tags = article.loreArticleTags.map(({ tag }) => tag);

  return (
    <>
      <WikiPageHeader trail={trail} title={article.title}>
        {(article.category || tags.length > 0) && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {article.category && (
              <span className="eyebrow text-muted-foreground">
                {article.category}
              </span>
            )}
            <TagList tags={tags} />
          </div>
        )}
      </WikiPageHeader>

      <div className="max-w-[72ch] pt-8">
        <RichText>{article.content}</RichText>
      </div>

      {article.entities.length > 0 && (
        <WikiSection
          id="mentioned"
          title="Mentioned in this article"
          className="mt-10 border-t"
        >
          <ul className="grid gap-x-8 sm:grid-cols-2">
            {article.entities.map(({ entity }) => (
              <li
                key={entity.id}
                className="flex items-center gap-3 border-b py-2.5"
              >
                <EntityThumb
                  imageUrl={entity.imageUrl}
                  type={entity.type}
                  size="xs"
                />
                <EntityLink
                  slug={entity.slug}
                  className="text-sm font-medium underline decoration-signal/60 underline-offset-[3px]"
                >
                  {entity.name}
                </EntityLink>
              </li>
            ))}
          </ul>
        </WikiSection>
      )}

      {article.childArticles.length > 0 && (
        <WikiSection id="subtopics" title="Subtopics">
          <ul className="divide-y">
            {article.childArticles.map((child) => (
              <li
                key={child.slug}
                className="flex items-baseline justify-between gap-3 py-2.5 text-sm"
              >
                <Link
                  href={`${base}/lore/${child.slug}`}
                  className="font-medium underline decoration-signal/60 underline-offset-[3px]"
                >
                  {child.title}
                </Link>
                {child.category && (
                  <span className="text-xs text-muted-foreground">
                    {child.category}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </WikiSection>
      )}
    </>
  );
}
