import type { Metadata } from "next";
import { wikiDateLabel } from "@/lib/wiki-dates";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { WikiLoreArticle, WikiOverview } from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { EntityLink } from "@/components/wiki/entity-link";
import { EntityThumb } from "@/components/wiki/entity-image";
import { TagList, WikiPageHeader, WikiSection } from "@/components/wiki/parts";
import { loreCategoryAnchor } from "@/components/wiki/lore";
import { RichText } from "@/components/wiki/rich-text";
import {
  extractArticleOutline,
  markdownPlainText,
  referenceWords,
} from "@/lib/article-outline";
import { decodeRouteParams } from "@/lib/route-params";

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
  const { slug, loreSlug } = decodeRouteParams(await params);
  const [world, article] = await load(slug, loreSlug);
  if (!world || !article) return {};
  const { lead } = extractArticleOutline(article.content, {
    title: article.title,
  });
  const description =
    leadSummary(lead) ??
    `${article.title}, a lore article from the ${world.name} wiki.`;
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
  const { slug, loreSlug } = decodeRouteParams(await params);
  const [world, article] = await load(slug, loreSlug);
  if (!world || !article) notFound();

  const base = `/worlds/${slug}`;
  const trail = [
    { label: world.name, href: base },
    { label: "Lore", href: `${base}/lore` },
    ...(article.category
      ? [
          {
            label: article.category,
            href: `${base}/lore#${loreCategoryAnchor(article.category)}`,
          },
        ]
      : []),
    ...article.ancestors.map((ancestor) => ({
      label: ancestor.title,
      href: `${base}/lore/${ancestor.slug}`,
    })),
    { label: article.title },
  ];
  const tags = article.loreArticleTags.map(({ tag }) => tag);
  const hasInfobox = article.infobox.length > 0;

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
        {(article.timelineEvent || article.era) && (
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {article.timelineEvent && (
              <span>
                About{" "}
                <Link
                  href={`${base}/timeline#event-${article.timelineEvent.id}`}
                  className="text-foreground underline decoration-signal/60 underline-offset-[3px]"
                >
                  {article.timelineEvent.name}
                </Link>{" "}
                (
                {wikiDateLabel(
                  world.calendar,
                  article.timelineEvent.date,
                  article.timelineEvent.dateValue,
                )}
                )
              </span>
            )}
            {article.era && (
              <span>
                In the era{" "}
                <Link
                  href={`${base}/timeline#era-${article.era.slug}`}
                  className="text-foreground underline decoration-signal/60 underline-offset-[3px]"
                >
                  {article.era.name}
                </Link>
              </span>
            )}
          </p>
        )}
      </WikiPageHeader>

      <div className="flex flex-col gap-8 pt-8 md:flex-row-reverse md:items-start">
        {hasInfobox && (
          <aside
            aria-label={`${article.title} at a glance`}
            className="w-full shrink-0 overflow-hidden rounded-xl border bg-card md:w-64 xl:w-72"
          >
            <div className="p-4">
              <p className="font-display font-semibold tracking-[-0.02em]">
                {article.title}
              </p>
              {article.category && (
                <p className="eyebrow mt-0.5 text-muted-foreground">
                  {article.category}
                </p>
              )}
            </div>
            <dl className="divide-y border-t text-sm">
              {article.infobox.map((row, index) => (
                <div
                  key={`${row.label}-${index}`}
                  className="grid grid-cols-[6.5rem_1fr] gap-3 px-4 py-2"
                >
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd className="min-w-0 break-words">
                    {referenceWords(row.value)}
                  </dd>
                </div>
              ))}
            </dl>
          </aside>
        )}
        <div className="min-w-0 flex-1">
          <RichText
            worldSlug={slug}
            outline={{ title: article.title }}
            className="max-w-[72ch]"
          >
            {article.content}
          </RichText>
        </div>
      </div>

      {article.entities.length > 0 && (
        <WikiSection
          id="mentioned-in-this-article"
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
                  imageCrop={entity.imageCrop}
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
        <WikiSection
          id="sub-articles"
          title="Sub-articles"
          meta={`${article.childArticles.length}`}
        >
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

/** The lead as one plain line for a page description, or null when empty. */
function leadSummary(lead: string): string | null {
  const text = markdownPlainText(lead);
  if (!text) return null;
  return text.length > 200 ? `${text.slice(0, 199).trimEnd()}…` : text;
}
