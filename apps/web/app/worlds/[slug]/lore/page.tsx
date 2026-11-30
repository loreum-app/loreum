import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { WikiLoreListItem, WikiOverview } from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { WikiPageHeader, WikiSection } from "@/components/wiki/parts";
import { headingId } from "@/components/wiki/rich-text";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return {};
  return {
    title: "Lore",
    description: `Lore articles in the ${world.name} wiki.`,
  };
}

export default async function LoreListPage({ params }: Props) {
  const { slug } = await params;
  const [world, articles] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiLoreListItem[]>(`/worlds/${slug}/lore`),
  ]);
  if (!world || !articles) notFound();

  const byCategory = new Map<string, WikiLoreListItem[]>();
  for (const article of articles) {
    const key = article.category ?? "Uncategorised";
    byCategory.set(key, [...(byCategory.get(key) ?? []), article]);
  }
  const categories = [...byCategory.entries()].sort(([a], [b]) =>
    a === "Uncategorised" ? 1 : b === "Uncategorised" ? -1 : a.localeCompare(b),
  );

  return (
    <>
      <WikiPageHeader
        trail={[
          { label: world.name, href: `/worlds/${slug}` },
          { label: "Lore" },
        ]}
        title="Lore"
        lede={`${articles.length} ${articles.length === 1 ? "article" : "articles"} about the history, beliefs, and institutions of ${world.name}.`}
      />
      {articles.length === 0 ? (
        <p className="py-10 text-muted-foreground">No lore articles yet.</p>
      ) : (
        categories.map(([category, list]) => (
          <WikiSection
            key={category}
            id={headingId(category)}
            title={category}
            meta={`${list.length}`}
          >
            <ul className="divide-y">
              {list.map((article) => (
                <li key={article.id}>
                  <Link
                    href={`/worlds/${slug}/lore/${article.slug}`}
                    className="group block py-3.5"
                  >
                    <p className="font-medium group-hover:underline group-hover:decoration-signal group-hover:underline-offset-4">
                      {article.title}
                    </p>
                    {article.parentArticle && (
                      <p className="text-xs text-muted-foreground">
                        In {article.parentArticle.title}
                      </p>
                    )}
                    {article.excerpt && (
                      <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                        {article.excerpt}
                      </p>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </WikiSection>
        ))
      )}
    </>
  );
}
